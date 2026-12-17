import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { jsonResponse } from "../responses.js";

export function registerWorkflowDesignRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const { editor } = deps.services;

  app.get("/api/data-bank", () => jsonResponse({ ok: true, bank: editor.bank() }));

  app.get("/api/workflow-design/:workflow", (c) => {
    const name = c.req.param("workflow");
    if (!editor.getByName(name)) return jsonResponse({ ok: false, error: `unknown workflow '${name}'` }, 404);
    return jsonResponse({ ok: true, spec: editor.readDesign(name) });
  });

  app.post("/api/workflow-design/:workflow", async (c) => {
    const name = c.req.param("workflow");
    if (!editor.getByName(name)) return jsonResponse({ ok: false, error: `unknown workflow '${name}'` }, 404);
    const body: unknown = await c.req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse({ ok: false, error: "request body must be a JSON object" }, 400);
    }

    const stamped = { ...body, workflow: name, generatedAt: new Date().toISOString() };
    const parsed = editor.schema.safeParse(stamped);
    if (!parsed.success) return jsonResponse({ ok: false, error: parsed.error.issues }, 400);
    try {
      const { jsonPath, mdPath } = editor.writeDesign(name, parsed.data);
      return jsonResponse({ ok: true, jsonPath, mdPath });
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err) }, 400);
    }
  });

  app.delete("/api/workflow-design/:workflow", (c) => {
    const name = c.req.param("workflow");
    return jsonResponse({ ok: true, removed: editor.deleteDesign(name) });
  });
}
