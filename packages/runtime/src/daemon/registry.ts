import { randomBytes } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Daemon, DaemonLockfile } from '@hr-automation/contracts/daemon'
import { log } from '@hr-automation/tracker/log'
import { errorMessage } from '@hr-automation/domain/errors'
import { readWindowsProcessTableAsync, selectOrphanedPlaywrightChromium } from '@hr-automation/platform/process-table'
import { resolveWorkerCommand } from './worker-launch.js'

import { daemonsDir } from "@hr-automation/tracker/paths"

export function lockfilePath(workflow: string, instanceId: string, trackerDir?: string): string {
  return join(daemonsDir(trackerDir), `${workflow}-${instanceId}.lock.json`)
}

export function ensureDaemonsDir(trackerDir?: string): void {
  mkdirSync(daemonsDir(trackerDir), { recursive: true })
}

export function randomInstanceId(workflow: string): string {
  const lettersOnly = workflow.toLowerCase().replace(/[^a-z]/g, '')
  const prefix = lettersOnly.length > 0 ? lettersOnly.slice(0, 3) : 'wf'
  return `${prefix}-${randomBytes(2).toString('hex')}`
}

export function writeLockfile(lock: DaemonLockfile, path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, JSON.stringify(lock))
  renameSync(tmp, path)
  invalidateAliveDaemonsCache(lock.workflow)
}

export function readLockfile(path: string): DaemonLockfile | null {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return null
  }
  try {
    const parsed = JSON.parse(text) as Partial<DaemonLockfile>
    if (!parsed || typeof parsed !== 'object') return null
    if (parsed.version !== 1) return null
    if (parsed.browserMode !== undefined && parsed.browserMode !== 'headless' && parsed.browserMode !== 'headed') return null
    if (typeof parsed.pid !== 'number' || typeof parsed.port !== 'number') return null
    if (typeof parsed.workflow !== 'string' || typeof parsed.instanceId !== 'string') return null
    if (typeof parsed.startedAt !== 'string' || typeof parsed.hostname !== 'string') return null
    return parsed as DaemonLockfile
  } catch {
    return null
  }
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

type ProbeResult = 'match' | 'mismatch' | 'unreachable'

interface WhoamiProbe {
  result: ProbeResult
  shuttingDown: boolean
}

const ALIVE_DAEMONS_CACHE_TTL_MS = 2_000
const aliveDaemonsCache = new Map<string, { value: Promise<Daemon[]>; expires: number }>()

function aliveDaemonsCacheKey(workflow: string, trackerDir?: string): string {
  return `${trackerDir ?? ''}\u0000${workflow}`
}

export function invalidateAliveDaemonsCache(workflow?: string, trackerDir?: string): void {
  if (!workflow) {
    aliveDaemonsCache.clear()
    return
  }
  if (trackerDir !== undefined) {
    aliveDaemonsCache.delete(aliveDaemonsCacheKey(workflow, trackerDir))
    return
  }
  for (const key of aliveDaemonsCache.keys()) {
    if (key.endsWith(`\u0000${workflow}`)) aliveDaemonsCache.delete(key)
  }
}

async function probeWhoami(
  port: number,
  expected: { workflow: string; instanceId: string },
  timeoutMs = 1500,
): Promise<WhoamiProbe> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/whoami`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return { result: 'unreachable', shuttingDown: false }
    const body = (await res.json()) as {
      workflow?: string
      instanceId?: string
      shuttingDown?: boolean
    }
    if (body.workflow === expected.workflow && body.instanceId === expected.instanceId) {
      return { result: 'match', shuttingDown: body.shuttingDown === true }
    }
    return { result: 'mismatch', shuttingDown: false }
  } catch {
    return { result: 'unreachable', shuttingDown: false }
  }
}

export async function isDaemonResponsive(daemon: Daemon, timeoutMs = 1500): Promise<boolean> {
  const probe = await probeWhoami(
    daemon.port,
    { workflow: daemon.workflow, instanceId: daemon.instanceId },
    timeoutMs,
  )
  return probe.result === 'match'
}

export async function isDaemonAvailableForHandoff(
  daemon: Daemon,
  timeoutMs = 1500,
): Promise<boolean> {
  const probe = await probeWhoami(
    daemon.port,
    { workflow: daemon.workflow, instanceId: daemon.instanceId },
    timeoutMs,
  )
  return probe.result === 'match' && !probe.shuttingDown
}

async function filterDaemonsBy(
  daemons: Daemon[],
  keep: (d: Daemon) => Promise<boolean>,
): Promise<Daemon[]> {
  const results = await Promise.all(daemons.map(async (d) => ((await keep(d)) ? d : null)))
  return results.filter((d): d is Daemon => d !== null)
}

export async function filterResponsiveDaemons(
  daemons: Daemon[],
  timeoutMs = 1500,
): Promise<Daemon[]> {
  return filterDaemonsBy(daemons, (d) => isDaemonResponsive(d, timeoutMs))
}

export async function filterPeersAvailableForHandoff(
  daemons: Daemon[],
  timeoutMs = 1500,
): Promise<Daemon[]> {
  return filterDaemonsBy(daemons, (d) => isDaemonAvailableForHandoff(d, timeoutMs))
}

export async function filterDaemonsNotShuttingDown(
  daemons: Daemon[],
  timeoutMs = 1500,
): Promise<Daemon[]> {
  return filterDaemonsBy(daemons, async (d) => {
    const probe = await probeWhoami(
      d.port,
      { workflow: d.workflow, instanceId: d.instanceId },
      timeoutMs,
    )
    return !(probe.result === 'match' && probe.shuttingDown)
  })
}

function safeUnlink(path: string): void {
  try {
    unlinkSync(path)
  } catch { log.debug("Daemon lock removal unavailable") }
}

export function findAliveDaemons(workflow: string, trackerDir?: string): Promise<Daemon[]> {
  const key = aliveDaemonsCacheKey(workflow, trackerDir)
  const cached = aliveDaemonsCache.get(key)
  const now = Date.now()
  if (cached && cached.expires > now) return cached.value
  const value = findAliveDaemonsUncached(workflow, trackerDir)
  aliveDaemonsCache.set(key, { value, expires: now + ALIVE_DAEMONS_CACHE_TTL_MS })
  return value
}

async function findAliveDaemonsUncached(workflow: string, trackerDir?: string): Promise<Daemon[]> {
  const dir = daemonsDir(trackerDir)
  if (!existsSync(dir)) return []
  const prefix = `${workflow}-`
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  const candidates = entries.filter(
    (f) => f.startsWith(prefix) && f.endsWith('.lock.json') && !f.includes('.lock.json.tmp'),
  )
  const probeResults = await Promise.all(
    candidates.map(async (entry) => {
      const path = join(dir, entry)
      const lock = readLockfile(path)
      if (!lock || lock.workflow !== workflow) {
        safeUnlink(path)
        return null
      }
      if (!isProcessAlive(lock.pid)) {
        safeUnlink(path)
        return null
      }
      const probe = (await probeWhoami(lock.port, {
        workflow: lock.workflow,
        instanceId: lock.instanceId,
      })).result
      if (probe === 'mismatch') {
        safeUnlink(path)
        return null
      }
      return {
        workflow: lock.workflow,
        instanceId: lock.instanceId,
        pid: lock.pid,
        ...(lock.parentPid ? { parentPid: lock.parentPid } : {}),
        port: lock.port,
        startedAt: lock.startedAt,
        lockfilePath: path,
        ...(lock.browserMode ? { browserMode: lock.browserMode } : {}),
      } satisfies Daemon
    }),
  )
  const alive = probeResults.filter((d): d is Daemon => d !== null)
  alive.sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  return alive
}

export function scanAliveDaemonInstanceNames(
  workflow: string,
  trackerDir?: string,
): Set<string> {
  const names = new Set<string>()
  const dir = daemonsDir(trackerDir)
  if (!existsSync(dir)) return names
  const prefix = `${workflow}-`
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return names
  }
  const candidates = entries.filter(
    (f) => f.startsWith(prefix) && f.endsWith('.lock.json') && !f.includes('.lock.json.tmp'),
  )
  for (const entry of candidates) {
    const lock = readLockfile(join(dir, entry))
    if (!lock || lock.workflow !== workflow) continue
    if (!isProcessAlive(lock.pid)) continue
    if (!lock.instanceName) continue
    names.add(lock.instanceName)
  }
  return names
}

const delay = sleep

export async function killOrphanedChromiumProcesses(): Promise<number> {
  if (process.platform === 'win32') return killOrphanedChromiumProcessesWindows()
  const patterns = ['Chromium\\.app/Contents/MacOS/Chromium', 'chrome-linux/chrome']
  const candidates = new Set<number>()
  for (const pat of patterns) {
    try {
      const out = execFileSync('pgrep', ['-f', pat], {
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 2000,
      }).toString()
      for (const line of out.trim().split('\n')) {
        const pid = Number(line.trim())
        if (Number.isFinite(pid) && pid > 0 && pid !== process.pid) candidates.add(pid)
      }
    } catch { continue }
  }
  if (candidates.size === 0) return 0
  let killed = 0
  for (const pid of candidates) {
    let ppid: number
    try {
      const out = execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], {
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 1000,
      }).toString().trim()
      ppid = Number.parseInt(out, 10)
    } catch {
      continue
    }
    if (!Number.isFinite(ppid) || ppid === null) continue
    const ownerAlive = ppid !== 1 && isProcessAlive(ppid)
    if (ownerAlive) continue
    try {
      process.kill(pid, 'SIGKILL')
      killed++
    } catch { continue }
  }
  return killed
}

async function killOrphanedChromiumProcessesWindows(): Promise<number> {
  let orphans: number[]
  try {
    orphans = selectOrphanedPlaywrightChromium(await readWindowsProcessTableAsync(), process.pid)
  } catch (err) {
    log.warn(`Windows browser cleanup skipped: ${errorMessage(err)}`)
    return 0
  }
  let killed = 0
  for (const pid of orphans) {
    try {
      process.kill(pid, 'SIGKILL')
      killed++
    } catch { continue }
  }
  return killed
}

export async function spawnDaemon(workflow: string, trackerDir?: string, browserMode: Daemon['browserMode'] = 'headed'): Promise<Daemon> {
  const { command, args } = resolveWorkerCommand(workflow)
  ensureDaemonsDir(trackerDir)
  const logName = `${workflow}-${new Date().toISOString().replace(/[:.]/g, '-')}.log`
  const logPath = join(daemonsDir(trackerDir), logName)
  const logFd = openSync(logPath, 'a')
  const env: NodeJS.ProcessEnv = { ...process.env, HRAUTO_WORKER_BROWSER_MODE: browserMode }
  if (trackerDir) env.HRAUTO_TRACKER_DIR = resolve(trackerDir)
  let child: ChildProcess
  try {
    child = spawn(command, args, {
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
      env,
    })
  } finally {
    closeSync(logFd)
  }
  child.unref()
  const deadline = Date.now() + 5 * 60 * 1000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `daemon process exited (code ${child.exitCode}) before ready — check ${logPath}`,
      )
    }
    invalidateAliveDaemonsCache(workflow, trackerDir)
    const candidates = await findAliveDaemons(workflow, trackerDir)
    const ours = candidates.find(
      (d) => d.pid === child.pid || d.parentPid === child.pid,
    )
    if (ours) {
      invalidateAliveDaemonsCache(workflow, trackerDir)
      return ours
    }
    await delay(500)
  }
  throw new Error(`daemon failed to start within 5min — check ${logPath}`)
}
