import { workspaceStatus } from "../../../../desktop/setup.js";
import { busy, busyMessage, checkUpdate, nativeWorkspace, registerWorkspaceRoute } from "./workspace.js";
import { validRosterUrl } from "../../../../utils/web-url.js";
import { readDuoCheck } from "../../../duo-check.js";
import { effectiveSettings } from "../../../settings/general.js";
import type { Hono } from "hono";

import type { CredentialStatus } from "../../../../domain/settings/types.js";
import { OperatorSettingsOverrideSchema } from "../../../settings/schema.js";
import {
  deleteOperatorSettings,
  readOperatorSettingsFileState,
  recoverOperatorSettingsBackup,
  writeOperatorSettings,
} from "../../../settings/store.js";
import type { DashboardHonoDeps } from "../context.js";
import { jsonResponse } from "../responses.js";

/** Presence of each `.env` credential — booleans ONLY, never the secret value. */
function credentialStatus(): CredentialStatus {
  const has = (key: string): boolean => Boolean(process.env[key]?.trim());
  return {
    ucpathUser: has("UCPATH_USER_ID"),
    ucpathPassword: has("UCPATH_PASSWORD"),
    timekeeperName: has("TIMEKEEPER_NAME"),
    onboardingRosterUrl: validRosterUrl(process.env.ONBOARDING_ROSTER_URL?.trim()),
  };
}

/**
 * `/api/settings` — read/write the operator-settings override
 * (`config/settings.json`). Mirrors the workflow-presentation routes:
 *
 *   GET    → { ok, settings (merged), override (sparse|null), credentials }
 *   POST   → validate (Zod, fail loud → 400) + persist the sparse override
 *   DELETE → revert to all defaults (remove the file)
 *
 * The response also carries read-only credential *presence* so the Settings page
 * can show which `.env` secrets are configured without ever exposing or editing
 * a password. Settings that change runtime constants take effect on the NEXT
 * daemon spawn (each daemon reads `config/settings.json` at process start); the
 * dashboard's own server reads them at boot, so a few backend constants need a
 * dashboard restart — the page surfaces that to the operator.
 */
export function registerSettingsRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const root = deps.repoRoot ?? process.cwd();

  registerWorkspaceRoute(app);
  app.get("/api/settings", () => {
    const fileState = readOperatorSettingsFileState(root);
    const override = fileState.state === "valid" ? fileState.override : null;
    return jsonResponse({
      ok: true,
      settings: fileState.state === "fault" ? null : effectiveSettings(override),
      workspace: fileState.state === "fault" ? undefined : workspaceStatus(override, nativeWorkspace),
      override,
      configuration: fileState,
      credentials: credentialStatus(),
      duoLastCheck: readDuoCheck(deps.dir),
    });
  });

  app.post("/api/settings", async (c) => {
    const parsed = OperatorSettingsOverrideSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return jsonResponse({ ok: false, error: parsed.error.issues.map(({ code, path }) => ({ code, path, message: "Invalid setting" })) }, 400);
    }
    try {
      const error = checkUpdate(deps, parsed.data, c.req.header("x-workspace-proof"));
      if (error) return jsonResponse({ ok: false, error }, 400);
      const validated = writeOperatorSettings(root, parsed.data);
      return jsonResponse({ ok: true, override: validated, settings: effectiveSettings(validated) });
    } catch {
      return jsonResponse({ ok: false, error: "Could not update settings.json. Check profile permissions." }, 400);
    }
  });

  app.delete("/api/settings", () => {
    try {
      if (busy(deps)) return jsonResponse({ ok: false, error: busyMessage }, 409);
      const reverted = deleteOperatorSettings(root);
      return jsonResponse({ ok: true, reverted, settings: effectiveSettings(null) });
    } catch {
      return jsonResponse({ ok: false, error: "Could not update settings.json. Check profile permissions." }, 400);
    }
  });

  app.post("/api/settings/recover", () => {
    try {
      if (busy(deps)) return jsonResponse({ ok: false, error: busyMessage }, 409);
      const recovered = recoverOperatorSettingsBackup(root);
      return jsonResponse({
        ok: true,
        settings: effectiveSettings(recovered),
        override: recovered,
        configuration: { state: "valid", override: recovered },
      });
    } catch {
      return jsonResponse({ ok: false, error: "Could not restore settings.json. Check the backup and permissions." }, 409);
    }
  });
}
