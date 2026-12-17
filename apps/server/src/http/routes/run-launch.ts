import type { Hono } from "hono";
import { z } from "zod/v4";
import { RunDraftSchema, RunTargetSchema } from "@hr-automation/contracts/run-launch";
import type { DashboardHonoDeps } from "../context.js";
import { jsonResponse, readJsonRequest } from "../responses.js";

const startSchema = z.strictObject({
  draft: RunDraftSchema,
  token: z.uuid(),
  acknowledged: z.boolean(),
});

export function registerRunLaunchRoutes(app: Hono, deps: DashboardHonoDeps) {
  const { launcher, source, errorMessage } = deps.services;
  function post(path: string, handle: (body: unknown) => unknown) {
    app.post(path, async (c) => {
      const parsed = await readJsonRequest(c.req.raw, 65_536);
      if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, 400);
      try {
        const result = await handle(parsed.body);
        return jsonResponse({ ok: true, result }, 200, { "Cache-Control": "no-store" });
      } catch (err) {
        return jsonResponse({ ok: false, error: errorMessage(err) }, 400);
      }
    });
  }
  post("/api/runs/source", body => source(RunTargetSchema.parse(body)).source);
  post("/api/runs/plan", body => launcher.plan(RunDraftSchema.parse(body)));
  post("/api/runs/start", async body => {
    const { draft, token, acknowledged } = startSchema.parse(body);
    await launcher.start(draft, token, acknowledged);
    return { accepted: true };
  });
}
