import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { workerBrowserMode } from '@hr-automation/runtime/worker-browser-mode'
import { launchBrowser } from './launch.js'
import { log } from '@hr-automation/tracker/log'
import { classifyPlaywrightError, errorMessage } from '@hr-automation/domain/errors'
import { readWindowsProcessTableAsync, listWindowsChildPids, readWindowsProcessTable } from '@hr-automation/platform/process-table'
import type { SystemConfig } from '@hr-automation/runtime/kernel/types'
import type { SystemSlot } from "./session-state.js"

interface LaunchOneOpts {
  system: SystemConfig
}

function listChildPids(parentPid: number): number[] {
  if (process.platform === 'win32') {
    try {
      return listWindowsChildPids(parentPid)
    } catch (err) {
      log.warn(`Unable to list Windows browser children: ${errorMessage(err)}`)
      return []
    }
  }
  try {
    const out = execFileSync('pgrep', ['-P', String(parentPid)], {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1000,
    }).toString()
    return out.trim().split('\n').filter(Boolean).map(Number).filter(Number.isFinite)
  } catch {
    return []
  }
}

export function walkDescendantPids(
  rootPid: number,
  getChildren: (pid: number) => number[],
): number[] {
  const result: number[] = []
  const seen = new Set<number>([rootPid])
  const queue: number[] = [rootPid]
  while (queue.length > 0) {
    const pid = queue.shift() as number
    for (const child of getChildren(pid)) {
      if (seen.has(child)) continue
      seen.add(child)
      result.push(child)
      queue.push(child)
    }
  }
  return result
}

export function listDescendantPids(rootPid: number): number[] {
  try {
    if (process.platform === 'win32') {
      const byParent = new Map<number, number[]>()
      for (const row of readWindowsProcessTable()) {
        const list = byParent.get(row.ppid) ?? []
        list.push(row.pid)
        byParent.set(row.ppid, list)
      }
      return walkDescendantPids(rootPid, (pid) => byParent.get(pid) ?? [])
    }
    return walkDescendantPids(rootPid, listChildPids)
  } catch (err) {
    log.warn(`[Session] descendant pid enumeration failed for pid ${rootPid}: ${errorMessage(err)}`)
    return []
  }
}

interface DefaultLaunchRuntime {
  launchBrowser: typeof launchBrowser
  listChildPids: (pid: number) => number[] | Promise<number[]>
  signalProcess: (pid: number, signal: NodeJS.Signals | 0) => void
  delay: (ms: number) => Promise<void>
}

const DEFAULT_LAUNCH_RUNTIME: DefaultLaunchRuntime = {
  launchBrowser,
  async listChildPids(pid) {
    if (process.platform !== 'win32') return listChildPids(pid)
    try {
      return (await readWindowsProcessTableAsync(pid))
        .filter(row => !row.exe?.toLowerCase().endsWith('powershell.exe'))
        .map(row => row.pid)
    } catch (err) {
      log.warn("Unable to list Windows browser children: " + errorMessage(err))
      return []
    }
  },
  signalProcess: (pid, signal) => process.kill(pid, signal),
  delay: async (ms) => { await sleep(ms) },
}
let defaultLaunchTail: Promise<void> = Promise.resolve()

export async function defaultLaunchOne(
  opts: LaunchOneOpts,
  runtime: DefaultLaunchRuntime = DEFAULT_LAUNCH_RUNTIME,
): Promise<SystemSlot> {
  const previous = defaultLaunchTail
  let release!: () => void
  defaultLaunchTail = new Promise<void>((resolve) => { release = resolve })
  await previous

  const systemId = opts.system.id
  const sessionDir = opts.system.sessionDir
  let childrenBefore: Set<number> | undefined
  try {
    childrenBefore = new Set(await runtime.listChildPids(process.pid))
    const { browser, context, page } = await runtime.launchBrowser({
      ...(workerBrowserMode() === 'headless' ? { headless: true } : {}),
      sessionDir,
      acceptDownloads: opts.system.acceptDownloads,
    })
    const childrenAfter = await runtime.listChildPids(process.pid)
    const newChildren = childrenAfter.filter((p) => !childrenBefore?.has(p))
    const chromiumPid = newChildren[0]
    return { page, context, browser, chromiumPid }
  } catch (e) {
    if (!childrenBefore) throw e
    const childrenAfterFailure = await runtime.listChildPids(process.pid)
    const acquired = childrenAfterFailure.filter((pid) => !childrenBefore?.has(pid))
    for (const pid of acquired) {
      try { runtime.signalProcess(pid, 'SIGTERM') } catch { continue }
    }
    if (acquired.length > 0) await runtime.delay(100)
    for (const pid of acquired) {
      try {
        runtime.signalProcess(pid, 0)
        runtime.signalProcess(pid, 'SIGKILL')
      } catch { continue }
    }
    const classified = classifyPlaywrightError(e)
    if (classified.kind === 'process-singleton') {
      log.error(`[Session: ${systemId}] ProcessSingleton collision — another process holds the Chrome profile lock. pid=${process.pid} sessionDir='${sessionDir ?? '<ephemeral>'}'`)
    } else {
      log.error(`[Session: ${systemId}] launch failed: ${classified.kind} — ${classified.summary}`)
    }
    throw e
  } finally {
    release()
  }
}

export function getProcessIsolatedSessionDir(basePath: string, pid: number = process.pid): string {
  return `${basePath}_pid${pid}`;
}
