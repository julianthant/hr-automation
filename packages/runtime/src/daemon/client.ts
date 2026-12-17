import { taskBrowserMode } from '../worker-browser-mode.js'
import { randomUUID, type UUID } from 'node:crypto'
import { filterDaemonsNotShuttingDown, findAliveDaemons, invalidateAliveDaemonsCache, killOrphanedChromiumProcesses, spawnDaemon } from './registry.js'
import { enqueueItems } from './queue.js'
import { deriveItemId, splitPrefilled } from '../kernel/workflow-tracker-data.js'
import { log } from '@hr-automation/tracker/log'
import type { Daemon, DaemonFlags, EnqueueResult } from '@hr-automation/contracts/daemon'
import type { RegisteredWorkflow } from '../kernel/types.js'

export type OnPreEmitPending<TData> = (
  input: TData,
  runId: string,
  parentRunId: string | undefined,
  itemId: string,
) => void

export type OnPreEmitFailed<TData> = (input: TData, runId: string, error: string, itemId: string) => void

export interface PreparedDaemonEnqueueItem<TData> {
  input: TData
  itemId: string
  runId: string
  parentRunId?: string
}

export function computeSpawnPlan(aliveCount: number, flags: DaemonFlags): number {
  const desired = flags.parallel ?? 1
  const deficit = Math.max(0, desired - aliveCount)
  return flags.new ? Math.max(1, deficit) : deficit
}

const daemonSpawnChains = new Map<string, Promise<unknown>>()

function daemonSpawnLockKey(workflow: string, trackerDir?: string): string {
  return `${trackerDir ?? ''}\u0000${workflow}`
}

function withDaemonSpawnLock<T>(
  workflow: string,
  trackerDir: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const key = daemonSpawnLockKey(workflow, trackerDir)
  const prev = daemonSpawnChains.get(key) ?? Promise.resolve()
  const result = prev.then(fn, fn)
  const tail = result.then(
    () => {},
    () => {},
  )
  daemonSpawnChains.set(key, tail)
  void tail.then(() => {
    if (daemonSpawnChains.get(key) === tail) daemonSpawnChains.delete(key)
  })
  return result
}

type SpawnDaemonFn = (workflow: string, trackerDir?: string, mode?: Daemon['browserMode']) => Promise<Daemon>
let spawnDaemonImpl: SpawnDaemonFn = spawnDaemon

export function __setSpawnDaemonImplForTests(fn: SpawnDaemonFn | null): void {
  spawnDaemonImpl = fn ?? spawnDaemon
}

export function __resetDaemonSpawnLocksForTests(): void {
  daemonSpawnChains.clear()
}

export async function wakeDaemons(daemons: Daemon[]): Promise<void> {
  await Promise.all(
    daemons.map(async (d) => {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 2_000)
      try {
        await fetch(`http://127.0.0.1:${d.port}/wake`, {
          method: 'POST',
          signal: ctrl.signal,
        })
      } catch { log.debug("Daemon wake unavailable") } finally {
        clearTimeout(timer)
      }
    }),
  )
}

export async function wakeDaemonsForReleasedParents(
  released: ReadonlyArray<{ taskId: string; workflow: string }>,
  trackerDir?: string,
): Promise<void> {
  const workflows = [...new Set(released.map((r) => r.workflow))]
  await Promise.all(
    workflows.map(async (workflow) => {
      try {
        const alive = await findAliveDaemons(workflow, trackerDir)
        await wakeDaemons(alive)
      } catch { log.debug("Released parent wake failed") }
    }),
  )
}

export async function ensureDaemonsAvailable(
  workflow: string,
  flags: DaemonFlags = {},
  opts: { trackerDir?: string; quiet?: boolean; skipWake?: boolean } = {},
): Promise<Daemon[]> {
  const { trackerDir, quiet, skipWake = false } = opts
  const daemons = await withDaemonSpawnLock(workflow, trackerDir, async () => {
    invalidateAliveDaemonsCache(workflow, trackerDir)
    const aliveRaw = await findAliveDaemons(workflow, trackerDir)
    const mode = flags.browserMode ?? 'headed'
    if (mode === 'headless' && aliveRaw.some(d => d.browserMode === undefined)) {
      throw new Error('Restart older workers for this workflow before starting a hidden run.')
    }
    const alive = await filterDaemonsNotShuttingDown(aliveRaw.filter(d => (d.browserMode ?? 'headed') === mode))
    const spawnCount = computeSpawnPlan(alive.length, flags)
    await cleanBeforeSpawn(spawnCount, quiet)
    if (!quiet && spawnCount > 0) {
      const why =
        flags.parallel !== undefined
          ? flags.new
            ? `--parallel ${flags.parallel} --new (${alive.length} alive)`
            : `--parallel ${flags.parallel} (${alive.length} alive)`
          : flags.new
            ? `--new (${alive.length} alive)`
            : `no alive daemons`
      log.step(`[Daemon] Spawning ${spawnCount} new ${workflow} daemon(s) (${why}).`)
      if (process.env.HRAUTO_E2E_STUBS !== '1') {
        log.step('[Daemon] Approve Duo(s) in the new browser window(s); this takes 30s–2min.')
      }
    } else if (!quiet && alive.length > 0) {
      log.step(`[Daemon] Reusing ${alive.length} alive ${workflow} daemon(s); no spawn needed.`)
    }
    const spawned: Daemon[] = []
    for (let i = 0; i < spawnCount; i++) {
      const d = await spawnDaemonImpl(workflow, trackerDir, mode)
      if ((d.browserMode ?? 'headed') !== mode) throw new Error('Worker started with the wrong browser mode')
      spawned.push(d)
      invalidateAliveDaemonsCache(workflow, trackerDir)
    }
    return [...alive, ...spawned]
  })
  if (daemons.length === 0) {
    throw new Error('ensureDaemonsAvailable: expected at least one daemon after spawn phase')
  }
  if (!skipWake) {
    await wakeDaemons(daemons)
  }
  return daemons
}

async function cleanBeforeSpawn(spawnCount: number, quiet: boolean | undefined) {
  if (spawnCount > 0) {
    try {
      const killed = await killOrphanedChromiumProcesses()
      if (killed > 0 && !quiet) {
        log.step(`[Daemon] Killed ${killed} orphaned Chromium process(es) before spawn.`)
      }
    } catch (err) {
      log.warn(
        `[Daemon] Orphan-chromium cleanup failed (continuing): ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }
}

export interface EnqueueOptions<TData> {
  trackerDir?: string
  quiet?: boolean
  priority?: number
  onPreEmitPending?: OnPreEmitPending<TData>
  onPreEmitFailed?: OnPreEmitFailed<TData>
  onPreparedItems?: (items: Array<PreparedDaemonEnqueueItem<TData>>) => void | Promise<void>
  deriveItemId?: (input: TData) => string
  parentRunId?: string
  runIds?: ReadonlyArray<UUID>
  existingTaskPolicy?: 'adopt' | 'idempotent'
}

export async function ensureDaemonsAndEnqueue<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  inputs: TData[],
  flags: DaemonFlags = {},
  opts: EnqueueOptions<TData> = {},
): Promise<EnqueueResult> {
  const { trackerDir, quiet, onPreEmitPending, parentRunId } = opts
  const { ids, runIds, browserMode } = prepareBatch(inputs, wf, opts)
  await publishPending(inputs, ids, runIds, opts)
  try {
    const daemons = await ensureDaemonsAvailable(wf.config.name, { ...flags, browserMode }, { trackerDir, quiet, skipWake: true })
    const enqueued = await enqueueItems(
      wf.config.name,
      inputs,
      (_input, i) => ids[i],
      trackerDir,
      runIds,
      parentRunId ? inputs.map(() => parentRunId) : undefined,
      opts.existingTaskPolicy,
      opts.priority,
    )
    if (onPreEmitPending && opts.existingTaskPolicy === 'idempotent') {
      for (let i = 0; i < enqueued.length; i++) {
        if (enqueued[i].reused) continue
        try {
          onPreEmitPending(inputs[i], runIds[i], parentRunId, ids[i])
        } catch (err) {
          log.warn(
            `ensureDaemonsAndEnqueue: post-commit onPreEmitPending threw for '${ids[i]}': ${
              err instanceof Error ? err.message : String(err)
            }`,
          )
        }
      }
    }
    try {
      await wakeDaemons(daemons)
    } catch (err) {
      log.warn(
        `ensureDaemonsAndEnqueue: post-commit daemon wake failed for '${wf.config.name}': ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }
    if (!quiet) {
      for (const { id, position } of enqueued) {
        log.success(`Queued ${wf.config.name} '${id}' (position ${position}).`)
      }
      log.step(`${daemons.length} daemon(s) processing.`)
    }
    return { enqueued, daemons }
  } catch (err) {
    return handleSpawnFailure(err, inputs, ids, runIds, opts)
  }
}

function handleSpawnFailure<TData>(err: unknown, inputs: TData[], ids: string[], runIds: UUID[], opts: EnqueueOptions<TData>): never {
  const { onPreEmitFailed } = opts
  const message = err instanceof Error ? err.message : String(err)
  if (onPreEmitFailed && opts.existingTaskPolicy !== 'idempotent') {
    for (let i = 0; i < inputs.length; i++) {
      try {
        onPreEmitFailed(inputs[i], runIds[i], message, ids[i])
      } catch (cbErr) {
        log.warn(
          `ensureDaemonsAndEnqueue: onPreEmitFailed threw for '${ids[i]}': ${
            cbErr instanceof Error ? cbErr.message : String(cbErr)
          }`,
        )
      }
    }
  }
  throw err
}

async function publishPending<TData>(inputs: TData[], ids: string[], runIds: UUID[], opts: EnqueueOptions<TData>) {
  const { onPreparedItems, onPreEmitPending, parentRunId } = opts
  if (onPreparedItems) {
    await onPreparedItems(
      inputs.map((input, i) => ({
        input,
        itemId: ids[i],
        runId: runIds[i],
        ...(parentRunId ? { parentRunId } : {}),
      }))
    )
  }
  if (onPreEmitPending && opts.existingTaskPolicy !== 'idempotent') {
    for (let i = 0; i < inputs.length; i++) {
      try {
        onPreEmitPending(inputs[i], runIds[i], parentRunId, ids[i])
      } catch (err) {
        log.warn(
          `ensureDaemonsAndEnqueue: onPreEmitPending threw for '${ids[i]}': ${err instanceof Error ? err.message : String(err)}`
        )
      }
    }
  }
}

function prepareBatch<TData, TSteps extends readonly string[]>(inputs: TData[], wf: RegisteredWorkflow<TData, TSteps>, opts: EnqueueOptions<TData>) {
  if (inputs.length === 0) {
    throw new Error('ensureDaemonsAndEnqueue: inputs[] must not be empty')
  }
  const browserMode = taskBrowserMode(inputs[0])
  if (inputs.some(input => taskBrowserMode(input) !== browserMode)) {
    throw new Error('One queue request cannot mix browser modes')
  }
  for (const input of inputs) {
    try {
      const { cleaned } = splitPrefilled(input)
      wf.config.schema.parse(cleaned)
    } catch (err) {
      throw new Error(`validation error: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  }
  const idFn = (input: TData, idx: number): string => {
    const { cleaned } = splitPrefilled(input)
    const cleanedInput = cleaned as TData
    const derived = opts.deriveItemId
      ? opts.deriveItemId(cleanedInput)
      : wf.config.deriveItemId
        ? wf.config.deriveItemId(cleanedInput)
        : deriveItemId(cleanedInput, `${Date.now()}-${idx}-${randomUUID().slice(0, 8)}`)
    if (!derived) {
      throw new Error(
        `ensureDaemonsAndEnqueue: deriveItemId produced an empty id for workflow '${wf.config.name}' (input #${idx}). ` +
        `An empty item id yields rows the tracker validator rejects and the queue can't render — ` +
        `check the workflow's or caller's deriveItemId.`
      )
    }
    return derived
  }
  const ids = inputs.map(idFn)
  if (opts.runIds && opts.runIds.length !== inputs.length) {
    throw new Error(
      `ensureDaemonsAndEnqueue: runIds length ${opts.runIds.length} does not match inputs length ${inputs.length}`
    )
  }
  const runIds: UUID[] = opts.runIds ? [...opts.runIds] : inputs.map(() => randomUUID())
  return { ids, runIds, browserMode }
}

export async function stopDaemon(daemon: Daemon, force: boolean, reassign = false): Promise<void> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 5_000)
  try {
    await fetch(`http://127.0.0.1:${daemon.port}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ force, reassign }),
      signal: ctrl.signal,
    })
  } catch { log.debug("Daemon shutdown request failed") } finally {
    clearTimeout(timer)
  }
}

export async function stopDaemons(
  workflow: string,
  force: boolean,
  trackerDir?: string,
): Promise<number> {
  const alive = await findAliveDaemons(workflow, trackerDir)
  await Promise.all(alive.map((d) => stopDaemon(d, force)))
  invalidateAliveDaemonsCache(workflow, trackerDir)
  return alive.length
}
