import { appendFileSync, existsSync, mkdirSync } from "fs";
import { terminateRegisteredBrowsers } from "./run-registry.js";
import { randomUUID } from "node:crypto";

import { log } from "@hr-automation/tracker/log";
import { setLogRunId } from "@hr-automation/tracker/log-context";
import { classifyError } from "@hr-automation/domain/errors";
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

export interface SessionContext {
  instance: string;
  registerSession(sessionId: string): void;
  registerBrowser(sessionId: string, browserId: string, system: string): void;
  closeBrowser(browserId: string, system: string): void;
  setAuthState(browserId: string, system: string, state: "start" | "complete" | "failed"): void;
  setCurrentItem(itemId: string): void;
  completeItem(itemId: string): void;
}

export interface WithTrackedWorkflowOpts {
  declaredDetailFields?: ReadonlyArray<{ key: string; conditional?: boolean }>;
  nameFn?: (data: Record<string, string>) => string;
  idFn?: (data: Record<string, string>) => string;
  initialData?: Record<string, string>;
  preAssignedRunId?: string;
  preAssignedInstance?: string;
  daemonOwnsSignals?: boolean;
  input?: Record<string, unknown>;
  dir?: string;
  parentRunId?: string;
  archetype?: import("@hr-automation/domain/row-archetype").RowArchetype;
  traceCode?: string;
  rootTracePrefix?: string;
  suppressTerminalRowOnCancel?: () => boolean;
  claimTerminalWrite?: () => boolean;
  commitTerminalWrite?: () => void;
  rollbackTerminalWrite?: () => void;
}

export async function withTrackedWorkflow<T>(
  workflow: string,
  id: string,
  fn: (
    setStep: (step: string) => void,
    updateData: (d: Record<string, unknown>) => void,
    onCleanup: (cb: () => void) => void,
    session: SessionContext,
    emitFailed: (step: string, error: string) => void,
    runId: string,
    emitSkipped: (step: string) => void,
  ) => Promise<T>,
  opts: WithTrackedWorkflowOpts = {},
): Promise<T> {
  const run = createTrackedRun(workflow, id, opts);
  const { data, typedData, runId, dir, instanceName, emit } = run;
  const session = createSessionContext(instanceName, dir);
  const cleanupFns: (() => void)[] = [];
  const removeSignalHandlers = opts.daemonOwnsSignals ? undefined : installSignalHandlers(run, cleanupFns);
  const emitFailedFn = (step: string, error: string) => {
    const encoded = `${step}:failed:${error}`
    run.lastStep = step
    emit("running", { step: encoded })
    emitStepChange(instanceName, encoded, dir, workflow)
  }
  const emitSkippedFn = (step: string) => {
    run.lastStep = step
    emit("skipped", { step })
  }
  try {
    const result = await fn(
      (step) => { run.lastStep = step; emit("running", { step }); emitStepChange(instanceName, step, dir, workflow); },
      (d) => {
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
    completeRun(run);
    return result;
  } catch (e) {
    failRun(run, e);
    throw e;
  } finally {
    removeSignalHandlers?.();
  }
}

function createTrackedRun(workflow: string, id: string, opts: WithTrackedWorkflowOpts) {
  const initialData = opts.initialData ?? {};
  const preAssignedRunId = opts.preAssignedRunId;
  const dir = opts.dir ?? DEFAULT_DIR;
  const stampedArchetype: RowArchetype = opts.archetype ?? "single";
  const data: Record<string, string> = { ...initialData, archetype: stampedArchetype };
  const typedData: Record<string, TypedValue> = {};
  const ts = () => new Date().toISOString();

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
  const state = { workflow, id, opts, data, dir, typedData, ts, runId, stampedArchetype, lastEmittedTrackerDate: undefined as string | undefined, lastStep: undefined as string | undefined };
  const emit = createEmitter(state);
  if (!preAssignedRunId) emit("pending");
  const instanceName = opts.preAssignedInstance ?? generateInstanceName(workflow, dir);
  if (!opts.preAssignedInstance) emitWorkflowStart(instanceName, dir);
  data.instance = instanceName;
  return Object.assign(state, { emit, instanceName });
}

type TrackedRun = ReturnType<typeof createTrackedRun>;

function createEmitter(state: {
  opts: WithTrackedWorkflowOpts; data: Record<string, string>; typedData: Record<string, TypedValue>;
  workflow: string; id: string; dir: string; runId: string; ts: () => string;
  stampedArchetype: RowArchetype; lastEmittedTrackerDate?: string;
}) {
  const { opts, data, typedData, workflow, id, dir, runId, ts, stampedArchetype } = state;
  return (status: TrackerEntry["status"], extra?: { step?: string; error?: string }) => {
    if (opts.nameFn) {
      try { data.__name = opts.nameFn(data); } catch { log.debug("Failed to compute tracker name") }
    }
    if (opts.idFn) {
      try { data.__id = opts.idFn(data); } catch { log.debug("Failed to compute tracker ID") }
    }
    const timestamp = ts();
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
        ...(status === "pending" && opts.input ? { input: opts.input } : {}),
        ...extra,
      },
      dir,
    );
    state.lastEmittedTrackerDate = trackerDateForTimestamp(timestamp);
  };
}

function createSessionContext(instanceName: string, dir: string): SessionContext {
  return {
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
}

function installSignalHandlers(run: TrackedRun, cleanupFns: (() => void)[]) {
  const { workflow, id, opts, runId, instanceName, dir, ts, stampedArchetype, data } = run;
  let cleaned = false;
  const onSignal = (signal: string) => {
    if (cleaned) return;
    cleaned = true;
    if (process.platform === "win32") terminateRegisteredBrowsers();
    for (const cb of cleanupFns) { try { cb(); } catch { log.debug("Workflow cleanup failed") } }
    if (!opts.preAssignedInstance) emitWorkflowEnd(instanceName, "failed", dir);
    const error = `Process terminated (${signal})`;
    const now = ts();
    const { lastStep, lastEmittedTrackerDate } = run;
    const date = lastEmittedTrackerDate ?? findLatestTrackerDateForRun(workflow, id, runId, dir) ?? trackerDateForTimestamp(now);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const logEntry: LogEntry = { workflow, itemId: id, runId, level: "error", message: error, ts: now };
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
  return () => {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  };
}

function completeRun(run: TrackedRun) {
  const { data, opts, instanceName, dir, emit, lastStep } = run;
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
  log.success({
    message: "Run complete",
    event: "run:terminal",
    occasion: "completed",
    ...(lastStep ? { step: lastStep } : {}),
  });
  if (!opts.preAssignedInstance) emitWorkflowEnd(instanceName, "done", dir);
}

function failRun(run: TrackedRun, e: unknown) {
  const { opts, instanceName, dir, emit, lastStep } = run;
  const error = classifyError(e);
  const cancelled = e instanceof Error && e.name === "CancelledError";
  const cancelSentinel =
    cancelled && (e as { stepName?: string }).stepName === "discarded"
      ? "discarded"
      : cancelled && (e as { stepName?: string }).stepName === "cancelled"
        ? "cancelled"
        : undefined;
  const terminalStep = cancelSentinel ?? lastStep;
  if (cancelled) {
    log.warn({ message: error, event: "run:terminal", occasion: "cancelled", ...(terminalStep ? { step: terminalStep } : {}) });
  } else {
    log.error({ message: error, event: "run:terminal", occasion: "failed", ...(terminalStep ? { step: terminalStep } : {}) });
  }
  const suppressCancelledRow = cancelled && opts.suppressTerminalRowOnCancel?.() === true;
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
}

function findLatestTrackerDateForRun(
  workflow: string,
  itemId: string,
  runId: string,
  dir: string = DEFAULT_DIR,
): string | undefined {
  const ts = findLatestEntryForPredicate({
    workflow,
    trackerDir: dir,
    predicate: (entry) => entry.id === itemId && entry.runId === runId,
  })?.timestamp;
  return ts ? trackerDateForTimestamp(ts) : undefined;
}
