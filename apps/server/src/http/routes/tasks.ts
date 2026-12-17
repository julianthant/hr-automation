import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { jsonResponse } from "../responses.js";

export function registerTaskRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const taskDependenciesHandler = deps.services.taskDependencies;

  app.get("/api/task-dependencies", async (c) => {
    const result = await taskDependenciesHandler({ parentRunId: c.req.query("parentRunId") });
    return jsonResponse(result.body, result.status);
  });
}
