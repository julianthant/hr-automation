import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { jsonResponse } from "../responses.js";

const SAMPLE_DATA: Record<string, string> = {
  queueRowKind: "person",
  name: "Alex Example",
  emplId: "10012345",
  email: "alex@example.invalid",
  pdfOriginalName: "oath-of-allegiance.pdf",
  label: "Onboarding Roster",
  __traceId: "ob-143012-a3f1",
  traceId: "ob-143012-a3f1",
  code: "ob",
  HHMMSS: "143012",
  runId4: "a3f1",
};

export function registerWorkflowPresentationRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const { editor } = deps.services;

  app.get("/api/workflow-presentation", () => {
    const workflows = editor.getAll().map((m) => ({
      name: m.name,
      label: editor.metadata(m).label,
      hasOverride: editor.readOverride(m.name) !== null,
    }));
    return jsonResponse({ ok: true, workflows });
  });

  app.get("/api/workflow-presentation/:workflow", (c) => {
    const name = c.req.param("workflow");
    const meta = editor.getByName(name);
    if (!meta) return jsonResponse({ ok: false, error: `unknown workflow '${name}'` }, 404);
    return jsonResponse({
      ok: true,
      base: meta,
      effective: editor.metadata(meta),
      override: editor.readOverride(name),
      schemeLibrary: editor.schemes,
    });
  });

  app.post("/api/workflow-presentation/:workflow/preview", async (c) => {
    const name = c.req.param("workflow");
    const meta = editor.getByName(name);
    if (!meta) return jsonResponse({ ok: false, error: `unknown workflow '${name}'` }, 404);
    const parsed = editor.overrideSchema.safeParse(await c.req.json());
    if (!parsed.success) return jsonResponse({ ok: false, error: parsed.error.issues }, 400);
    return jsonResponse({ ok: true, ...editor.preview(meta, parsed.data, SAMPLE_DATA) });
  });

  app.post("/api/workflow-presentation/:workflow", async (c) => {
    const name = c.req.param("workflow");
    if (!editor.getByName(name)) return jsonResponse({ ok: false, error: `unknown workflow '${name}'` }, 404);
    const parsed = editor.overrideSchema.safeParse(await c.req.json());
    if (!parsed.success) return jsonResponse({ ok: false, error: parsed.error.issues }, 400);
    try {
      editor.writeOverride(name, parsed.data);
      return jsonResponse({ ok: true });
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err) }, 400);
    }
  });

  app.delete("/api/workflow-presentation/:workflow", (c) => {
    const name = c.req.param("workflow");
    return jsonResponse({ ok: true, reverted: editor.deleteOverride(name) });
  });
}
