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
import type { Daemon } from './types.js'
import type { DaemonPhase, DaemonState } from './daemon-types.js'
import {
  buildShutdownTrackerData,
  reassignInFlightItem,
  failInFlightItem,
  SHUTDOWN_NO_DAEMON_FAIL_REASON,
  SHUTDOWN_NO_RESPONSIVE_PEER_FAIL_REASON,
  type ShutdownTrackerDataOpts,
} from './in-flight-shutdown.js'
import { resolveTeardownTransition } from './teardown-transition.js'
import { terminalizeWithReconciliation } from './terminalization.js'

// Re-export the row-data builder (moved to `in-flight-shutdown.ts` to break the
// shutdown ↔ in-flight-helpers module cycle) so existing importers — `daemon.ts`
// and `tests/unit/core/daemon/shutdown.test.ts` — keep importing it from here.
export { buildShutdownTrackerData }
export type { ShutdownTrackerDataOpts }

/**
 * Whether the last daemon's shutdown sweep should mass-fail never-claimed
 * queued items. Pure — extracted so the auth-never-completed leave-queue
 * contract is unit-testable without driving a full daemon teardown.
 *
 * Leave the queue intact when auth never completed: a Duo hang / mid-login
 * stop / browser-closed-during-auth would otherwise Fail every pending member
 * before a newly spawned peer can finish auth and claim (the "Add a worker"
 * cascade that wiped an I-9 Check fan-out).
 */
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
    // Force-stop must also abort the IN-FLIGHT run's per-run AbortController,
    // not just the launch controller + chromium below. A handler parked in a
    // NON-Playwright, signal-only await — e.g. oath-upload's `wait-approval`
    // (`subscribeToApproval`), which blocks with NO live browser because
    // ServiceNow auth is deferred until after the wait — is unreachable by the
    // chromium kill: killing chrome only unwinds handlers blocked inside a
    // Playwright call. Without this cancel, force-stopping such a daemon
    // DEADLOCKS — the claim loop stays blocked on `await runOneItem`, so it
    // never re-observes `shuttingDown` and never reaches the outer-finally
    // shutdown sweep (`runDaemonShutdownCleanup`) that would otherwise cancel
    // the run. Mirrors the browser-disconnect path, which already routes the
    // active run through `runRegistry.cancel`. `hardKillAfterMs: 0` skips the
    // registry watchdog since we tear chromium down right here.
    const activeRunId = state.activeRun?.runId
    if (activeRunId) {
      void runRegistry
        .cancel(activeRunId, {
          reason: `daemon_shutdown (${reason})`,
          // VQ-003: daemon-originated cancel — the kernel must NOT also emit
          // its terminal cancelled row; `failInFlightItem`/`reassignInFlightItem`
          // owns the sole terminal.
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
  // SIGHUP: closing the parent terminal sends SIGHUP to its foreground
  // process group. Detached daemons usually ignore it, but spawning
  // configurations that don't fully detach (or that share a session id)
  // will see it. Treat it identically to SIGTERM so the daemon runs its
  // teardown instead of being orphaned with stale lockfile + worker rows.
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

export async function runDaemonShutdownCleanup<TData, TSteps extends readonly string[]>(
  opts: DaemonShutdownCleanupOpts<TData, TSteps>,
): Promise<void> {
  const {
    wf,
    instanceId,
    trackerDir,
    state,
    taskStore,
    lockPath,
    lockHealInterval,
    workerTickInterval,
    onSigint,
    onSigterm,
    onSighup,
    httpHandle,
    setPhase,
  } = opts

  // Orphan-queue cleanup runs here (outer finally) instead of inside the
  // body so it executes on EVERY exit path, including when `Session.launch`
  // throws before the claim loop even starts (user closes browser during
  // Duo, ProcessSingleton collision, etc.). Previously this only ran when
  // the body's inner try/finally was reached, so launch-phase failures left
  // pre-emitted `pending` tracker rows hanging forever.
  //
  // Order matters: cleanup BEFORE lockfile unlink so `findAliveDaemons`
  // still includes self in the alive set — `otherAlive.length === 0`
  // correctly identifies "this is the last alive daemon, no one else will
  // process these items".
  // Walk every still-registered run and abort its controller — covers
  // any in-process delegated children that haven't unwound yet plus the
  // active claim-loop run. `hardKillAfterMs: 0` skips the watchdog
  // because `abortLaunchAndKillSession` (or the signal handler that
  // preceded us) is already tearing chromium down — the watchdog would
  // just race the natural shutdown path.
  for (const handle of runRegistry.list()) {
    void runRegistry
      // VQ-003: daemon-originated — kernel suppresses its terminal cancelled
      // row; this sweep (and the claim loop) own the sole terminal.
      .cancel(handle.runId, { reason: 'daemon_shutdown', origin: 'shutdown', hardKillAfterMs: 0 })
      .catch(() => {
        /* best-effort — shutdown writes the cancelled row below */
      })
  }
  try {
    // Snapshot the active run into a local — TypeScript's flow analysis
    // can't see assignments inside the async body callback (different
    // closure), so without the local + cast it narrows `activeRun` to
    // `null` here even though the body may have set it.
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

    // Peers that will OUTLIVE this daemon — computed once, before BOTH the
    // in-flight and queued handling decide reassign-vs-fail, and before the
    // lockfile unlink so self is still in the alive set (filtered out here).
    // `otherAlive.length === 0` means "this is the last daemon; nobody else
    // will process these items".
    const otherAlive = (await findAliveDaemons(wf.config.name, trackerDir)).filter(
      (d: Daemon) => d.instanceId !== instanceId && (d.browserMode ?? 'headed') === workerBrowserMode(),
    )

    if (inFlightSnapshot) {
      const existingTask = inFlightSnapshot.taskId ? taskStore.getTask(inFlightSnapshot.taskId) : null
      const trackerRoot = trackerDir ?? DEFAULT_DIR
      let skipShutdownEmit = existingTask?.state === 'done' || existingTask?.state === 'blocked'
      if (
        !skipShutdownEmit &&
        (existingTask?.state === 'cancelled' || existingTask?.state === 'failed')
      ) {
        // Prefer SQLite projection over a full-day JSONL scan: shutdown
        // runs inside the SIGINT grace window, and today's JSONL can be
        // tens of MB on a busy daemon. The indexed `run_events` query
        // returns the latest terminal status in O(log N).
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
          } catch {
            /* fall through to JSONL */
          }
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
      // Successful SQLite completion (`done`): never emit shutdown cancel.
      // SQLite `cancelled` / `failed` with a terminal JSONL row for this run:
      // suppress duplicate tracker/session churn (avoid layering shutdown
      // `cancelled` on top of an authoritative failure row).
      // Otherwise emit shutdown cleanup — including repair when SQLite is
      // terminal but JSONL still shows pending/running (crash window).
      // Reassign is only SAFE if a peer will ACTUALLY finish the item.
      // `otherAlive` (from findAliveDaemons) deliberately trusts an
      // unreachable-but-PID-alive lockfile — a wedged/zombie daemon whose
      // event loop never wakes to claim work. Requeuing to such a peer parks
      // the item `queued` forever. Probe each peer's `/whoami` and only
      // reassign to one that POSITIVELY responds; if none do, fall through to
      // the fail-loud branch (the operator asked to SEE work fail, not have it
      // silently stranded waiting for a dead-worker recovery sweep that may
      // never come). Only probe when reassign was actually requested.
      const responsivePeers =
        state.reassignInFlight && otherAlive.length > 0 && inFlightSnapshot.taskId
          ? await filterPeersAvailableForHandoff(otherAlive)
          : []
      // Normalized identity for the shared reassign/fail helpers.
      const shutdownItem = {
        itemId: inFlightSnapshot.itemId,
        runId: inFlightSnapshot.runId,
          ...(inFlightSnapshot.taskId ? { taskId: inFlightSnapshot.taskId } : {}),
          ...(inFlightSnapshot.attemptId ? { attemptId: inFlightSnapshot.attemptId } : {}),
          workerId: instanceId,
          ...(inFlightSnapshot.claimGeneration !== undefined ? { claimGeneration: inFlightSnapshot.claimGeneration } : {}),
        input: existingTask?.input,
        ...(existingTask?.parentRunId ? { parentRunId: existingTask.parentRunId } : {}),
      }
      // ONE decision authority shared with the claim loop — see
      // `teardown-transition.ts`. The bodies below stay per-site (this sweep
      // passes bestEffort + settleDependency:false, and its cancel branch is the
      // browser-disconnect/crash case, not a deliberate /cancel-current).
      // Computed unconditionally (pure, side-effect-free); unused when
      // skipShutdownEmit short-circuits.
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
        // Per-instance stop with a RESPONSIVE peer — hand the item back to the
        // queue so a live daemon finishes it (same runId/attempt). Safety-net
        // mirror of the claim-loop reassign path for the rare case where the
        // item is still in-flight at cleanup time. Best-effort: if the
        // re-queue throws, the item stays claimed and a peer's dead-worker
        // recovery sweep re-queues it.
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
          // Reassign was requested and a peer LOOKS alive (PID + lockfile), but
          // none answered `/whoami` — the peers are wedged/zombie. Fail the item
          // loudly rather than requeue it to a daemon that will never claim it.
          log.warn(
            `[Daemon ${wf.config.name}/${instanceId}] per-instance stop — ${otherAlive.length} peer(s) appeared alive but none responded to /whoami; failing in-flight item ${inFlightSnapshot.itemId} instead of parking it`,
          )
        }
        // no-daemon: force-stop with no spare to absorb the item (stop-all,
        // SIGINT, or the last daemon stopped per-instance). Either way emit a
        // real failed row (NO step:"cancelled" sentinel → red Failed badge,
        // retriable). A deliberate per-item cancel never reaches this sweep (the
        // daemon stays alive), so a non-reassign force-shutdown is a genuine
        // failure here.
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
        // Non-force shutdown while processing (browser disconnect / crash).
        // Semantically a cancellation, not a deliberate fail — keep the orange
        // Cancelled badge (status:failed + step:cancelled).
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
        try {
          const parentRunId = existingTask?.parentRunId
          const claimedTerminalWrite = shouldEmitCancel && runRegistry.claimTerminalWrite(inFlightSnapshot.runId)
          if (claimedTerminalWrite) emitTrackerRow(
            {
              workflow: wf.config.name,
              timestamp: nowIso,
              id: inFlightSnapshot.itemId,
              runId: inFlightSnapshot.runId,
              status: 'failed',
              step: 'cancelled',
              data: buildShutdownTrackerData(wf, existingTask?.input, parentRunId, {
                runId: inFlightSnapshot.runId,
                trackerDir,
              }) as StampedData,
              ...(parentRunId ? { parentRunId } : {}),
              error: cancelReason,
            },
            trackerDir,
          )
          if (claimedTerminalWrite) {
            runRegistry.commitTerminalWrite(inFlightSnapshot.runId)
          }
        } catch (emitErr) {
          runRegistry.rollbackTerminalWrite(inFlightSnapshot.runId)
          log.warn(
            `[Daemon ${wf.config.name}/${instanceId}] shutdown cancelled-row emit failed: ${
              emitErr instanceof Error ? emitErr.message : String(emitErr)
            }`,
          )
        }
        if (cancelTerminal.kind === 'blocked-uncertain') {
          try {
            const parentRunId = existingTask?.parentRunId
            emitTrackerRow({
              workflow: wf.config.name,
              timestamp: nowIso,
              id: inFlightSnapshot.itemId,
              runId: inFlightSnapshot.runId,
              status: 'failed',
              step: 'terminalization-uncertain',
              data: buildShutdownTrackerData(wf, existingTask?.input, parentRunId, {
                runId: inFlightSnapshot.runId,
                trackerDir,
              }) as StampedData,
              ...(parentRunId ? { parentRunId } : {}),
              error: cancelTerminal.error,
            }, trackerDir)
          } catch (emitErr) {
            log.warn(`[Daemon ${wf.config.name}/${instanceId}] uncertainty-row emit failed: ${String(emitErr)}`)
          }
        } else if (cancelTerminal.kind === 'unconfirmed') {
          log.error(
            `[Daemon ${wf.config.name}/${instanceId}] shutdown terminalization remains unconfirmed; ` +
            `task stays non-queued for recovery: ${cancelTerminal.error}`,
          )
        }
        try {
          // Best-effort emit; if the daemon never reached the
          // withBatchLifecycle body (e.g. session.launch threw), the
          // closure variable was never assigned and we skip the event —
          // the tracker row above is the authoritative user-visible signal.
          if (shouldEmitCancel && state.workflowInstanceForCleanup) {
            emitItemCancelled(
              state.workflowInstanceForCleanup,
              inFlightSnapshot.itemId,
              cancelReason,
              trackerDir,
              inFlightSnapshot.runId,
            )
          }
        } catch {
          /* best-effort */
        }
        state.activeRun = null
      }
    }

    // Queued (never-claimed) items when no peer will ACTUALLY pick them up and
    // we're not draining gracefully. The gate is NOT "no peer is PID-alive"
    // (`otherAlive.length === 0`) — that orphans the queue on a simultaneous
    // workflow-scoped stop-all (E2E-105): every dying daemon sees its peers'
    // lockfiles still on disk, leaves the queued task "for a peer," and the
    // peer is ALSO dying, so nobody terminalizes it (0 daemons alive, task
    // stuck `queued`, no terminal row). Instead, probe which peers are
    // AVAILABLE FOR HAND-OFF — responsive AND not themselves shutting down
    // (`filterPeersAvailableForHandoff`, which reads `/whoami.shuttingDown`).
    // A peer that received `/stop` reports `shuttingDown: true` (set
    // synchronously in its `/stop` handler before it responded, so the signal
    // is on-disk-observable by sweep time), so it does NOT count. If NO peer is
    // available to absorb them, this daemon is effectively the last responsive
    // owner and terminalizes the queue (red) rather than leaving it for a dying
    // peer. A genuinely-surviving (not-stopped) peer still answers
    // `shuttingDown: false` and absorbs the items, so a per-instance stop /
    // partial teardown keeps "≥1 live daemon → leave queued" intact. (Multiple
    // dying daemons may each reach this sweep and elect themselves the owner;
    // the `stillQueued` re-read below plus the run-registry terminal-write
    // guard keep it to one terminal row per item.)
    const handoffPeers =
      otherAlive.length > 0 ? await filterPeersAvailableForHandoff(otherAlive) : []
    if (handoffPeers.length === 0 && !state.drainOnlyShutdown) {
      const queueState = await readQueueState(wf.config.name, trackerDir)
      const ownQueue = queueState.queued.filter(item => taskBrowserMode(item.input) === workerBrowserMode())
      if (ownQueue.length > 0) {
        // Auth never completed (Duo hang / browser closed mid-login / stop while
        // authenticating): leave the queue intact. Mass-failing here is what made
        // "Add a worker" look broken — the first daemon dies mid-Duo and every
        // pending member goes Failed before a peer can finish auth and claim.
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
          // Re-read the queue state right before iterating so a concurrent
          // /api/cancel-queued (which writes its own terminal tracker row)
          // wins the race: items that the user just cancelled are no longer in
          // `freshState.queued`, so we skip them and their cancel reason is
          // preserved on the dashboard.
          const freshState = await readQueueState(wf.config.name, trackerDir).catch(
            () => queueState,
          )
          const stillQueued = new Set(freshState.queued.map((q) => q.id))
          for (const item of ownQueue) {
            if (!stillQueued.has(item.id)) {
              // Concurrent cancel-queued already terminated this item.
              // Don't overwrite — the cancel handler's tracker row stays
              // as the latest authoritative status.
              continue
            }
            const runId = item.runId ?? randomUUID()
            // Cross-process single-terminal (E2E-105): on a simultaneous stop-all
            // several dying daemons each reach this sweep and each elect
            // themselves the queue owner (the run-registry terminal-write token is
            // per-process, so it can't dedupe across daemon processes). The
            // guarded SQLite mark (terminal_at IS NULL) is the only cross-process
            // authority — only the daemon that WINS the transition settles
            // dependencies and emits the row; the losers skip, so the item gets
            // exactly ONE terminal row. A genuine mark ERROR (not a lost race) is
            // NOT a win — the terminal write may never have landed, so it's
            // treated like a lost race (skip) instead of settling a dependency /
            // emitting a row for a task that may still be sitting active.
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
            if (!won) continue
            if (item.taskId) {
              try {
                const released = taskStore.markDependencyFromChildTerminal({
                  childTaskId: item.taskId,
                  childState: 'failed',
                })
                void wakeDaemonsForReleasedParents(released, trackerDir)
              } catch (e) {
                // Best-effort (last-daemon shutdown sweep, mirrors the `won`
                // handling above): a dependent parent may stay stuck in
                // waiting_dependencies until manually recovered, so this must
                // never be fully silent even though we don't abort the loop
                // (a throw here would strand the REMAINING queued items too).
                log.warn(
                  `[Daemon ${wf.config.name}/${instanceId}] dependency settle failed for queued item '${item.id}' (taskId ${item.taskId}) — a dependent parent may stay stuck waiting: ${
                    e instanceof Error ? e.message : String(e)
                  }`,
                )
              }
            }
            try {
              // Reuse the same data-shape helper that `onPreEmitPending`
              // uses so prefilledData (edit-and-resume) gets hoisted onto
              // top-level keys. Without this, the failed row's `data`
              // would override the pending row's hoisted fields with
              // `docId` + an opaque `prefilledData` JSON blob, hiding the
              // user's edits in the dashboard detail grid.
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
                  // No step:"cancelled" sentinel → red Failed badge.
                  data,
                  ...(item.parentRunId ? { parentRunId: item.parentRunId } : {}),
                  error: failReason,
                },
                trackerDir,
              )
            } catch (e) {
              // Best-effort: SQLite is already durably marked failed (the `won`
              // check above); this only affects the tracker-row VISUAL signal.
              log.warn(
                `[Daemon ${wf.config.name}/${instanceId}] failed-row emit threw for queued item '${item.id}': ${
                  e instanceof Error ? e.message : String(e)
                }`,
              )
            }
          }
        }
      }
    }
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
  } catch {
    /* best-effort */
  }
  await httpHandle.stop()
  setPhase('exited')
  try {
    state.workerStore?.markWorkerStatus({
      workerId: instanceId,
      status: state.forceShutdown || state.exitError ? 'dead' : 'stopped',
      phase: 'exited',
    })
  } catch {
    /* best-effort */
  }
  log.step(`[Daemon ${wf.config.name}/${instanceId}] exited cleanly`)
}
