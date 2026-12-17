import { validRosterUrl } from "@hr-automation/platform/web-url";
import { readDuoCheck } from "../duo-check.js";
import { effectiveSettings } from "../settings/general.js";

import type { CredentialStatus } from "@hr-automation/domain/settings/types";
import { OperatorSettingsOverrideSchema } from "../settings/schema.js";
import {
  deleteOperatorSettings,
  readOperatorSettingsFileState,
  recoverOperatorSettingsBackup,
  writeOperatorSettings,
} from "../settings/store.js";

import { createHmac, timingSafeEqual } from "node:crypto";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { saveOutput } from "@hr-automation/platform/output";
import { workspaceStatus, changeWorkspace, desktop, prepareFolder, unavailable, workbookConflict } from "../desktop/workspace.js";
import type { OperatorSettingsOverride } from "@hr-automation/domain/settings/types";
import { readOperatorSettingsOverride } from "../settings/store.js";

import { openStateDb } from "../state/db.js";
import type { DashboardScope } from "./scope.js";

const key = desktop && process.env.HRAUTO_PICKER_KEY;
if (desktop) delete process.env.HRAUTO_PICKER_KEY;
const nativeWorkspace = Boolean(key);

function sign(command: string, path: string) {
  if (!key) throw new Error("Use the Windows app to select a folder.");
  return createHmac("sha256", Buffer.from(key, "base64")).update(command + "|" + path).digest("base64");
}

function busy(deps: DashboardScope, downloadActive: () => boolean) {
  if (!desktop) return false;
  if (downloadActive()) return true;
  const db = openStateDb(deps.dir);
  return Boolean(db.prepare(
    "SELECT 1 FROM tasks WHERE control_state NOT IN ('done','failed','cancelled','blocked') LIMIT 1",
  ).get() || db.prepare(
    "SELECT 1 FROM runs WHERE latest_status IN ('running','pending') LIMIT 1",
  ).get());
}

const busyMessage = "Finish or cancel queued and running work before changing folders.";

function checkUpdate(deps: DashboardScope, downloadActive: () => boolean, next: OperatorSettingsOverride, proof?: string) {
  if (!desktop) return;
  const current = readOperatorSettingsOverride(deps.repoRoot)?.paths ?? {};
  const { workspaceDir, ...other } = next.paths ?? current;
  const { workspaceDir: previous, ...saved } = current;
  if (!isDeepStrictEqual(saved, other)) return "Manage explicit file overrides in the desktop profile.";
  if (workspaceDir === previous) {
    if (Object.keys(current).length) next.paths = current;
    return;
  }
  if (!workspaceDir || !proof || !key) return "Choose a folder in the Windows app.";
  const expected = Buffer.from(sign("choose", workspaceDir));
  const received = Buffer.from(proof);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return "Choose the folder again.";
  if (busy(deps, downloadActive)) return busyMessage;
  try {
    next.paths = changeWorkspace(desktop, current, workspaceDir);
  } catch (error) {
    return error instanceof Error && error.message === workbookConflict ? workbookConflict : unavailable;
  }
}

function credentialStatus(): CredentialStatus {
  const has = (key: string): boolean => Boolean(process.env[key]?.trim());
  return {
    ucpathUser: has("UCPATH_USER_ID"),
    ucpathPassword: has("UCPATH_PASSWORD"),
    timekeeperName: has("TIMEKEEPER_NAME"),
    onboardingRosterUrl: validRosterUrl(process.env.ONBOARDING_ROSTER_URL?.trim()),
  };
}

export function preferences(deps: DashboardScope, downloadActive: () => boolean) {
  const root = deps.repoRoot ?? process.cwd();
  return {
    busy: () => busy(deps, downloadActive),
    busyMessage,
    read: () => readOperatorSettingsFileState(root),
    credentials: credentialStatus,
    effectiveSettings,
    workspace: (override: OperatorSettingsOverride | null) => workspaceStatus(override, nativeWorkspace),
    duoLastCheck: () => readDuoCheck(deps.dir),
    schema: OperatorSettingsOverrideSchema,
    checkUpdate: checkUpdate.bind(null, deps, downloadActive),
    write: writeOperatorSettings.bind(null, root),
    reset: () => deleteOperatorSettings(root),
    recover: () => recoverOperatorSettingsBackup(root),
    desktop: Boolean(desktop),
    unavailable,
    open(request: { action: "open" } | { action: "export"; filename: string; content: string }) {
      const dir = prepareFolder(request.action === "export" ? "downloadsDir" : undefined);
      const filename = request.action === "export" ? basename(saveOutput(join(dir, request.filename), request.content, true)) : undefined;
      const ticket = key ? "open|" + sign("open", dir) + "|" + dir : undefined;
      return { ticket, filename };
    },
  };
}
