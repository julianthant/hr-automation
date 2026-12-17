import { registerWorkspaceRoute } from "./workspace.js";
import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { jsonResponse } from "../responses.js";

export function registerSettingsRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const { settings } = deps.services;

  registerWorkspaceRoute(app, deps);
  app.get("/api/settings", () => {
    const fileState = settings.read();
    const override = fileState.state === "valid" ? fileState.override : null;
    return jsonResponse({
      ok: true,
      settings: fileState.state === "fault" ? null : settings.effectiveSettings(override),
      workspace: fileState.state === "fault" ? undefined : settings.workspace(override),
      override,
      configuration: fileState,
      credentials: settings.credentials(),
      duoLastCheck: settings.duoLastCheck(),
    });
  });

  app.post("/api/settings", async (c) => {
    const parsed = settings.schema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return jsonResponse({ ok: false, error: parsed.error.issues.map(({ code, path }) => ({ code, path, message: "Invalid setting" })) }, 400);
    }
    try {
      const error = settings.checkUpdate(parsed.data, c.req.header("x-workspace-proof"));
      if (error) return jsonResponse({ ok: false, error }, 400);
      const validated = settings.write(parsed.data);
      return jsonResponse({ ok: true, override: validated, settings: settings.effectiveSettings(validated) });
    } catch {
      return jsonResponse({ ok: false, error: "Could not update settings.json. Check profile permissions." }, 400);
    }
  });

  app.delete("/api/settings", () => {
    try {
      if (settings.busy()) return jsonResponse({ ok: false, error: settings.busyMessage }, 409);
      const reverted = settings.reset();
      return jsonResponse({ ok: true, reverted, settings: settings.effectiveSettings(null) });
    } catch {
      return jsonResponse({ ok: false, error: "Could not update settings.json. Check profile permissions." }, 400);
    }
  });

  app.post("/api/settings/recover", () => {
    try {
      if (settings.busy()) return jsonResponse({ ok: false, error: settings.busyMessage }, 409);
      const recovered = settings.recover();
      return jsonResponse({
        ok: true,
        settings: settings.effectiveSettings(recovered),
        override: recovered,
        configuration: { state: "valid", override: recovered },
      });
    } catch {
      return jsonResponse({ ok: false, error: "Could not restore settings.json. Check the backup and permissions." }, 409);
    }
  });
}
