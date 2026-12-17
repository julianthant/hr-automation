import { taskBrowserMode, workerBrowserMode } from '../worker-browser-mode.js'
import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import type { RegisteredWorkflow } from '../kernel/types.js'
import { log } from '@hr-automation/tracker/log'
import { runRegistry } from '../run-registry.js'
import {
  findAliveDaemons,
  filterPeersAvailableForHandoff,
} from './registry.js'
import { wakeDaemonsForReleasedParents } from './client.js'
import {
  readQueueState,
  markItemCancelled,
  markItemFailedIfActive,
} from './queue.js'
import {
  emitTrackerRow,
  dateLocal,
  DEFAULT_DIR,
  findLatestEntryForRunOnDate,
  isTerminalTrackerEntryStatus,
  type StampedData,
} from '@hr-automation/tracker/jsonl'
import { isStateDbReady, openStateDb } from '@hr-automation/tracker/state/db'
import type { ControlTaskStore } from '../task-store/index.js'
import { emitItemCancelled } from '@hr-automation/tracker/session-events'
import type { Daemon } from '@hr-automation/contracts/daemon'
import type { DaemonPhase, DaemonState } from './daemon-types.js'
import {
  buildShutdownTrackerData,
  reassignInFlightItem,
  failInFlightItem,
  SHUTDOWN_NO_DAEMON_FAIL_REASON,
  SHUTDOWN_NO_RESPONSIVE_PEER_FAIL_REASON,
  type ShutdownTrackerDataOpts,
} from './in-flight-shutdown.js'
import { resolveTeardownTransition } from '@hr-automation/domain/teardown-transition'
import { terminalizeWithReconciliation } from './terminalization.js'

export { buildShutdownTrackerData }
export type { ShutdownTrackerDataOpts }

export function shouldFailQueuedItemsOnLastDaemonExit(args: {
  authCompleted: boolean
  drainOnlyShutdown: boolean
  handoffPeerCount: number
}): boolean {
  if (args.drainOnlyShutdown) return false
  if (args.handoffPeerCount > 0) return false
  if (!args.authCompleted) return false
  return true
}

export function createAbortLaunchAndKillSession<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  instanceId: string,
  state: DaemonState,
): (reason: string) => void {
  return (reason: string): void => {
    if (!state.launchAbort.signal.aborted) {
      state.launchAbort.abort(new Error(reason))
    }
    const activeRunId = state.activeRun?.runId
    if (activeRunId) {
      void runRegistry
        .cancel(activeRunId, {
          reason: `daemon_shutdown (${reason})`,
          origin: 'shutdown',
          hardKillAfterMs: 0,
        })
        .catch((err) => {
          log.warn(
            `[Daemon ${wf.config.name}/${instanceId}] shutdown cancel of in-flight run failed: ${
              err instanceof Error ? err.message : String(err)
            }`,
          )
        })
    }
    const session = state.activeSession
    if (!session) return
    session.killChromeHard(2_000).catch((err) => {
      log.warn(
        `[Daemon ${wf.config.name}/${instanceId}] killChromeHard after abort failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    })
  }
}

export function installDaemonSignalHandlers<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  instanceId: string,
  state: DaemonState,
  abortLaunchAndKillSession: (reason: string) => void,
): {
  onSigint: () => void
  onSigterm: () => void
  onSighup: () => void
} {
  const sigHandler = (sig: string): void => {
    log.warn(`[Daemon ${wf.config.name}/${instanceId}] received ${sig}; shutting down`)
    state.shuttingDown = true
    state.forceShutdown = true
    state.drainOnlyShutdown = false
    abortLaunchAndKillSession(`Daemon received ${sig}`)
    state.shutdownResolve?.()
    state.wakeResolve?.()
  }
  const onSigint = (): void => sigHandler('SIGINT')
  const onSigterm = (): void => sigHandler('SIGTERM')
  const onSighup = (): void => sigHandler('SIGHUP')
  process.on('SIGINT', onSigint)
  process.on('SIGTERM', onSigterm)
  process.on('SIGHUP', onSighup)
  return { onSigint, onSigterm, onSighup }
}

export interface DaemonShutdownCleanupOpts<TData, TSteps extends readonly string[]> {
  wf: RegisteredWorkflow<TData, TSteps>
  instanceId: string
  trackerDir: string | undefined
  state: DaemonState
  taskStore: ControlTaskStore
  lockPath: string
  lockHealInterval: ReturnType<typeof setInterval>
  workerTickInterval: ReturnType<typeof setInterval>
  onSigint: () => void
  onSigterm: () => void
  onSighup: () => void
  httpHandle: { stop: () => Promise<void> }
  setPhase: (next: DaemonPhase) => void
}

type Snapshot = Pick<NonNullable<DaemonState['activeRun']>, 'runId' | 'itemId' | 'taskId' | 'attemptId' | 'claimGeneration'>
type ExistingTask = ReturnType<ControlTaskStore['getTask']>

export async function runDaemonShutdownCleanup<TData, TSteps extends readonly string[]>(
  opts: DaemonShutdownCleanupOpts<TData, TSteps>,
): Promise<void> {
  const {
    wf,
    instanceId,
    state,
    lockPath,
    lockHealInterval,
    workerTickInterval,
    onSigint,
    onSigterm,
    onSighup,
    httpHandle,
    setPhase,
  } = opts
  for (const handle of runRegistry.list()) {
    void runRegistry
      .cancel(handle.runId, { reason: 'daemon_shutdown', origin: 'shutdown', hardKillAfterMs: 0 })
      .catch(err => log.warn('Shutdown cancellation failed: ' + String(err)))
  }
  try {
    await settleShutdown(opts)
  } catch (e) {
    log.warn(
      `[Daemon ${wf.config.name}/${instanceId}] orphan-queue cleanup failed: ${
        e instanceof Error ? e.message : String(e)
      }`,
    )
  }
  process.off('SIGINT', onSigint)
  process.off('SIGTERM', onSigterm)
  process.off('SIGHUP', onSighup)
  clearInterval(lockHealInterval)
  clearInterval(workerTickInterval)
  try {
    unlinkSync(lockPath)
  } catch { log.debug("Daemon lock removal unavailable") }
  await httpHandle.stop()
  setPhase('exited')
  try {
    state.workerStore?.markWorkerStatus({
      workerId: instanceId,
      status: state.forceShutdown || state.exitError ? 'dead' : 'stopped',
      phase: 'exited',
    })
  } catch { log.debug("Failed to record worker exit") }
  log.step(`[Daemon ${wf.config.name}/${instanceId}] exited cleanly`)
}

async function settleShutdown<TData, TSteps extends readonly string[]>(opts: DaemonShutdownCleanupOpts<TData, TSteps>) {
  const { state, wf, instanceId, trackerDir } = opts
  const activeRunSnapshot = state.activeRun
  const inFlightSnapshot = activeRunSnapshot
    ? {
        itemId: activeRunSnapshot.itemId,
        runId: activeRunSnapshot.runId,
        ...(activeRunSnapshot.taskId ? { taskId: activeRunSnapshot.taskId } : {}),
        ...(activeRunSnapshot.attemptId ? { attemptId: activeRunSnapshot.attemptId } : {}),
        ...(activeRunSnapshot.claimGeneration !== undefined ? { claimGeneration: activeRunSnapshot.claimGeneration } : {}),
      }
    : null
  const otherAlive = (await findAliveDaemons(wf.config.name, trackerDir)).filter(
    (d: Daemon) => d.instanceId !== instanceId && (d.browserMode ?? 'headed') === workerBrowserMode(),
  )
  if (inFlightSnapshot) await settleActive(opts, inFlightSnapshot, otherAlive)
  await settleQueued(opts, otherAlive)
}

function alreadyTerminal<TData, TSteps extends readonly string[]>(opts: DaemonShutdownCleanupOpts<TData, TSteps>, inFlightSnapshot: Snapshot, existingTask: ExistingTask) {
  const { wf, trackerDir } = opts
  const trackerRoot = trackerDir ?? DEFAULT_DIR
  let skipShutdownEmit = existingTask?.state === 'done' || existingTask?.state === 'blocked'
  if (
    !skipShutdownEmit &&
    (existingTask?.state === 'cancelled' || existingTask?.state === 'failed')
  ) {
    const today = dateLocal()
    let latestTerminal = false
    if (isStateDbReady(trackerRoot)) {
      try {
        const stateDb = openStateDb(trackerRoot)
        const row = stateDb.prepare(`
            SELECT status FROM run_events
            WHERE workflow = @workflow AND tracker_date = @date
              AND item_id = @itemId AND run_id = @runId
            ORDER BY event_ms DESC, id DESC
            LIMIT 1
          `).get({
          workflow: wf.config.name,
          date: today,
          itemId: inFlightSnapshot.itemId,
          runId: inFlightSnapshot.runId,
        }) as { status?: string } | undefined
        if (row?.status === 'done' || row?.status === 'failed' || row?.status === 'skipped') {
          latestTerminal = true
        }
      } catch { log.debug("Terminal row lookup failed") }
    }
    if (!latestTerminal) {
      const latest = findLatestEntryForRunOnDate(
        wf.config.name,
        inFlightSnapshot.itemId,
        inFlightSnapshot.runId,
        today,
        trackerRoot,
      )
      if (latest && isTerminalTrackerEntryStatus(latest)) latestTerminal = true
    }
    if (latestTerminal) skipShutdownEmit = true
  }
  return skipShutdownEmit
}

async function settleActive<TData, TSteps extends readonly string[]>(opts: DaemonShutdownCleanupOpts<TData, TSteps>, inFlightSnapshot: Snapshot, otherAlive: Daemon[]) {
  const { state, taskStore, wf, instanceId, trackerDir } = opts
  const existingTask = inFlightSnapshot.taskId ? taskStore.getTask(inFlightSnapshot.taskId) : null
  const skipShutdownEmit = alreadyTerminal(opts, inFlightSnapshot, existingTask)
  const responsivePeers =
    state.reassignInFlight && otherAlive.length > 0 && inFlightSnapshot.taskId
      ? await filterPeersAvailableForHandoff(otherAlive)
      : []
  const shutdownItem = {
    ...inFlightSnapshot, workerId: instanceId, input: existingTask?.input,
    ...(existingTask?.parentRunId ? { parentRunId: existingTask.parentRunId } : {}),
  }
  const action = resolveTeardownTransition({
    reassignInFlight: state.reassignInFlight,
    forceShutdown: state.forceShutdown,
    hasTaskId: Boolean(inFlightSnapshot.taskId),
    responsivePeerCount: responsivePeers.length,
    pidAlivePeerCount: otherAlive.length,
  })
  if (skipShutdownEmit) {
    state.activeRun = null
  } else if (action.kind === 'reassign' && inFlightSnapshot.taskId) {
    await reassignInFlightItem({
      wf,
      item: { ...shutdownItem, taskId: inFlightSnapshot.taskId },
      responsivePeers,
      taskStore,
      trackerDir,
      logTag: `Daemon ${wf.config.name}/${instanceId}`,
    })
    state.activeRun = null
  } else if (action.kind === 'fail') {
    if (action.reason === 'no-responsive-peer') {
      log.warn(
        `[Daemon ${wf.config.name}/${instanceId}] per-instance stop — ${otherAlive.length} peer(s) appeared alive but none responded to /whoami; failing in-flight item ${inFlightSnapshot.itemId} instead of parking it`,
      )
    }
    await failInFlightItem({
      wf,
      item: shutdownItem,
      failReason:
        action.reason === 'no-responsive-peer'
          ? SHUTDOWN_NO_RESPONSIVE_PEER_FAIL_REASON
          : SHUTDOWN_NO_DAEMON_FAIL_REASON,
      taskStore,
      trackerDir,
      bestEffort: true,
      settleDependency: false,
      claimTerminalWrite: () => runRegistry.claimTerminalWrite(inFlightSnapshot.runId),
      commitTerminalWrite: () => runRegistry.commitTerminalWrite(inFlightSnapshot.runId),
      rollbackTerminalWrite: () => runRegistry.rollbackTerminalWrite(inFlightSnapshot.runId),
    })
    state.activeRun = null
  } else {
    await cancelOnShutdown(opts, inFlightSnapshot, existingTask)
  }
}

async function cancelOnShutdown<TData, TSteps extends readonly string[]>(opts: DaemonShutdownCleanupOpts<TData, TSteps>, inFlightSnapshot: Snapshot, existingTask: ExistingTask) {
  const { state, taskStore, wf, instanceId, trackerDir } = opts
  const nowIso = new Date().toISOString()
  const cancelReason = 'Daemon stopped while processing this item (browser closed or crashed).'
  const cancelTerminal =
    inFlightSnapshot.taskId && inFlightSnapshot.attemptId &&
    inFlightSnapshot.claimGeneration !== undefined
      ? await terminalizeWithReconciliation({
          desiredState: 'cancelled',
          transition: () => markItemCancelled(
            wf.config.name,
            inFlightSnapshot.itemId,
            cancelReason,
            inFlightSnapshot.runId,
            trackerDir,
            inFlightSnapshot.claimGeneration,
            instanceId,
          ),
          readTask: () => taskStore.getTask(inFlightSnapshot.taskId!),
          blockUncertain: (reason) => taskStore.markTaskBlockedUncertain({
            taskId: inFlightSnapshot.taskId!,
            attemptId: inFlightSnapshot.attemptId!,
            workerId: instanceId,
            claimGeneration: inFlightSnapshot.claimGeneration!,
            error: reason,
          }),
        })
      : { kind: 'unconfirmed' as const, error: 'shutdown cancel lacks a complete claim fence' }
  const shouldEmitCancel = cancelTerminal.kind === 'applied' || cancelTerminal.kind === 'reconciled'
  publishCancellation(opts, inFlightSnapshot, existingTask, nowIso, cancelReason, cancelTerminal)
  try {
    if (shouldEmitCancel && state.workflowInstanceForCleanup) {
      emitItemCancelled(
        state.workflowInstanceForCleanup,
        inFlightSnapshot.itemId,
        cancelReason,
        trackerDir,
        inFlightSnapshot.runId,
      )
    }
  } catch { log.debug("In-flight shutdown transition failed") }
  state.activeRun = null
}

function publishCancellation<TData, TSteps extends readonly string[]>(
  opts: DaemonShutdownCleanupOpts<TData, TSteps>, inFlightSnapshot: Snapshot, existingTask: ExistingTask,
  nowIso: string, cancelReason: string, cancelTerminal: import('./terminalization.js').TerminalizationResult,
) {
  const { wf, instanceId, trackerDir } = opts
  const cancelled = cancelTerminal.kind === 'applied' || cancelTerminal.kind === 'reconciled'
  if (cancelTerminal.kind === 'unconfirmed') {
    log.error(
      `[Daemon ${wf.config.name}/${instanceId}] shutdown terminalization remains unconfirmed; ` +
      `task stays non-queued for recovery: ${cancelTerminal.error}`,
    )
  }
  if (!cancelled && cancelTerminal.kind !== 'blocked-uncertain') return
  if (cancelled && !runRegistry.claimTerminalWrite(inFlightSnapshot.runId)) return
  try {
    const parentRunId = existingTask?.parentRunId
    emitTrackerRow({
      workflow: wf.config.name, timestamp: nowIso, id: inFlightSnapshot.itemId, runId: inFlightSnapshot.runId,
      status: 'failed', step: cancelled ? 'cancelled' : 'terminalization-uncertain',
      data: buildShutdownTrackerData(wf, existingTask?.input, parentRunId, {
        runId: inFlightSnapshot.runId, trackerDir,
      }) as StampedData,
      ...(parentRunId ? { parentRunId } : {}),
      error: cancelled ? cancelReason : cancelTerminal.error,
    }, trackerDir)
    if (cancelled) runRegistry.commitTerminalWrite(inFlightSnapshot.runId)
  } catch (emitErr) {
    if (cancelled) {
      runRegistry.rollbackTerminalWrite(inFlightSnapshot.runId)
      log.warn(
        `[Daemon ${wf.config.name}/${instanceId}] shutdown cancelled-row emit failed: ${
          emitErr instanceof Error ? emitErr.message : String(emitErr)
        }`,
      )
    } else {
      log.warn(`[Daemon ${wf.config.name}/${instanceId}] uncertainty-row emit failed: ${String(emitErr)}`)
    }
  }
}

async function settleQueued<TData, TSteps extends readonly string[]>(opts: DaemonShutdownCleanupOpts<TData, TSteps>, otherAlive: Daemon[]) {
  const { wf, state, instanceId, trackerDir } = opts
  const handoffPeers =
    otherAlive.length > 0 ? await filterPeersAvailableForHandoff(otherAlive) : []
  if (handoffPeers.length === 0 && !state.drainOnlyShutdown) {
    const queueState = await readQueueState(wf.config.name, trackerDir)
    const ownQueue = queueState.queued.filter(item => taskBrowserMode(item.input) === workerBrowserMode())
    if (ownQueue.length > 0) {
      if (
        !shouldFailQueuedItemsOnLastDaemonExit({
          authCompleted: state.authCompleted,
          drainOnlyShutdown: state.drainOnlyShutdown,
          handoffPeerCount: handoffPeers.length,
        })
      ) {
        if (!state.authCompleted) {
          log.warn(
            `[Daemon ${wf.config.name}/${instanceId}] last daemon exiting during auth with ${ownQueue.length} unclaimed queue item(s); leaving them queued for a new worker`,
          )
        }
      } else {
        log.warn(
          `[Daemon ${wf.config.name}/${instanceId}] last daemon exiting with ${ownQueue.length} unclaimed queue item(s); marking failed (no daemon available)`,
        )
        const nowIso = new Date().toISOString()
        const failReason =
          'No daemon available to run this item — the last daemon was stopped.'
        const freshState = await readQueueState(wf.config.name, trackerDir).catch(
          () => queueState,
        )
        const stillQueued = new Set(freshState.queued.map((q) => q.id))
        for (const item of ownQueue) {
          if (!stillQueued.has(item.id)) {
            continue
          }
          await failQueued(opts, item, nowIso, failReason)
        }
      }
    }
  }
}

async function failQueued<TData, TSteps extends readonly string[]>(
  opts: DaemonShutdownCleanupOpts<TData, TSteps>, item: import('@hr-automation/contracts/daemon').QueueItem, nowIso: string, failReason: string,
) {
  const { wf, instanceId, trackerDir, taskStore } = opts
  const runId = item.runId ?? randomUUID()
  let won: boolean
  try {
    won = await markItemFailedIfActive(wf.config.name, item.id, failReason, runId, trackerDir)
  } catch (e) {
    won = false
    log.warn(
      `[Daemon ${wf.config.name}/${instanceId}] mark-terminal threw for queued item '${item.id}' — not treating as won: ${
        e instanceof Error ? e.message : String(e)
      }`,
    )
  }
  if (!won) return
  if (item.taskId) {
    try {
      const released = taskStore.markDependencyFromChildTerminal({
        childTaskId: item.taskId,
        childState: 'failed',
      })
      void wakeDaemonsForReleasedParents(released, trackerDir)
    } catch (e) {
      log.warn(
        `[Daemon ${wf.config.name}/${instanceId}] dependency settle failed for queued item '${item.id}' (taskId ${item.taskId}) — a dependent parent may stay stuck waiting: ${
          e instanceof Error ? e.message : String(e)
        }`,
      )
    }
  }
  try {
    const data = buildShutdownTrackerData(wf, item.input, item.parentRunId, {
      runId,
      trackerDir,
    }) as StampedData
    emitTrackerRow(
      {
        workflow: wf.config.name,
        timestamp: nowIso,
        id: item.id,
        runId,
        status: 'failed',
        data,
        ...(item.parentRunId ? { parentRunId: item.parentRunId } : {}),
        error: failReason,
      },
      trackerDir,
    )
  } catch (e) {
    log.warn(
      `[Daemon ${wf.config.name}/${instanceId}] failed-row emit threw for queued item '${item.id}': ${
        e instanceof Error ? e.message : String(e)
      }`,
    )
  }
}
