import type { Hono } from "hono";

import { getDefaultWorkflow, type DashboardHonoDeps } from "../context.js";
import { jsonResponse } from "../responses.js";

export function registerBaseRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const { history } = deps.services;
  app.get("/api/workflows", () => jsonResponse(history.workflows()));

  app.get("/api/workflow-definitions", () =>
    jsonResponse(history.definitions()));

  app.get("/api/dates", (c) => {
    const workflow = c.req.query("workflow") ?? getDefaultWorkflow(deps);
    return jsonResponse(history.dates(workflow));
  });

  app.get("/api/entries", (c) => {
    const workflow = c.req.query("workflow") ?? getDefaultWorkflow(deps);
    return jsonResponse(history.entries(workflow));
  });

  app.get("/api/entry-data", (c) => {
    const workflow = c.req.query("workflow") ?? getDefaultWorkflow(deps);
    const id = c.req.query("id") ?? "";
    const runId = c.req.query("runId") ?? "";
    const date = c.req.query("date");
    if (!workflow || !id) {
      return jsonResponse({ ok: false, error: "workflow and id are required" }, 400);
    }
    return jsonResponse(history.entryData(workflow, id, runId, date));
  });

  app.get("/api/logs", (c) => {
    const workflow = c.req.query("workflow") ?? getDefaultWorkflow(deps);
    const id = c.req.query("id") ?? "";
    const runId = c.req.query("runId") ?? "";
    let logs = history.logs(workflow, id);
    if (runId) logs = logs.filter((entry) => entry.runId ? entry.runId === runId : runId.endsWith("#1"));
    return jsonResponse(logs);
  });

  app.get("/api/runs", (c) => {
    const workflow = c.req.query("workflow") ?? getDefaultWorkflow(deps);
    const id = c.req.query("id") ?? "";
    const date = c.req.query("date") ?? undefined;

    return jsonResponse(history.runs(workflow, id, date));
  });

  app.get("/api/rosters", () => {
    return jsonResponse(history.rosters(), 200, { "Cache-Control": "no-store" });
  });

  app.get("/api/preflight", () => {
    const { deleted } = history.prune();
    return jsonResponse({
      checks: [
        { name: "Dashboard connected", passed: true, detail: "SSE server running" },
        { name: "Old logs cleaned", passed: true, detail: `${deleted} file${deleted !== 1 ? "s" : ""} removed (> 30 days)` },
      ],
    });
  });
}
