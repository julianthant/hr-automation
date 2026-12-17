import { appendFileSync, existsSync, mkdirSync } from "fs";
import { execSync } from "child_process";
import { randomUUID } from "node:crypto";

import { log } from "@hr-automation/tracker/log";
import { setLogRunId } from "@hr-automation/tracker/log-context";
import { classifyError } from "../utils/errors.js";
import { applySigintTerminalToProjection } from "@hr-automation/tracker/state/runtime";
import {
  generateInstanceName,
  emitWorkflowStart,
  emitWorkflowEnd,
  emitSessionCreate,
  emitBrowserLaunch,
  emitBrowserClose,
  emitAuthStart,
  emitAuthComplete,
  emitAuthFailed,
  emitItemStart,
  emitItemComplete,
  emitStepChange,
} from "@hr-automation/tracker/session-events";
import { findLatestEntryForPredicate } from "@hr-automation/tracker/find-latest-entry";
import { rowFilePath } from "@hr-automation/tracker/paths";
import {
  DEFAULT_DIR,
  emitTrackerRow,
  getLogsJsonlPathForDate,
  serializeValue,
  toTypedValue,
  trackerDateForTimestamp,
  type LogEntry,
  type StampedData,
  type TrackerEntry,
  type TypedValue,
} from "@hr-automation/tracker/jsonl-io";
import type { RowArchetype } from "@hr-automation/domain/row-archetype";
import { buildTraceId } from "@hr-automation/domain/queue-trace-id";

/** Session context passed to workflow callbacks for registering sessions/browsers. */
export interface SessionContext {
  /** Auto-generated instance name, e.g. "Separation 1" */
  instance: string;
  registerSession(sessionId: string): void;
  registerBrowser(sessionId: string, browserId: string, system: string): void;
  closeBrowser(browserId: string, system: string): void;
  setAuthState(browserId: string, system: string, state: "start" | "complete" | "failed"): void;
  setCurrentItem(itemId: string): void;
  completeItem(itemId: string): void;
}

/**
 * Wrap a workflow function with automatic lifecycle tracking.
 *
 * Emits: pending (on start) → running/step (via setStep) → done (on success) | failed (on throw).
 * Call `updateData()` to enrich the entry with data discovered during execution (e.g. employee name).
 *
 * `updateData` accepts `Record<string, unknown>`; each value is stringified at the write
 * boundary via `serializeValue` (Date → ISO, object → JSON). The on-disk `TrackerEntry.data`
 * remains `Record<string, string>`.
 */
/**
 * All non-required arguments to `withTrackedWorkflow`. Includes both the
 * pre-existing richness hooks (declaredDetailFields, nameFn, idFn — the kernel
 * passes these via `buildTrackerOpts`) AND the previously-positional batch /
 * test-isolation knobs (initialData, preAssignedRunId, dir).
 *
 * Legacy callers omit any field they don't need — the runtime warning never
 * fires when `declaredDetailFields` is absent, and `getName`/`getId` aren't
 * computed when `nameFn`/`idFn` are absent, preserving pre-subsystem-D
 * behavior exactly.
 */
export interface WithTrackedWorkflowOpts {
  /**
   * Declared detailFields from `defineWorkflow`. If provided, the wrapper
   * logs `log.warn` for any key never populated via `updateData` before the
   * `done` emit. Fields with `conditional: true` are exempt — they are
   * legitimately unpopulated on some code paths. Non-fatal — only a warning.
   */
  declaredDetailFields?: ReadonlyArray<{ key: string; conditional?: boolean }>;
  /**
   * Server-side name computation. Result is stored as `data.__name`.
   */
  nameFn?: (data: Record<string, string>) => string;
  /**
   * Server-side id computation. Result is stored as `data.__id`.
   */
  idFn?: (data: Record<string, string>) => string;
  /** Seed data — merged into the entry before the first emit. Default `{}`. */
  initialData?: Record<string, string>;
  /** Pre-assigned runId (batch mode) — skips run computation and initial pending emit. */
  preAssignedRunId?: string;
  /**
   * Pool-/batch-assigned workflow instance name. When provided, the wrapper
   * REUSES this name instead of calling `generateInstanceName` and SKIPS the
   * `emitWorkflowStart` / `emitWorkflowEnd` calls on every code path
   * (success, error, SIGINT/SIGTERM). The batch runner that owns the
   * lifecycle (e.g. `withBatchLifecycle`) is responsible for both emits,
   * ensuring the dashboard sees ONE session-panel row per batch regardless
   * of item count. `data.instance` on tracker rows still gets stamped so the
   * dashboard's `EntryItem` still renders an instance chip per row.
   */
  preAssignedInstance?: string;
  /**
   * Original validated input the run was invoked with. Stamped onto the
   * initial `pending` tracker row only. Used by the dashboard's retry / edit-
   * and-resume features to reconstruct the input verbatim. Optional — when
   * absent, the pending row is written without the `input` field.
   */
  input?: Record<string, unknown>;
  /** Override tracker directory — defaults to DEFAULT_DIR (`.tracker`). Mainly for test isolation. */
  dir?: string;
  /**
   * When set, every TrackerEntry emitted by this run carries `parentRunId`.
   * Used by delegated child workflows (e.g. sharepoint-download spawned by
   * the OCR orchestrator) so the dashboard can render parent→child pills.
   */
  parentRunId?: string;
  /**
   * Canonical row archetype. Stamped into `data.archetype` on every emit so
   * queue-surface, log-panel, and display-name classifiers can dispatch on a
   * single field instead of the legacy seven-discriminator sprawl.
   */
  archetype?: import("@hr-automation/domain/row-archetype").RowArchetype;
  /**
   * Trace-id code for non-preassigned in-process runs. The run id is minted
   * inside `withTrackedWorkflow`, so callers pass the code and this wrapper
   * freezes `data.__traceId` before the first pending emit.
   */
  traceCode?: string;
  /** Optional root prefix for trace/span composition on non-preassigned runs. */
  rootTracePrefix?: string;
  /**
   * VQ-003 suppress guard. When the run unwinds on a `CancelledError` AND this
   * callback returns `true`, the wrapper SKIPS its terminal cancelled (`failed`
   * / `step:"cancelled"`) row emit — but still re-throws so the caller's
   * `{ ok:false, kind:'cancelled' }` accounting is unchanged. Used for
   * daemon-originated cancels (force-shutdown / reassign): the daemon's
   * `failInFlightItem` / `reassignInFlightItem` owns the SOLE terminal row, so
   * the kernel's cancelled row would be a duplicate. `run-one-item` wires this
   * to `() => runRegistry.cancelOrigin(runId) === 'shutdown'`, keeping the
   * `runRegistry` import in the core layer (tracker never imports core).
   * Absent (default) → emit the cancelled row as before (deliberate
   * `/cancel-current` keeps its single orange row).
   */
  suppressTerminalRowOnCancel?: () => boolean;
  /**
   * Terminal-write guard (E2E-101 / E2E-105). When present, the wrapper calls
   * this to ATOMICALLY claim the single terminal-row write for the run BEFORE
   * emitting its terminal `done`/`failed` row: it emits only when the callback
   * returns `true` (this wrapper is the first to claim) and SKIPS the emit when
   * it returns `false` (a daemon teardown branch already terminalized the run).
   * Enforces "exactly one terminal write per run" structurally across the two
   * racing emitters (the kernel catch here + the daemon's
   * `failInFlightItem`/`reassignInFlightItem`/deliberate-cancel emit) — see the
   * VQ-003 / E2E-101 lesson. `run-one-item` wires it to
   * `() => runRegistry.claimTerminalWrite(runId)`, keeping the `runRegistry`
   * import in core (tracker never imports core). Absent (default, e.g.
   * in-process `runWorkflow`) → emit unconditionally as before.
   */
  claimTerminalWrite?: () => boolean;
  /** Commit a claimed terminal reservation after the row write succeeds. */
  commitTerminalWrite?: () => void;
  /** Release a claimed reservation when the row write throws so it can retry. */
  rollbackTerminalWrite?: () => void;
}

export async function withTrackedWorkflow<T>(
  workflow: string,
  id: string,
  fn: (
    setStep: (step: string) => void,
    updateData: (d: Record<string, unknown>) => void,
    /** Register a sync cleanup function (e.g. kill browsers) that runs on SIGINT before exit. */
    onCleanup: (cb: () => void) => void,
    session: SessionContext,
    /**
     * Emit a proper step-failed signal. Routes to the same underlying emission
     * path as Stepper's emitFailed: writes a `running` entry whose step encodes
     * the failure, then the outer `catch` block writes the terminal `failed`
     * entry. Use this instead of encoding failure info into a mangled step name.
     */
    emitFailed: (step: string, error: string) => void,
    /**
     * The tracker-stamped runId for this invocation — either the caller's
     * `preAssignedRunId` or the auto-generated `{id}#N` value. Callers that
     * build a Stepper / screenshot emitter inside the body should thread this
     * in so their emitted events correlate 1:1 with the JSONL rows. Without
     * this, the body would generate its own runId for Stepper while the
     * tracker stamps a different one on its rows (prior bug fixed 2026-04-23).
     */
    runId: string,
    /**
     * Emit a "this step was bypassed" signal — writes a `skipped` tracker
     * row that the dashboard's StepPipeline can render distinctly from
     * `done`. Use for edit-and-resume style flows where extracted data was
     * pre-populated and the extraction step is intentionally not executed.
     * The bypassed step name still becomes `currentStep` so subsequent
     * step transitions advance the pipeline correctly.
     */
    emitSkipped: (step: string) => void,
  ) => Promise<T>,
  opts: WithTrackedWorkflowOpts = {},
): Promise<T> {
  const initialData = opts.initialData ?? {};
  const preAssignedRunId = opts.preAssignedRunId;
  const dir = opts.dir ?? DEFAULT_DIR;
  // Default archetype to "single" so the StampedData contract is always
  // satisfied. Real kernel call paths pass `opts.archetype` from
  // `deriveRowArchetype(wf.archetype, parentRunId)`; tests that bypass the
  // kernel get a "single" stamp which matches their workflow shape.
  const stampedArchetype: RowArchetype = opts.archetype ?? "single";
  const data: Record<string, string> = { ...initialData, archetype: stampedArchetype };
  const typedData: Record<string, TypedValue> = {};
  const ts = () => new Date().toISOString();
  let lastEmittedTrackerDate: string | undefined;

  let runId: string;
  if (preAssignedRunId) {
    runId = preAssignedRunId;
  } else {
    runId = `${id}#${randomUUID().slice(0, 8)}`;
  }
  if (!data.__traceId && opts.traceCode) {
    const traceRunId = runId.includes("#") ? runId.slice(runId.lastIndexOf("#") + 1) : runId;
    data.__traceId = buildTraceId({
      code: opts.traceCode,
      runId: traceRunId,
      at: new Date(),
      ...(opts.rootTracePrefix ? { rootPrefix: opts.rootTracePrefix } : {}),
    });
  }
  setLogRunId(runId);

  const emit = (status: TrackerEntry["status"], extra?: { step?: string; error?: string }) => {
    // Apply server-side getName/getId before each emit so the dashboard sees
    // the freshest computed display values. Functions receive the current
    // stringified data snapshot and mutate __name / __id back into it.
    if (opts.nameFn) {
      try { data.__name = opts.nameFn(data); } catch { /* non-fatal */ }
    }
    if (opts.idFn) {
      try { data.__id = opts.idFn(data); } catch { /* non-fatal */ }
    }
    const timestamp = ts();
    // Re-stamp archetype on every emit so that even if a handler clears it
    // via updateData (it shouldn't, but defensive), the StampedData
    // invariant for emitTrackerRow holds.
    const stampedData: StampedData = { ...data, archetype: stampedArchetype };
    emitTrackerRow(
      {
        workflow,
        timestamp,
        id,
        runId,
        ...(opts.parentRunId ? { parentRunId: opts.parentRunId } : {}),
        status,
        data: stampedData,
        ...(Object.keys(typedData).length > 0 ? { typedData } : {}),
        // `input` rides ONLY on the initial pending row (see TrackerEntry doc).
        ...(status === "pending" && opts.input ? { input: opts.input } : {}),
        ...extra,
      },
      dir,
    );
    lastEmittedTrackerDate = trackerDateForTimestamp(timestamp);
  };

  if (!preAssignedRunId) emit("pending");

  // Session tracking context. All session-event emits route to the same `dir`
  // as the tracker writes — without this, tests passing `trackerDir: TMP_DIR`
  // for entry/log isolation would still leak workflow_start/step_change/etc.
  // into the real `.tracker/` session files and clutter the operator's
  // session drawer with dead test workflow instances.
  const instanceName = opts.preAssignedInstance ?? generateInstanceName(workflow, dir);
  if (!opts.preAssignedInstance) emitWorkflowStart(instanceName, dir);
  // Store instance name in tracker data so EntryItem can show it
  data.instance = instanceName;

  const session: SessionContext = {
    instance: instanceName,
    registerSession: (sessionId) => emitSessionCreate(instanceName, sessionId, dir),
    registerBrowser: (sessionId, browserId, system) => emitBrowserLaunch(instanceName, sessionId, browserId, system, dir),
    closeBrowser: (browserId, system) => emitBrowserClose(instanceName, browserId, system, dir),
    setAuthState: (browserId, system, state) => {
      if (state === "start") emitAuthStart(instanceName, browserId, system, dir);
      else if (state === "complete") emitAuthComplete(instanceName, browserId, system, dir);
      else emitAuthFailed(instanceName, browserId, system, dir);
    },
    setCurrentItem: (itemId) => emitItemStart(instanceName, itemId, dir),
    completeItem: (itemId) => emitItemComplete(instanceName, itemId, dir),
  };

  // Cleanup callbacks registered by the workflow (e.g. kill browsers)
  const cleanupFns: (() => void)[] = [];

  // Track the last `running` step so terminal `failed` emits (SIGINT, error
  // rethrow) can preserve it. Without this the dashboard's RunSelector
  // shows "interrupted" (or falls back to step 0) for any run killed mid-
  // step, even though we knew exactly which step was in flight.
  let lastStep: string | undefined;

  // Catch Ctrl+C / kill — write synchronously (bypass async mutex) since process.exit follows
  let cleaned = false;
  const onSignal = (signal: string) => {
    if (cleaned) return;
    cleaned = true;
    // Kill all Playwright-launched Chrome processes (Windows-safe)
    if (process.platform === "win32") {
      try {
        execSync('wmic process where "name=\'chrome.exe\' and CommandLine like \'%--enable-automation%\'" call terminate', { stdio: "ignore" });
      } catch { /* best-effort */ }
    }
    for (const cb of cleanupFns) { try { cb(); } catch { /* best-effort */ } }
    // Skip the end-emit when a batch runner owns the lifecycle — it writes
    // its own `workflow_end(failed)` in its SIGINT path so the orphan-start
    // heal in generateInstanceName doesn't need to kick in.
    if (!opts.preAssignedInstance) emitWorkflowEnd(instanceName, "failed", dir);
    const error = `Process terminated (${signal})`;
    const now = ts();
    const date = lastEmittedTrackerDate ?? findLatestTrackerDateForRun(workflow, id, runId, dir) ?? trackerDateForTimestamp(now);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const logEntry: LogEntry = { workflow, itemId: id, runId, level: "error", message: error, ts: now };
    // SIGINT path runs synchronously and bypasses emitTrackerRow, but `data`
    // always carries `archetype` (seeded at the top of withTrackedWorkflow)
    // so the row written here still satisfies the stamping contract.
    const trackEntry: TrackerEntry = {
      workflow,
      timestamp: now,
      id,
      runId,
      ...(opts.parentRunId ? { parentRunId: opts.parentRunId } : {}),
      status: "failed",
      data: { ...data, archetype: stampedArchetype },
      error,
      ...(lastStep ? { step: lastStep } : {}),
    };
    const trackerPath = rowFilePath(workflow, date, dir);
    const logPath = getLogsJsonlPathForDate(workflow, dir, date);
    appendFileSync(logPath, JSON.stringify(logEntry) + "\n");
    appendFileSync(trackerPath, JSON.stringify(trackEntry) + "\n");
    // JSONL is written; now mirror the same terminal state into the SQLite
    // projection so a live dashboard doesn't show the killed run stuck
    // "running" forever. `node:sqlite` is synchronous, so this is safe inside
    // the signal handler. JSONL-first, SQLite-second, SQLite failure swallowed
    // locally — the startup rebuild is the backstop.
    applySigintTerminalToProjection(
      trackEntry,
      logEntry,
      { trackerPath, logPath, trackerDate: date },
      dir,
    );
  };
  const onSigint = (): void => { onSignal("SIGINT"); process.exit(130); };
  const onSigterm = (): void => { onSignal("SIGTERM"); process.exit(143); };
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);

  // Real emitFailed: sets lastStep (preserves step in terminal failed entry)
  // then emits a running row with a `step:failed:<error>` step string that the
  // StepPipeline uses to show the failed dot. The outer catch block then writes
  // the terminal `failed` entry, so the sequence is:
  //   running(step:failed:…) → [rethrow] → failed(step=lastStep)
  const emitFailedFn = (step: string, error: string) => {
    const encoded = `${step}:failed:${error}`
    lastStep = step
    emit("running", { step: encoded })
    emitStepChange(instanceName, encoded, dir, workflow)
  }

  // emitSkipped: announce a bypassed step. Writes a single `skipped` tracker
  // row with the step name. Updates lastStep so a later terminal failure
  // attributes correctly. No corresponding emitStepChange — the dashboard
  // session drawer "current step" tracking treats skipped as a no-op
  // advance for live state (the session-events stream covers running steps).
  const emitSkippedFn = (step: string) => {
    lastStep = step
    emit("skipped", { step })
  }

  try {
    const result = await fn(
      (step) => { lastStep = step; emit("running", { step }); emitStepChange(instanceName, step, dir, workflow); },
      (d) => {
        // Stringify rich values at the write boundary — data stays Record<string, string>
        // on disk, but callers can pass Date/object/etc. without losing fidelity.
        // Also populate the typedData mirror so the dashboard can render
        // dates/numbers/booleans with type-aware formatting.
        for (const [k, v] of Object.entries(d)) {
          data[k] = serializeValue(v, k);
          typedData[k] = toTypedValue(v);
        }
      },
      (cb) => cleanupFns.push(cb),
      session,
      emitFailedFn,
      runId,
      emitSkippedFn,
    );

    // Runtime warning (Option A) — any declared detailField key that the
    // workflow never populated is surfaced as a log.warn so drift is audible
    // without being fatal. Only runs on the success path; failed runs often
    // short-circuit before populating everything.
    // Fields declared with `conditional: true` are exempt — they are
    // legitimately absent on some code paths (e.g. terminationDate only
    // present for terminated employees, submittedAt only on a real submit).
    if (opts.declaredDetailFields) {
      for (const field of opts.declaredDetailFields) {
        if (field.conditional) continue;
        if (!(field.key in data)) {
          log.warn(`dashboard: detailField '${field.key}' was declared but never populated`);
        }
      }
    }

    if (opts.claimTerminalWrite?.() ?? true) {
      try {
        emit("done");
        opts.commitTerminalWrite?.();
      } catch (emitErr) {
        opts.rollbackTerminalWrite?.();
        throw emitErr;
      }
    }
    // Run-scope `run:terminal` event (outcome=completed). The Tier-1 harness
    // `waitForEvent("run:terminal", { runId })` to await deterministic run
    // completion. Run-scope log → logs/<workflow>-<date>.jsonl; see
    // docs/engineering/structured-log-events.md.
    log.success({
      message: "Run complete",
      event: "run:terminal",
      occasion: "completed",
      ...(lastStep ? { step: lastStep } : {}),
    });
    if (!opts.preAssignedInstance) emitWorkflowEnd(instanceName, "done", dir);
    return result;
  } catch (e) {
    const error = classifyError(e);
    const cancelled = e instanceof Error && e.name === "CancelledError";
    // ISS-007: a handler can throw a `CancelledError` whose `stepName` is a
    // cancel SENTINEL (`cancelled` / `discarded`) when the run is terminated by
    // something OTHER than a controller-abort — e.g. an upstream OCR discard
    // unwinding the oath-upload `wait-approval` step. The controller is NOT
    // aborted in that case, so the kernel's own cancel-step path never set the
    // sentinel; without honoring it here the terminal row would freeze on the
    // in-flight `lastStep` (e.g. `wait-approval`) and render red Failed instead
    // of orange Cancelled. Honor the carried sentinel; any other stepName (or a
    // non-cancel error) keeps the in-flight `lastStep` (the OCR delegated cancel
    // throws `CancelledError("awaiting-approval")` but its terminal row is
    // suppressed by the daemon path, so this never affects it).
    const cancelSentinel =
      cancelled && (e as { stepName?: string }).stepName === "discarded"
        ? "discarded"
        : cancelled && (e as { stepName?: string }).stepName === "cancelled"
          ? "cancelled"
          : undefined;
    const terminalStep = cancelSentinel ?? lastStep;
    // Annotate the existing terminal log line with `run:terminal` (outcome =
    // cancelled|failed) so the harness can await ANY terminal outcome on one
    // event name + branch on `occasion`.
    if (cancelled) {
      log.warn({ message: error, event: "run:terminal", occasion: "cancelled", ...(terminalStep ? { step: terminalStep } : {}) });
    } else {
      log.error({ message: error, event: "run:terminal", occasion: "failed", ...(terminalStep ? { step: terminalStep } : {}) });
    }
    // VQ-003: for a daemon-ORIGINATED cancel (force-shutdown / reassign), the
    // daemon's `failInFlightItem` / `reassignInFlightItem` owns the SOLE
    // terminal row. Suppress the kernel's terminal cancelled row here so the
    // run isn't double-terminalized (a transient orange `failed/step:cancelled`
    // chip before the real red `failed`). We still re-throw, so the caller's
    // `{ ok:false, kind:'cancelled' }` accounting — and the daemon's three-way
    // branch — are unchanged. A deliberate `/cancel-current` has no suppress
    // guard, so it keeps emitting its single orange cancelled row.
    const suppressCancelledRow = cancelled && opts.suppressTerminalRowOnCancel?.() === true;
    // E2E-101: terminal-write guard. Even when this wrapper is the legitimate
    // terminal emitter (a deliberate `/cancel-current`, origin:'user', so NOT
    // suppressed above), the daemon's deliberate-cancel branch ALSO wants to
    // emit a `failed/step:cancelled` row for the same run — two consistent rows
    // ~ms apart, violating "exactly one terminal write per run". Claim the
    // single terminal token here: emit only if WE win the claim; if a teardown
    // branch already terminalized this run, defer. `claimTerminalWrite`
    // defaults to "always allowed" (in-process `runWorkflow` passes no guard).
    //
    // IMPORTANT: only claim the token when we are ACTUALLY going to emit (i.e.
    // NOT suppressed). On a daemon-originated cancel (VQ-003) the row is
    // suppressed here and the daemon's `failInFlightItem` owns the sole
    // terminal — claiming-then-not-emitting would steal the token and leave the
    // run with NO terminal row at all.
    if (!suppressCancelledRow && (opts.claimTerminalWrite?.() ?? true)) {
      try {
        emit("failed", { error, ...(terminalStep ? { step: terminalStep } : {}) });
        opts.commitTerminalWrite?.();
      } catch (emitErr) {
        opts.rollbackTerminalWrite?.();
        throw emitErr;
      }
    }
    if (!opts.preAssignedInstance) emitWorkflowEnd(instanceName, "failed", dir);
    throw e;
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  }
}

function findLatestTrackerDateForRun(
  workflow: string,
  itemId: string,
  runId: string,
  dir: string = DEFAULT_DIR,
): string | undefined {
  // Resolve the most-recent JSONL line for this (itemId, runId) via the
  // canonical newest-first walker, then derive its calendar date. Only used
  // as a SIGINT-path fallback when `lastEmittedTrackerDate` is unset, so the
  // 7-day default lookback comfortably covers any in-flight run.
  const ts = findLatestEntryForPredicate({
    workflow,
    trackerDir: dir,
    predicate: (entry) => entry.id === itemId && entry.runId === runId,
  })?.timestamp;
  return ts ? trackerDateForTimestamp(ts) : undefined;
}
