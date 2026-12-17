import type { Hono } from "hono";
import { z } from "zod";
import type { DashboardHonoDeps } from "../context.js";
import { jsonResponse, readJsonRequest } from "../responses.js";

const command = z.union([
  z.strictObject({ action: z.literal("open") }),
  z.strictObject({
    action: z.literal("export"),
    filename: z.string().regex(/^[a-z0-9_-]{1,160}(?:-logs\.txt|\.json)$/i),
    content: z.string().min(1),
  }),
]);

export function registerWorkspaceRoute(app: Hono, { services: { settings } }: DashboardHonoDeps) {
  app.post("/api/workspace", async c => {
    if (!settings.desktop) return jsonResponse({ ok: false }, 404);
    const input = await readJsonRequest(c.req.raw, 16 * 1024 * 1024);
    const parsed = command.safeParse(input.ok && input.body);
    if (!parsed.success) return jsonResponse({ ok: false, error: "Invalid workspace request." }, 400);
    const request = parsed.data;
    try {
      const { ticket, filename } = settings.open(request);
      return jsonResponse({ ok: true, ticket, filename });
    } catch {
      return jsonResponse({ ok: false, error: settings.unavailable }, 400);
    }
  });
}
