import type { DashboardHonoDeps } from "../context.js";
import type { Hono } from "hono";

import { jsonResponse, readJsonRequest } from "../responses.js";

export function registerAiAssistRoutes(app: Hono, deps: DashboardHonoDeps): void {
  registerRecordTools(app, deps);
  registerLogTools(app, deps);
}

function registerRecordTools(app: Hono, deps: DashboardHonoDeps): void {
  app.get("/api/ai-assist/status", () => {
    return jsonResponse({ ok: true, ...deps.services.assist.status() });
  });

  app.post("/api/ai-assist/triage", async (c) => {
    try {
      const parsed = await readJsonRequest(c.req.raw, 32_768);
      if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, 400);
      const body = parsed.body as { error?: string; workflow?: string; step?: string; systemId?: string };
      if (!body.error?.trim()) return jsonResponse({ ok: false, error: "error text is required" }, 400);
      const result = await deps.services.assist.triageFailure({
        rawError: body.error,
        workflow: body.workflow,
        step: body.step,
        systemId: body.systemId,
      });
      return jsonResponse({ ok: true, result });
    } catch (err) {
      return jsonResponse({ ok: false, error: deps.services.errorMessage(err) }, 500);
    }
  });

  app.post("/api/ai-assist/sanity", async (c) => {
    try {
      const parsed = await readJsonRequest(c.req.raw, 32_768);
      if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, 400);
      const body = parsed.body as { record?: unknown; workflow?: string };
      if (!body.record || typeof body.record !== "object") {
        return jsonResponse({ ok: false, error: "record (a JSON object) is required" }, 400);
      }
      const record = flatten(body.record as Record<string, unknown>);
      const issues = await deps.services.assist.sanity(record, body.workflow);
      return jsonResponse({ ok: true, result: { issues } });
    } catch (err) {
      return jsonResponse({ ok: false, error: deps.services.errorMessage(err) }, 500);
    }
  });
}

function registerLogTools(app: Hono, deps: DashboardHonoDeps): void {
  app.post("/api/ai-assist/selector", async (c) => {
    try {
      const parsed = await readJsonRequest(c.req.raw, 65_536);
      if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, 400);
      const body = parsed.body as { snapshot?: string; intent?: string; current?: string };
      if (!body.snapshot?.trim() || !body.intent?.trim()) {
        return jsonResponse({ ok: false, error: "snapshot and intent are required" }, 400);
      }
      const candidates = await deps.services.assist.suggestSelectors({ snapshot: body.snapshot, intent: body.intent, current: body.current });
      return jsonResponse({ ok: true, result: { candidates } });
    } catch (err) {
      return jsonResponse({ ok: false, error: deps.services.errorMessage(err) }, 500);
    }
  });

  app.post("/api/ai-assist/summarize", async (c) => {
    try {
      const parsed = await readJsonRequest(c.req.raw, 65_536);
      if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, 400);
      const body = parsed.body as { logText?: string; workflow?: string };
      if (!body.logText?.trim()) return jsonResponse({ ok: false, error: "logText is required" }, 400);
      const result = await deps.services.assist.summarizeRun({ logText: body.logText, workflow: body.workflow });
      return jsonResponse({ ok: true, result });
    } catch (err) {
      return jsonResponse({ ok: false, error: deps.services.errorMessage(err) }, 500);
    }
  });
}

type CheckableRecord = Parameters<DashboardHonoDeps["services"]["assist"]["sanity"]>[0];

function flatten(obj: Record<string, unknown>, prefix = ""): CheckableRecord {
  const out: CheckableRecord = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v != null && typeof v === "object" && !Array.isArray(v)) {
      Object.assign(out, flatten(v as Record<string, unknown>, key));
    } else if (v == null) {
      out[key] = null;
    } else if (typeof v === "string") {
      out[key] = v;
    } else if (
      typeof v === "number" || typeof v === "boolean" ||
      typeof v === "bigint" || typeof v === "symbol"
    ) {
      out[key] = String(v);
    }
  }
  return out;
}
