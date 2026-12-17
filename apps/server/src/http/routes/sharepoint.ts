import type { DashboardHonoDeps } from "../context.js";
import type { Hono } from "hono";

import { jsonResponse, readJsonRequest } from "../responses.js";

export function registerSharePointRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const { sharePoint, setupProblem, errorMessage } = deps.services;
  app.get("/api/sharepoint-download/list", () => {
    return jsonResponse(sharePoint.list());
  });

  app.get("/api/sharepoint-download/status", () => {
    return jsonResponse(sharePoint.status());
  });

  app.post("/api/sharepoint-download/run", async (c) => {
    const problem = setupProblem("sharepoint-download");
    if (problem) return jsonResponse({ ok: false, error: problem }, 400);
    const handler = sharePoint.download;
    try {
      const parsed = await readJsonRequest(c.req.raw, 4096);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, error: parsed.error }, 400);
      }
      const { status, body } = await handler(parsed.body);
      return jsonResponse(body, status);
    } catch (err) {
      return jsonResponse({ ok: false, error: errorMessage(err) }, 500);
    }
  });
}
