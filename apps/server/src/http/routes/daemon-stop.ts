import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { jsonResponse, readJsonRequest } from "../responses.js";

type StopWorkflow = DashboardHonoDeps["services"]["control"]["stopWorkflow"];

export function registerDaemonStopRoute(
  app: Hono, stopWorkflow: StopWorkflow, errorMessage: (error: unknown) => string,
): void {
  app.post("/api/daemon/stop", async (c) => {
    try {
      const parsed = await readJsonRequest(c.req.raw, 4096);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, error: parsed.error }, 400);
      }
      const input = parsed.body as { workflow?: string; force?: boolean };
      const workflow = input.workflow?.trim();
      if (!workflow) return jsonResponse({ ok: false, error: "workflow is required" }, 400);
      const force = input.force === true;

      return jsonResponse(await stopWorkflow(workflow, force));
    } catch (err) {
      return jsonResponse({ ok: false, error: errorMessage(err) }, 500);
    }
  });
}
