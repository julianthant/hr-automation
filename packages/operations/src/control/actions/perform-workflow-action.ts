import { buildCancelQueuedHandler, buildCancelRunningHandler } from "@hr-automation/runtime/control/cancel";
import { buildEntryReEnqueueHandler } from "../ops/index.js";
import { buildDeleteEntryHandler } from "@hr-automation/runtime/control/delete";
import { buildQueueBumpHandler } from "@hr-automation/runtime/control/queue";
import { findInheritedPriorEntry } from "@hr-automation/tracker/emit-inherited";
import { openControlStores, emitDashboardCancelTrackerRow } from "@hr-automation/runtime/control/shared";
import { buildOcrDiscardHandler } from "../ocr/discard.js";
import { resolveRowArchetype } from "@hr-automation/domain/row-archetype";
import { readOcrPrepCancelContext, type OcrPrepCancelContext } from "@hr-automation/domain/ocr-prep-cancel";
import { resolveActionTargets, type ResolvedActionTarget } from "./resolve-targets.js";
import type {
  WorkflowActionRequest,
  WorkflowActionResult,
  WorkflowActionTargetResult,
} from "./types.js";

export interface PerformWorkflowActionDeps {
  dir: string;
  screenshotsDir?: string;
}

function okTarget(
  t: ResolvedActionTarget,
  detail?: Record<string, unknown>,
): WorkflowActionTargetResult {
  return {
    id: t.id,
    ...(t.runId ? { runId: t.runId } : {}),
    ok: true,
    ...(detail ? { detail } : {}),
  };
}

function failTarget(
  t: ResolvedActionTarget,
  error: string,
  status?: number,
): WorkflowActionTargetResult {
  return {
    id: t.id,
    ...(t.runId ? { runId: t.runId } : {}),
    ok: false,
    error,
    ...(status ? { status } : {}),
  };
}

function rejectionReason(req: WorkflowActionRequest): string | null {
  if (req.action === "stop-daemon") {
    return "stop-daemon is operational control, not a workflow action";
  }
  if (req.source === "daemon") {
    return "daemon is not a workflow action source — use daemon stop controls";
  }
  if (req.scope === "daemon") {
    return "daemon scope is operational control, not a workflow action";
  }
  if (req.action === "bump" && req.scope !== "row") {
    return "bump is only valid for scope: row";
  }
  return null;
}

async function cancelTarget(
  _req: WorkflowActionRequest,
  t: ResolvedActionTarget,
  deps: PerformWorkflowActionDeps,
): Promise<WorkflowActionTargetResult> {
  const cancelRunning = async (runId: string) =>
    buildCancelRunningHandler(deps.dir)({ workflow: t.workflow, id: t.id, runId });
  const cancelQueued = async () =>
    buildCancelQueuedHandler(deps.dir)({
      workflow: t.workflow,
      id: t.id,
      ...(t.runId ? { runId: t.runId } : {}),
    });

  if (t.status === "running") {
    if (!t.runId) {
      return failTarget(t, "runId is required to cancel a running row", 400);
    }
    const r = await cancelRunning(t.runId);
    if (r.ok) return okTarget(t);
    if (!r.ok && r.code === "wrong-state") {
      const fallback = await cancelQueued();
      return fallback.ok ? okTarget(t) : failTarget(t, fallback.error, fallback.status);
    }
    return failTarget(t, r.error, r.status);
  }
  const r = await cancelQueued();
  if (r.ok) return okTarget(t);
  if (r.code === "wrong-state" && t.runId) {
    const fallback = await cancelRunning(t.runId);
    return fallback.ok ? okTarget(t) : failTarget(t, fallback.error, fallback.status);
  }
  return failTarget(t, r.error, r.status);
}

async function discardOcrPrepForTarget(
  t: ResolvedActionTarget,
  ctx: OcrPrepCancelContext,
  deps: PerformWorkflowActionDeps,
  reason?: string,
): Promise<WorkflowActionTargetResult> {
  const r = await buildOcrDiscardHandler({ trackerDir: deps.dir })({
    sessionId: ctx.ocrSessionId,
    runId: ctx.ocrRunId,
    reason: reason ?? `Cancelled from ${t.workflow} queue`,
    parentWorkflow: t.workflow,
    ...(t.runId ? { parentRunId: t.runId } : {}),
    parentItemId: t.id,
    ...(ctx.formType ? { formType: ctx.formType } : {}),
  });
  return r.value.ok
    ? okTarget(t)
    : failTarget(t, r.value.error ?? "OCR discard failed", r.kind === "conflict" ? 409 : 400);
}

function readTrackerOcrPrepCancelContext(
  t: ResolvedActionTarget,
  deps: PerformWorkflowActionDeps,
): OcrPrepCancelContext | null {
  const stores = openControlStores(deps.dir);
  const prior = findInheritedPriorEntry({
    workflow: t.workflow,
    trackerDir: deps.dir,
    id: t.id,
    ...(t.runId ? { runId: t.runId } : {}),
    db: stores.taskStore.db,
  });
  return readOcrPrepCancelContext(prior?.data ?? undefined);
}

function isSqliteTaskNotFound(error: string | undefined): boolean {
  return error === "task not found in SQLite control store";
}

function isTerminalTrackerStatus(status: string | undefined): boolean {
  return status === "done" || status === "failed" || status === "skipped";
}

function terminalizeStrandedCoordinator(
  t: ResolvedActionTarget,
  deps: PerformWorkflowActionDeps,
): WorkflowActionTargetResult | null {
  const stores = openControlStores(deps.dir);
  const prior = findInheritedPriorEntry({
    workflow: t.workflow,
    trackerDir: deps.dir,
    id: t.id,
    ...(t.runId ? { runId: t.runId } : {}),
    db: stores.taskStore.db,
  });
  if (!prior) return null;
  if (resolveRowArchetype(prior) !== "operation") return null;
  if (isTerminalTrackerStatus(prior.status)) return null;
  try {
    emitDashboardCancelTrackerRow(t.workflow, t.id, t.runId, deps.dir, stores.taskStore.db);
  } catch {
    return null;
  }
  return okTarget(t, { terminalizedCoordinator: true });
}

async function cancelDescendantTargets(
  req: WorkflowActionRequest,
  root: ResolvedActionTarget,
  deps: PerformWorkflowActionDeps,
): Promise<WorkflowActionTargetResult[]> {
  if (!root.runId) return [];
  const childResolved = resolveActionTargets(
    {
      ...req,
      scope: "tree",
      treeExcludeRoots: true,
      targets: [{
        workflowId: root.workflow,
        id: root.id,
        runId: root.runId,
        ...(root.date ? { date: root.date } : {}),
        ...(root.status ? { status: root.status } : {}),
      }],
    },
    deps.dir,
  );
  if (!childResolved.ok || childResolved.targets.length === 0) return [];
  const results: WorkflowActionTargetResult[] = [];
  for (const child of childResolved.targets) {
    results.push(await cancelResolvedTarget(req, child, deps));
  }
  return results;
}

async function cancelResolvedTarget(
  req: WorkflowActionRequest,
  t: ResolvedActionTarget,
  deps: PerformWorkflowActionDeps,
): Promise<WorkflowActionTargetResult> {
  const prepContext = readTrackerOcrPrepCancelContext(t, deps);
  if (prepContext) {
    return discardOcrPrepForTarget(t, prepContext, deps, req.reason);
  }

  const direct = await cancelTarget(req, t, deps);
  if (direct.ok) return direct;
  if (!isSqliteTaskNotFound(direct.error) || !t.runId) return direct;

  const childResults = await cancelDescendantTargets(req, t, deps);

  if (childResults.length > 0) {
    const failed = childResults.filter((r) => !r.ok);
    if (failed.length === 0) {
      return okTarget(t, { cancelledDescendants: childResults.length });
    }
    const stillLive = failed.map((c) => (c.runId ? `${c.id}:${c.runId}` : c.id)).join(", ");
    return failTarget(
      t,
      `${failed.length}/${childResults.length} descendants failed to cancel (still live): ${stillLive}`,
      failed[0]?.status,
    );
  }

  return terminalizeStrandedCoordinator(t, deps) ?? direct;
}

async function discardOcrPrep(
  req: WorkflowActionRequest,
  deps: PerformWorkflowActionDeps,
): Promise<WorkflowActionTargetResult> {
  const sessionId = req.ocrSessionId!;
  const runId = req.targets[0]?.runId;
  const t: ResolvedActionTarget = { workflow: "ocr", id: sessionId, ...(runId ? { runId } : {}) };
  if (!runId) {
    return failTarget(t, "runId is required for OCR prep discard", 400);
  }
  const r = await buildOcrDiscardHandler({ trackerDir: deps.dir })({
    sessionId,
    runId,
    ...(req.reason ? { reason: req.reason } : {}),
    ...(req.parentWorkflow ? { parentWorkflow: req.parentWorkflow } : {}),
    ...(req.parentRunId ? { parentRunId: req.parentRunId } : {}),
    ...(req.parentItemId ? { parentItemId: req.parentItemId } : {}),
    ...(req.formType ? { formType: req.formType } : {}),
  });
  return r.value.ok
    ? okTarget(t)
    : failTarget(t, r.value.error ?? "OCR discard failed", r.kind === "conflict" ? 409 : 400);
}

export async function performWorkflowAction(
  req: WorkflowActionRequest,
  deps: PerformWorkflowActionDeps,
): Promise<WorkflowActionResult> {
  const empty = (error: string): WorkflowActionResult => ({
    ok: false,
    action: req.action,
    scope: req.scope,
    count: 0,
    results: [],
    errors: [],
    error,
  });

  const rejection = rejectionReason(req);
  if (rejection) return empty(rejection);

  const results: WorkflowActionTargetResult[] = [];

  if (req.action === "cancel" && req.ocrSessionId) {
    results.push(await discardOcrPrep(req, deps));
  } else if (req.action === "cancel") {
    const resolved = resolveActionTargets(req, deps.dir);
    if (!resolved.ok) return empty(resolved.error);
    for (const t of resolved.targets) {
      results.push(await cancelResolvedTarget(req, t, deps));
    }
  } else if (req.action === "retry") {
    const resolved = resolveActionTargets(req, deps.dir);
    if (!resolved.ok) return empty(resolved.error);
    const retry = buildEntryReEnqueueHandler(deps.dir);
    for (const t of resolved.targets) {
      const r = await retry({
        workflow: t.workflow,
        id: t.id,
        ...(t.runId ? { runId: t.runId } : {}),
        ...(t.date ? { date: t.date } : {}),
        ...(req.parentRunId ? { parentRunId: req.parentRunId } : {}),
      });
      results.push(r.ok ? okTarget(t) : failTarget(t, r.error));
    }
  } else if (req.action === "delete") {
    const resolved = resolveActionTargets(req, deps.dir);
    if (!resolved.ok) return empty(resolved.error);
    const del = buildDeleteEntryHandler(
      deps.dir,
      deps.screenshotsDir ? { screenshotsDir: deps.screenshotsDir } : {},
    );
    for (const t of resolved.targets) {
      if (!t.date) {
        results.push(failTarget(t, "date is required to delete a row", 400));
        continue;
      }
      const r = del({
        workflow: t.workflow,
        id: t.id,
        date: t.date,
        ...(t.runId ? { runId: t.runId } : {}),
      });
      results.push(r.ok ? okTarget(t) : failTarget(t, r.error, r.status));
    }
  } else if (req.action === "bump") {
    const resolved = resolveActionTargets(req, deps.dir);
    if (!resolved.ok) return empty(resolved.error);
    const bump = buildQueueBumpHandler(deps.dir);
    for (const t of resolved.targets) {
      const r = await bump({
        workflow: t.workflow,
        id: t.id,
        ...(t.runId ? { runId: t.runId } : {}),
      });
      results.push(r.ok ? okTarget(t) : failTarget(t, r.error, r.status));
    }
  } else {
    return empty(`unsupported action: ${String(req.action)}`);
  }

  const errors = results
    .filter((r) => !r.ok)
    .map((r) => ({ id: r.id, error: r.error ?? "action failed" }));
  const count = results.filter((r) => r.ok).length;
  return {
    ok: results.length > 0 && errors.length === 0,
    action: req.action,
    scope: req.scope,
    count,
    results,
    errors,
  };
}
