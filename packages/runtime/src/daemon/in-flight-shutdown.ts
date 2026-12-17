import type { RegisteredWorkflow } from '../kernel/types.js'
import { log } from '@hr-automation/tracker/log'
import { wakeDaemons, wakeDaemonsForReleasedParents } from './client.js'
import { markItemFailed } from './queue.js'
import { emitTrackerRow, type StampedData } from '@hr-automation/tracker/jsonl'
import { buildHttpPendingData, buildTrackerDataForInput } from './enqueue-dispatch.js'
import { deriveRowArchetype, resolveArchetype } from '@hr-automation/domain/row-archetype'
import { findFrozenTraceId } from '@hr-automation/tracker/find-latest-entry'
import type { ControlTaskStore } from '../task-store/index.js'
import type { Daemon } from '@hr-automation/contracts/daemon'

export interface ShutdownTrackerDataOpts {
  runId?: string
  trackerDir?: string
}

export function buildShutdownTrackerData<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  input: unknown,
  parentRunId?: string,
  opts?: ShutdownTrackerDataOpts,
): Record<string, string> {
  let data: Record<string, string>
  try {
    data = buildHttpPendingData(wf, input, parentRunId)
  } catch (err) {
    log.warn(
      `[Daemon ${wf.config.name}] buildShutdownTrackerData fell back to minimal stamp: ${
        err instanceof Error ? err.message : String(err)
      }`,
    )
    data = buildTrackerDataForInput(input)
    data.archetype = deriveRowArchetype(
      resolveArchetype(wf.config, input as TData),
      parentRunId,
    )
  }
  preserveFrozenTraceId(data, wf.config.name, opts)
  return data
}

function preserveFrozenTraceId(
  data: Record<string, string>,
  workflow: string,
  opts: ShutdownTrackerDataOpts | undefined,
): void {
  if (!opts?.runId || data.__traceId) return
  const priorTraceId = findFrozenTraceId({
    workflow,
    runId: opts.runId,
    ...(opts.trackerDir ? { trackerDir: opts.trackerDir } : {}),
  })
  if (priorTraceId) data.__traceId = priorTraceId
}

export const SHUTDOWN_NO_DAEMON_FAIL_REASON =
  'Daemon stopped and no other daemon is available to finish this item.'

export const SHUTDOWN_NO_RESPONSIVE_PEER_FAIL_REASON =
  'Daemon stopped and no responsive peer daemon was available to finish this item.'

export interface InFlightShutdownItem {
  itemId: string
  runId: string
  taskId?: string
  attemptId?: string
  workerId?: string
  claimGeneration?: number
  input?: unknown
  parentRunId?: string
}

export function emitShutdownRow<TData, TSteps extends readonly string[]>(args: {
  wf: RegisteredWorkflow<TData, TSteps>
  item: InFlightShutdownItem
  status: 'pending' | 'failed'
  step?: string
  error?: string
  trackerDir: string | undefined
  timestamp?: string
}): void {
  const { wf, item, status, step, error, trackerDir } = args
  emitTrackerRow(
    {
      workflow: wf.config.name,
      timestamp: args.timestamp ?? new Date().toISOString(),
      id: item.itemId,
      runId: item.runId,
      status,
      ...(step ? { step } : {}),
      data: buildShutdownTrackerData(wf, item.input, item.parentRunId, {
        runId: item.runId,
        trackerDir,
      }) as StampedData,
      ...(item.parentRunId ? { parentRunId: item.parentRunId } : {}),
      ...(error ? { error } : {}),
    },
    trackerDir,
  )
}

export async function reassignInFlightItem<TData, TSteps extends readonly string[]>(args: {
  wf: RegisteredWorkflow<TData, TSteps>
  item: InFlightShutdownItem & { taskId: string }
  responsivePeers: Daemon[]
  taskStore: ControlTaskStore
  trackerDir: string | undefined
  logTag: string
}): Promise<void> {
  const { wf, item, responsivePeers, taskStore, trackerDir, logTag } = args
  const outcome = taskStore.returnTaskToQueued({
    taskId: item.taskId,
    ...(item.attemptId ? { attemptId: item.attemptId } : {}),
    ...(item.workerId ? { workerId: item.workerId } : {}),
    ...(item.claimGeneration !== undefined ? { claimGeneration: item.claimGeneration } : {}),
  })
  if (outcome.kind !== 'applied') {
    const current = taskStore.getTask(item.taskId)
    const handedOff = current !== null && (
      current.state === 'queued' || current.state === 'done' || current.state === 'failed' ||
      current.state === 'cancelled' || current.state === 'blocked' ||
      (current.claimedByWorkerId !== undefined && current.claimedByWorkerId !== item.workerId)
    )
    if (handedOff) return
    throw new Error(
      `reassignInFlightItem: task ${item.taskId} requeue was not applied (${outcome.kind}) and no handoff is visible`,
    )
  }
  emitShutdownRow({ wf, item, status: 'pending', trackerDir })
  await wakeDaemons(responsivePeers)
  log.step(
    `[${logTag}] per-instance stop — reassigned in-flight item ${item.itemId} to ${responsivePeers.length} responsive daemon(s)`,
  )
}

interface FailureOptions<TData, TSteps extends readonly string[]> {
  wf: RegisteredWorkflow<TData, TSteps>
  item: InFlightShutdownItem
  failReason: string
  taskStore: ControlTaskStore
  trackerDir: string | undefined
  timestamp?: string
  bestEffort?: boolean
  settleDependency?: boolean
  claimTerminalWrite?: () => boolean
  commitTerminalWrite?: () => void
  rollbackTerminalWrite?: () => void
}

async function markAndSettle<TData, TSteps extends readonly string[]>(args: FailureOptions<TData, TSteps>): Promise<boolean> {
  const { wf, item, failReason, taskStore, trackerDir } = args
  const settleDependency = args.settleDependency ?? true
  const outcome = await markItemFailed(
    wf.config.name,
    item.itemId,
    failReason,
    item.runId,
    trackerDir,
    item.claimGeneration,
    item.workerId,
  )
  if (outcome.kind !== 'applied') {
    if (outcome.kind === 'already-terminal') return false
    if (item.taskId) {
      const current = taskStore.getTask(item.taskId)
      const positivelyMoved = current !== null && (
        current.state === 'queued' || current.state === 'done' || current.state === 'failed' ||
        current.state === 'cancelled' || current.state === 'blocked' ||
        (current.claimedByWorkerId !== undefined && current.claimedByWorkerId !== item.workerId)
      )
      if (positivelyMoved) return false
    }
    throw new Error(
      `failInFlightItem: task ${item.taskId ?? 'missing'} terminal transition was not applied ` +
      `(${outcome.kind}) and no terminal/handoff state is visible`,
    )
  }
  if (settleDependency && item.taskId) {
    const released = taskStore.markDependencyFromChildTerminal({
      childTaskId: item.taskId,
      childState: 'failed',
    })
    void wakeDaemonsForReleasedParents(released, trackerDir)
  }
  return true
}

export async function failInFlightItem<TData, TSteps extends readonly string[]>(args: FailureOptions<TData, TSteps>): Promise<void> {
  const { wf, item, failReason, trackerDir, bestEffort, claimTerminalWrite } = args
  const nowIso = args.timestamp ?? new Date().toISOString()
  if (bestEffort) {
    let applied = false
    try {
      applied = await markAndSettle(args)
    } catch (e) {
      log.warn(
        `[Daemon ${wf.config.name}] shutdown mark/settle failed for item '${item.itemId}' (taskId ${item.taskId ?? 'n/a'}): ${
          e instanceof Error ? e.message : String(e)
        }`,
      )
    }
    const shouldEmitRow = applied && (claimTerminalWrite ? claimTerminalWrite() : true)
    if (shouldEmitRow) {
      try {
        emitShutdownRow({ wf, item, status: 'failed', error: failReason, trackerDir, timestamp: nowIso })
        args.commitTerminalWrite?.()
      } catch (e) {
        args.rollbackTerminalWrite?.()
        log.warn(
          `[Daemon ${wf.config.name}] shutdown failed-row emit threw for item '${item.itemId}': ${
            e instanceof Error ? e.message : String(e)
          }`,
        )
      }
    }
    return
  }
  const applied = await markAndSettle(args)
  if (!applied) return
  const shouldEmitRow = claimTerminalWrite ? claimTerminalWrite() : true
  if (shouldEmitRow) {
    try {
      emitShutdownRow({ wf, item, status: 'failed', error: failReason, trackerDir, timestamp: nowIso })
      args.commitTerminalWrite?.()
    } catch (err) {
      args.rollbackTerminalWrite?.()
      throw err
    }
  }
}
