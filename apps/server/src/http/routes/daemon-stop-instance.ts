import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { jsonResponse, readJsonRequest } from "../responses.js";

export function registerDaemonStopInstanceRoute(app: Hono, deps: DashboardHonoDeps): void {
  app.post("/api/daemon/stop-instance", async (c) => {
    try {
      const parsed = await readJsonRequest(c.req.raw, 4096);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, error: parsed.error }, 400);
      }
      const input = parsed.body as { workflow?: string; instance?: string; force?: boolean };
      const result = await deps.services.control.stopDaemonInstance({
        workflow: input.workflow ?? "",
        instance: input.instance ?? "",
        ...(input.force !== undefined ? { force: input.force } : {}),
      });
      return jsonResponse(result, result.ok ? 200 : 400);
    } catch (err) {
      return jsonResponse({ ok: false, error: deps.services.errorMessage(err) }, 500);
    }
  });
}
