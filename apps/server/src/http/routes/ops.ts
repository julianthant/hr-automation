import type { Context, Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { registerWorkerRoutes } from "./workers.js";
import { postJson } from "../post-helper.js";
import {
  cancelActiveBulkBody,
  cancelRunningBody,
  deleteBulkBody,
  deleteEntryBody,
  eidApproveBody,
  eidDismissBody,
  eidNotThisPersonBody,
  retryBody,
  retryBulkBody,
  rowCancelBody,
  runWithDataBody,
  saveDataBody,
  zodParse,
} from "../request-schemas.js";
import { jsonResponse } from "../responses.js";

type WorkflowActionResult = Awaited<ReturnType<DashboardHonoDeps["services"]["control"]["action"]>>;

type Compact<T extends Record<string, unknown>> = {
  [K in keyof T]?: Exclude<T[K], undefined>;
};

function compact<T extends Record<string, unknown>>(obj: T): Compact<T> {
  const out: Partial<Record<keyof T, unknown>> = {};
  for (const key of Object.keys(obj) as Array<keyof T>) {
    const value = obj[key];
    if (value !== undefined) out[key] = value;
  }
  return out as Compact<T>;
}

function bulkMutationHttpStatus(succeededCount: number, errorCount: number): number {
  if (errorCount === 0) return 200;
  if (succeededCount === 0) return 422;
  return 207;
}

function toSingleActionResult(
  result: WorkflowActionResult,
): { ok: boolean; error?: string; status?: number } {
  if (result.error && result.results.length === 0) {
    return { ok: false, error: result.error, status: 400 };
  }
  const first = result.results[0];
  if (!first) return { ok: false, error: "no action target", status: 400 };
  if (first.ok) return { ok: true };
  return {
    ok: false,
    error: first.error ?? "action failed",
    ...compact({ status: first.status || undefined }),
  };
}

function toBulkActionResult(
  result: WorkflowActionResult,
): { ok: true; count: number; errors: Array<{ id: string; error: string }> } {
  return { ok: true, count: result.count, errors: result.errors };
}

function buildCancelRoute(deps: DashboardHonoDeps): (c: Context) => Promise<Response> {
  return async (c) => postJson(c, zodParse(rowCancelBody), async (req) => {
    const status: "pending" | "running" = req.status ?? "pending";
    const result = await deps.services.control.action({
      action: "cancel",
      scope: req.scope,
      source: "queue-panel",
      workflowId: req.workflow,
      ...compact({
        treeExcludeRoots: req.treeExcludeRoots,
        ocrSessionId: req.ocrSessionId,
        parentWorkflow: req.parentWorkflow,
        parentRunId: req.parentRunId,
        parentItemId: req.parentItemId,
        formType: req.formType,
        reason: req.reason,
      }),
      targets: [{
        workflowId: req.workflow,
        id: req.id,
        ...compact({ runId: req.runId }),
        status,
      }],
    });
    return toSingleActionResult(result);
  });
}

export function registerOpsRoutes(app: Hono, deps: DashboardHonoDeps): void {
  registerRetries(app, deps);
  registerRowUpdates(app, deps);
  registerCancellations(app, deps);
  registerWorkerRoutes(app, deps);
  registerDeletions(app, deps);
}

function registerRetries(app: Hono, deps: DashboardHonoDeps): void {
  app.post("/api/retry", async (c) => {
    return postJson(c, zodParse(retryBody), async (req) => {
      const result = await deps.services.control.action({
        action: "retry",
        scope: "row",
        source: "queue-panel",
        workflowId: req.workflow,
        targets: [{
          workflowId: req.workflow,
          id: req.id,
          ...compact({ runId: req.runId, date: req.date }),
        }],
        ...compact({ date: req.date, parentRunId: req.parentRunId }),
      });
      return toSingleActionResult(result);
    }, 202);
  });

  app.post("/api/retry-bulk", async (c) => {
    return postJson(c, zodParse(retryBulkBody), async (req) => {
      const items: Array<{ workflowId?: string; id: string; runId?: string; date?: string }> = req.items && req.items.length > 0
        ? req.items
        : req.ids.map((id) => ({ id }));
      const result = await deps.services.control.action({
        action: "retry",
        scope: req.scope,
        source: req.source,
        workflowId: req.workflow,
        targets: items.map((it) => ({
          workflowId: it.workflowId ?? req.workflow,
          id: it.id,
          ...compact({ runId: it.runId, date: it.date ?? req.date }),
        })),
        ...compact({ date: req.date, parentRunId: req.parentRunId }),
      });
      return toBulkActionResult(result);
    }, 202);
  });

  app.post("/api/run-with-data", async (c) => {
    return postJson(c, zodParse(runWithDataBody), deps.services.control.entryReEnqueue, 202);
  });
}

function registerRowUpdates(app: Hono, deps: DashboardHonoDeps): void {
  app.post("/api/eid-approval/approve", async (c) => {
    return postJson(c, zodParse(eidApproveBody), deps.services.control.approveEid, 202);
  });

  app.post("/api/eid-approval/dismiss", async (c) => {
    return postJson(c, zodParse(eidDismissBody), deps.services.control.dismissEid);
  });

  app.post("/api/eid-approval/not-this-person", async (c) => {
    return postJson(c, zodParse(eidNotThisPersonBody), deps.services.control.notThisPerson, 202);
  });

  app.post("/api/save-data", async (c) => {
    return postJson(c, zodParse(saveDataBody), deps.services.control.saveData);
  });

  app.get("/api/find-prior-by-key", (c) => {
    const days = Number.parseInt(c.req.query("days") ?? "", 10);
    const result = deps.services.control.findPriorByKey({
      workflow: c.req.query("workflow") ?? "",
      keyField: c.req.query("keyField") ?? "",
      keyValue: c.req.query("keyValue") ?? "",
      excludeId: c.req.query("excludeId") ?? undefined,
      days: Number.isFinite(days) ? days : undefined,
    });
    return jsonResponse(result, result.ok ? 200 : 400);
  });
}

function registerCancellations(app: Hono, deps: DashboardHonoDeps): void {
  app.post("/api/cancel-queued", buildCancelRoute(deps));

  app.post("/api/cancel-running", async (c) => {
    return postJson(c, zodParse(cancelRunningBody), deps.services.control.cancelRunning);
  });

  app.post("/api/cancel-active-bulk", async (c) => {
    return postJson(c, zodParse(cancelActiveBulkBody), async (req) => {
      const result = await deps.services.control.action({
        action: "cancel",
        scope: "visible-view",
        source: "queue-panel",
        workflowId: req.workflow,
        targets: req.items.map((it) => ({
          workflowId: req.workflow,
          id: it.id,
          status: it.status,
          ...compact({ runId: it.runId }),
        })),
      });
      return toBulkActionResult(result);
    }, (result) => bulkMutationHttpStatus(result.count, result.errors.length));
  });
}

function registerDeletions(app: Hono, deps: DashboardHonoDeps): void {
  app.post("/api/delete-entry", async (c) => {
    return postJson(c, zodParse(deleteEntryBody), deps.services.control.deleteEntry);
  });

  app.post("/api/delete-bulk", async (c) => {
    return postJson(c, zodParse(deleteBulkBody), async (req) => {
      const items: Array<{ workflowId?: string; id: string; runId?: string; date?: string }> = req.items.length > 0
        ? req.items
        : req.ids.map((id) => ({ id }));
      const result = await deps.services.control.action({
        action: "delete",
        scope: req.scope,
        source: req.source,
        workflowId: req.workflow,
        date: req.date,
        targets: items.map((it) => ({
          workflowId: it.workflowId ?? req.workflow,
          id: it.id,
          date: it.date ?? req.date,
          ...compact({ runId: it.runId }),
        })),
      });
      return toBulkActionResult(result);
    }, (result) => bulkMutationHttpStatus(result.count, result.errors.length));
  });
}
