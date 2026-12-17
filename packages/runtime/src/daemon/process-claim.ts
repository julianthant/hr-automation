import { workerBrowserMode } from '../worker-browser-mode.js'
import type { Session } from '../kernel/session.js'
import { runOneItem } from '../kernel/run-one-item.js'
import { log } from '@hr-automation/tracker/log'
import {
  findAliveDaemons,
  filterPeersAvailableForHandoff,
} from './registry.js'
import {
  markItemCancelled,
  markItemDone,
  markItemFailed,
} from './queue.js'
import { wakeDaemonsForReleasedParents } from './client.js'
import {
  reassignInFlightItem,
  failInFlightItem,
  SHUTDOWN_NO_DAEMON_FAIL_REASON,
  SHUTDOWN_NO_RESPONSIVE_PEER_FAIL_REASON,
} from './in-flight-shutdown.js'
import { resolveTeardownTransition } from '@hr-automation/domain/teardown-transition'
import type { QueueItem } from '@hr-automation/contracts/daemon'
import {
  emitItemStart,
  emitItemComplete,
  emitItemCancelled,
  emitIdleSignal,
} from '@hr-automation/tracker/session-events'
import { emitTrackerRow, type StampedData } from '@hr-automation/tracker/jsonl'
import { isIdleRefreshSystem } from '@hr-automation/domain/idle-refresh'
import { findFrozenTraceId } from '@hr-automation/tracker/find-latest-entry'
import type { DaemonPhase } from './daemon-types.js'
import { runRegistry, type RunHandle } from '../run-registry.js'
import {
  buildShutdownTrackerData,
} from './shutdown.js'
import {
  type WorkerCommandContext,
} from './worker-commands.js'
import { createDaemonItemAuthTimingResolver } from './auth-timing.js'
import { terminalizeWithReconciliation, type TerminalizationResult } from './terminalization.js'

import type { ControlTaskStore } from '../task-store/index.js'
import type { BatchLifecycleCtx } from '../kernel/batch-lifecycle.js'
import type { RunOneItemResult } from '../kernel/run-one-item.js'

interface ClaimContext<TData, TSteps extends readonly string[]> extends WorkerCommandContext<TData, TSteps> {
  taskStore: ControlTaskStore
  setPhase: (phase: DaemonPhase) => void
  emitWorkerHeartbeat: () => void
  registerBrowserProcesses: () => void
  session: Session
  batch: BatchLifecycleCtx
  itemAuthTimingResolver: ReturnType<typeof createDaemonItemAuthTimingResolver>
}

function registerClaim<TData, TSteps extends readonly string[]>(ctx: ClaimContext<TData, TSteps>, item: QueueItem) {
  const { wf, state, taskStore, instanceId, session, setPhase, registerBrowserProcesses, emitWorkerHeartbeat } = ctx
  setPhase('processing')
  if (!item.runId) {
    throw new Error(`Queue invariant violated: task ${item.id} missing runId at claim time`)
  }
  const runId = item.runId
  if (item.taskId && item.attemptId) {
    taskStore.markTaskRunning({
      taskId: item.taskId,
      attemptId: item.attemptId,
      workerId: instanceId,
    })
  }
  const preHandle: RunHandle = {
    runId,
    itemId: item.id,
    workflow: wf.config.name,
    controller: new AbortController(),
    session,
    startedAt: Date.now(),
    source: 'daemon',
    ...(item.taskId ? { taskId: item.taskId } : {}),
    ...(item.attemptId ? { attemptId: item.attemptId } : {}),
    ...(item.claimGeneration !== undefined ? { claimGeneration: item.claimGeneration } : {}),
  }
  runRegistry.register(preHandle)
  state.activeRun = preHandle
  registerBrowserProcesses()
  emitWorkerHeartbeat()
  state.lastActivity = Date.now()
  return preHandle
}

export async function processClaim<TData, TSteps extends readonly string[]>(ctx: ClaimContext<TData, TSteps>, item: QueueItem) {
  const { wf, session, trackerDir, state, instanceId, setPhase, emitWorkerHeartbeat, itemAuthTimingResolver } = ctx
  const { instance, markTerminated } = ctx.batch
  const preHandle = registerClaim(ctx, item)
  const { runId } = preHandle
  const lastIdleKeepaliveAt = Date.now()
  const itemAuthTimings = itemAuthTimingResolver.resolveForNextItem()
  const itemTraceId = findFrozenTraceId({
    workflow: wf.config.name,
    runId,
    ...(trackerDir ? { trackerDir } : {}),
  })
  emitItemStart(instance, item.id, trackerDir, runId, itemTraceId)
  let itemTransitionConfirmed: boolean
  try {
    const r = await runOneItem({
      wf,
      session,
      item: item.input,
      itemId: item.id,
      runId,
      trackerDir,
      callerPreEmits: false,
      preAssignedInstance: instance,
      authTimings: itemAuthTimings,
      ...(item.parentRunId ? { parentRunId: item.parentRunId } : {}),
      ...(item.taskId ? { taskId: item.taskId } : {}),
      ...(item.attemptId ? { attemptId: item.attemptId } : {}),
      runHandleSource: 'daemon',
      runHandle: preHandle,
      runHandleOwner: 'caller',
    })
    emitItemComplete(instance, item.id, trackerDir, runId)
    for (const sys of wf.config.systems) {
      if (isIdleRefreshSystem(sys.id)) emitIdleSignal(instance, trackerDir, sys.id, 'touch')
    }
    markTerminated(runId)
    await settleClaim(ctx, item, runId, r)
    if (!state.shuttingDown) await resetSession(ctx)
  } finally {
    itemTransitionConfirmed = releaseClaim(ctx, item, runId)
  }
  if (!itemTransitionConfirmed) {
    throw new Error(
      `[Daemon ${instanceId}] refusing to return idle after unconfirmed transition for ${item.id}`,
    )
  }
  setPhase('idle')
  emitWorkerHeartbeat()
  return lastIdleKeepaliveAt
}

async function resetSession<TData, TSteps extends readonly string[]>(ctx: ClaimContext<TData, TSteps>) {
  const { wf, session, instanceId } = ctx
  for (const sys of wf.config.systems) {
    try {
      await session.reset(sys.id)
    } catch (resetErr) {
      log.warn(
        `[Daemon ${instanceId}] between-items reset(${sys.id}) failed: ${
          resetErr instanceof Error ? resetErr.message : String(resetErr)
        }`,
      )
    }
  }
}

function releaseClaim<TData, TSteps extends readonly string[]>(ctx: ClaimContext<TData, TSteps>, item: QueueItem, runId: string) {
  const { state, instanceId, taskStore } = ctx
  const taskAfterCleanup = item.taskId ? taskStore.getTask(item.taskId) : null
  const transitionConfirmed = !item.taskId || (
    taskAfterCleanup !== null && (
      taskAfterCleanup.state === 'done' ||
      taskAfterCleanup.state === 'failed' ||
      taskAfterCleanup.state === 'cancelled' ||
      taskAfterCleanup.state === 'blocked' ||
      taskAfterCleanup.state === 'queued' ||
      (taskAfterCleanup.claimedByWorkerId !== undefined && taskAfterCleanup.claimedByWorkerId !== instanceId)
    )
  )
  if (!transitionConfirmed) {
    log.error(
      `[Daemon ${instanceId}] retaining RunHandle ${runId}: task transition is not confirmed ` +
      `(state=${taskAfterCleanup?.state ?? 'missing'})`,
    )
    return false
  } else {
    runRegistry.unregister(runId)
    runRegistry.releaseTerminalWrite(runId)
    state.activeRun = null
  }
  return transitionConfirmed
}

async function settleClaim<TData, TSteps extends readonly string[]>(ctx: ClaimContext<TData, TSteps>, item: QueueItem, runId: string, r: RunOneItemResult) {
  const { state, taskStore, wf, trackerDir } = ctx
  const taskStateAfterRun = item.taskId ? taskStore.getTask(item.taskId)?.state : null
  const cancelRequestedForThisItem =
    state.activeRun?.controller.signal.aborted === true ||
    taskStateAfterRun === 'cancelled' ||
    taskStateAfterRun === 'cancel_requested' ||
    taskStateAfterRun === 'cancelling'
  const isCancelOutcome = cancelRequestedForThisItem || (!r.ok && r.kind === 'cancelled')
  if (isCancelOutcome) return settleCancellation(ctx, item, runId, r)
  const desired = r.ok ? 'done' : 'failed'
  const terminal = await terminalizeNormalOutcome(ctx, item, runId, desired, r.ok ? undefined : r.error)
  if (terminal.kind === 'blocked-uncertain') {
    emitTrackerRow({
      workflow: wf.config.name,
      timestamp: new Date().toISOString(),
      id: item.id,
      runId,
      status: 'failed',
      step: 'terminalization-uncertain',
      data: buildShutdownTrackerData(wf, item.input, item.parentRunId, { runId, trackerDir }) as StampedData,
      ...(item.parentRunId ? { parentRunId: item.parentRunId } : {}),
      error: terminal.error,
    }, trackerDir)
  }
  if (
    item.taskId &&
    (terminal.kind === 'applied' || terminal.kind === 'reconciled') &&
    taskStore.getTask(item.taskId)?.state === desired
  ) {
    const released = taskStore.markDependencyFromChildTerminal({
      childTaskId: item.taskId,
      childState: desired,
    })
    void wakeDaemonsForReleasedParents(released, trackerDir)
  }
}

async function terminalizeNormalOutcome<TData, TSteps extends readonly string[]>(
  ctx: ClaimContext<TData, TSteps>, item: QueueItem, runId: string, desiredState: 'done' | 'failed', error?: string,
): Promise<TerminalizationResult> {
  const { taskStore, instanceId, wf, trackerDir } = ctx
  if (!item.taskId || !item.attemptId || item.claimGeneration === undefined) {
    return { kind: 'not-found' }
  }
  while (true) {
    const outcome = await terminalizeWithReconciliation({
      desiredState,
      transition: () => desiredState === 'done'
        ? markItemDone(
            wf.config.name, item.id, runId, trackerDir,
            item.claimGeneration, instanceId,
          )
        : markItemFailed(
            wf.config.name, item.id, error ?? '', runId, trackerDir,
            item.claimGeneration, instanceId,
          ),
      readTask: () => taskStore.getTask(item.taskId!),
      blockUncertain: (reason) => taskStore.markTaskBlockedUncertain({
        taskId: item.taskId!,
        attemptId: item.attemptId!,
        workerId: instanceId,
        claimGeneration: item.claimGeneration!,
        error: reason,
      }),
    })
    if (outcome.kind === 'not-found') {
      throw new Error(
        `[Daemon ${instanceId}] terminalization target ${item.taskId} disappeared; ` +
        `refusing to claim another item`,
      )
    }
    if (outcome.kind === 'lease-lost') {
      const current = taskStore.getTask(item.taskId)
      const positivelyHandedOff = current !== null && (
        current.state === 'queued' || current.state === 'done' ||
        current.state === 'failed' || current.state === 'cancelled' ||
        current.state === 'blocked' ||
        (current.claimedByWorkerId !== undefined && current.claimedByWorkerId !== instanceId)
      )
      if (positivelyHandedOff) return outcome
    } else if (outcome.kind !== 'unconfirmed') {
      return outcome
    }
    log.error(
      `[Daemon ${instanceId}] terminalization remains unconfirmed for ${item.id}; ` +
      `retaining the run and retrying before another item can be claimed: ${
        outcome.kind === 'unconfirmed'
          ? outcome.error
          : 'lease-lost outcome had no visible handoff or terminal state'
      }`,
    )
    await new Promise<void>((resolve) => setTimeout(resolve, 250))
  }
}

async function settleCancellation<TData, TSteps extends readonly string[]>(ctx: ClaimContext<TData, TSteps>, item: QueueItem, runId: string, r: RunOneItemResult) {
  const { state, taskStore, instanceId, wf, trackerDir } = ctx
  const peers =
    state.reassignInFlight || state.forceShutdown
      ? (await findAliveDaemons(wf.config.name, trackerDir)).filter(
          (d) => d.instanceId !== instanceId && (d.browserMode ?? 'headed') === workerBrowserMode(),
        )
      : []
  const responsivePeers =
    state.reassignInFlight && peers.length > 0 && Boolean(item.taskId)
      ? await filterPeersAvailableForHandoff(peers)
      : []
  const shutdownItem = {
    itemId: item.id,
    runId,
    ...(item.taskId ? { taskId: item.taskId } : {}),
    ...(item.attemptId ? { attemptId: item.attemptId } : {}),
    workerId: instanceId,
    ...(item.claimGeneration !== undefined ? { claimGeneration: item.claimGeneration } : {}),
    input: item.input,
    ...(item.parentRunId ? { parentRunId: item.parentRunId } : {}),
  }
  const action = resolveTeardownTransition({
    reassignInFlight: state.reassignInFlight,
    forceShutdown: state.forceShutdown,
    hasTaskId: Boolean(item.taskId),
    responsivePeerCount: responsivePeers.length,
    pidAlivePeerCount: peers.length,
  })
  if (action.kind === 'reassign' && item.taskId) {
    await reassignInFlightItem({
      wf,
      item: { ...shutdownItem, taskId: item.taskId },
      responsivePeers,
      taskStore,
      trackerDir,
      logTag: `Daemon ${instanceId}`,
    })
  } else if (action.kind === 'fail') {
    if (action.reason === 'no-responsive-peer') {
      log.warn(
        `[Daemon ${instanceId}] per-instance stop — ${peers.length} peer(s) appeared alive but none responded to /whoami; failing in-flight item ${item.id} instead of parking it`,
      )
    }
    await failInFlightItem({
      wf,
      item: shutdownItem,
      failReason: action.reason === 'no-responsive-peer' ? SHUTDOWN_NO_RESPONSIVE_PEER_FAIL_REASON : SHUTDOWN_NO_DAEMON_FAIL_REASON,
      taskStore,
      trackerDir,
      claimTerminalWrite: () => runRegistry.claimTerminalWrite(runId),
      commitTerminalWrite: () => runRegistry.commitTerminalWrite(runId),
      rollbackTerminalWrite: () => runRegistry.rollbackTerminalWrite(runId),
    })
  } else {
    await cancelClaim(ctx, item, runId, r)
  }
}

async function cancelClaim<TData, TSteps extends readonly string[]>(ctx: ClaimContext<TData, TSteps>, item: QueueItem, runId: string, r: RunOneItemResult) {
  const { taskStore, instanceId, wf, trackerDir, batch: { instance } } = ctx
  const cancelError =
    !r.ok && r.kind === 'cancelled'
      ? r.error
      : 'cancelled by user from dashboard'
  const cancelOutcome = await markItemCancelled(
    wf.config.name, item.id, cancelError, runId, trackerDir,
    item.claimGeneration, instanceId,
  )
  if (item.taskId && cancelOutcome.kind === 'applied') {
    const released = taskStore.markDependencyFromChildTerminal({
      childTaskId: item.taskId,
      childState: 'cancelled',
    })
    void wakeDaemonsForReleasedParents(released, trackerDir)
  }
  if (cancelOutcome.kind === 'applied' && runRegistry.claimTerminalWrite(runId)) {
    try {
      emitTrackerRow(
        {
        workflow: wf.config.name,
        timestamp: new Date().toISOString(),
        id: item.id,
        runId,
        status: 'failed',
        step: 'cancelled',
        data: buildShutdownTrackerData(wf, item.input, item.parentRunId, {
          runId,
          trackerDir,
        }) as StampedData,
        ...(item.parentRunId ? { parentRunId: item.parentRunId } : {}),
        error: cancelError,
      },
        trackerDir,
      )
      runRegistry.commitTerminalWrite(runId)
    } catch (emitErr) {
      runRegistry.rollbackTerminalWrite(runId)
      throw emitErr
    }
  }
  emitItemCancelled(instance, item.id, cancelError, trackerDir, runId)
}
