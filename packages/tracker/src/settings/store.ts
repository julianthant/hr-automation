import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { desktopPaths } from "@hr-automation/platform/paths";

import { trackerWarn } from "../log-sink.js";
import {
  mergeOperatorSettings,
  type OperatorSettings,
  type OperatorSettingsOverride,
} from "@hr-automation/domain/settings/types";
import { writeFileAtomic, unlinkFileDurable } from "../fs-atomic.js";
import { operatorSettingsBackupFile, operatorSettingsFile } from "../paths.js";
import { OperatorSettingsOverrideSchema } from "./schema.js";

function defaultRepoRoot(): string {
  if (process.env.HRAUTO_DESKTOP_DATA) return desktopPaths(process.env.HRAUTO_DESKTOP_DATA).profile;
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
}

export type OperatorSettingsFileState =
  | { state: "missing" }
  | { state: "valid"; override: OperatorSettingsOverride }
  | { state: "fault"; error: string; backupAvailable: boolean };

export class OperatorSettingsFaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OperatorSettingsFaultError";
  }
}

function parseSettingsFile(file: string):
  | { ok: true; override: OperatorSettingsOverride }
  | { ok: false; error: string } {
  try {
    const parsed = OperatorSettingsOverrideSchema.safeParse(
      JSON.parse(readFileSync(file, "utf8")),
    );
    if (!parsed.success) {
      const summary = parsed.error.issues
        .map((issue) => issue.path.join(".") || "settings")
        .join("; ");
      return { ok: false, error: `Operator settings failed validation (${summary})` };
    }
    return { ok: true, override: parsed.data };
  } catch {
    return { ok: false, error: "Operator settings could not be read. Check settings.json permissions and JSON syntax." };
  }
}

function validBackup(repoRoot: string): OperatorSettingsOverride | null {
  const file = operatorSettingsBackupFile(repoRoot);
  if (!existsSync(file)) return null;
  const parsed = parseSettingsFile(file);
  return parsed.ok ? parsed.override : null;
}

export function readOperatorSettingsFileState(
  repoRoot: string = defaultRepoRoot(),
): OperatorSettingsFileState {
  const file = operatorSettingsFile(repoRoot);
  if (!existsSync(file)) return { state: "missing" };
  const parsed = parseSettingsFile(file);
  if (parsed.ok) return { state: "valid", override: parsed.override };
  return {
    state: "fault",
    error: parsed.error,
    backupAvailable: validBackup(repoRoot) !== null,
  };
}

export function readOperatorSettingsOverride(
  repoRoot: string = defaultRepoRoot(),
): OperatorSettingsOverride | null {
  const state = readOperatorSettingsFileState(repoRoot);
  if (state.state === "missing") return null;
  if (state.state === "valid") return state.override;
  throw new OperatorSettingsFaultError(`Configuration fault: ${state.error}`);
}

export function writeOperatorSettings(
  repoRoot: string,
  override: OperatorSettingsOverride,
): OperatorSettingsOverride {
  const validated = OperatorSettingsOverrideSchema.parse(override);
  mkdirSync(join(repoRoot, "config"), { recursive: true });
  const current = readOperatorSettingsFileState(repoRoot);
  if (current.state === "valid") {
    writeFileAtomic(
      operatorSettingsBackupFile(repoRoot),
      `${JSON.stringify(current.override, null, 2)}\n`,
    );
  }
  writeFileAtomic(
    operatorSettingsFile(repoRoot),
    `${JSON.stringify(validated, null, 2)}\n`,
  );
  invalidateOperatorSettingsCache();
  return validated;
}

export function recoverOperatorSettingsBackup(
  repoRoot: string,
): OperatorSettingsOverride {
  const backup = validBackup(repoRoot);
  if (!backup) {
    throw new OperatorSettingsFaultError("No valid operator settings backup is available");
  }
  mkdirSync(join(repoRoot, "config"), { recursive: true });
  writeFileAtomic(
    operatorSettingsFile(repoRoot),
    `${JSON.stringify(backup, null, 2)}\n`,
  );
  invalidateOperatorSettingsCache();
  return backup;
}

export function deleteOperatorSettings(repoRoot: string): boolean {
  const file = operatorSettingsFile(repoRoot);
  if (!existsSync(file)) return false;
  unlinkFileDurable(file);
  invalidateOperatorSettingsCache();
  return true;
}

let cachedOverride: OperatorSettingsOverride | null | undefined;
let cacheLoaded = false;

function overrideCached(): OperatorSettingsOverride | null {
  if (!cacheLoaded) {
    const state = readOperatorSettingsFileState();
    if (state.state === "fault") {

      trackerWarn(`operator settings configuration fault (${state.error})`);
      cachedOverride = null;
    } else {
      cachedOverride = state.state === "valid" ? state.override : null;
    }
    cacheLoaded = true;
  }
  return cachedOverride ?? null;
}

export function invalidateOperatorSettingsCache(): void {
  cacheLoaded = false;
  cachedOverride = undefined;
}

export function loadMergedOperatorSettings(): OperatorSettings {
  return mergeOperatorSettings(overrideCached());
}

const numStr = (n: number | undefined): string | undefined =>
  n === undefined ? undefined : String(n);
const boolStr = (b: boolean | undefined): string | undefined =>
  b === undefined ? undefined : b ? "1" : "0";

function applyOcrSettings(override: OperatorSettingsOverride, setIfUnset: (key: string, value?: string) => void) {
  const ocr = override.ocr;
  if (ocr) {
    setIfUnset("OCR_SECOND_OPINION_MAX", numStr(ocr.secondOpinionMax));
    setIfUnset("OCR_PAGE_MAX_WAIT_MS", numStr(ocr.pageMaxWaitMs));
    setIfUnset("OCR_TIER1_PATIENCE_MS", numStr(ocr.tier1PatienceMs));

    if (ocr.pageConcurrency !== undefined && ocr.pageConcurrency > 0) {
      setIfUnset("OCR_PAGE_CONCURRENCY", numStr(ocr.pageConcurrency));
    }
    setIfUnset("OCR_DISAMBIG_CONCURRENCY", numStr(ocr.disambigConcurrency));
    setIfUnset("OCR_SUGGEST_CONCURRENCY", numStr(ocr.suggestConcurrency));
    setIfUnset("OCR_BACKOFF_BASE_MS", numStr(ocr.backoffBaseMs));
    setIfUnset("OCR_BACKOFF_CAP_MS", numStr(ocr.backoffCapMs));
    setIfUnset("OCR_MAX_VALIDATION_RETRIES", numStr(ocr.maxValidationRetries));
  }
}

export function applyOperatorSettingsEnv(
  override: OperatorSettingsOverride,
  env: NodeJS.ProcessEnv,
): void {
  const setIfUnset = (key: string, value: string | undefined): void => {
    if (value !== undefined && env[key] === undefined) {
      env[key] = value;
    }
  };
  applyOcrSettings(override, setIfUnset);
  const perf = override.performance;
  if (perf) {
    setIfUnset("HRAUTO_NAVIGATION_RETRIES", numStr(perf.navigationRetries));
    setIfUnset(
      "HRAUTO_SEPARATION_TERMINATION_WINDOW_DAYS",
      numStr(perf.separationTerminationWindowDays),
    );
  }

  const capture = override.capture;
  if (capture) {
    setIfUnset("HRAUTO_CAPTURE_WIDTH", numStr(capture.width));
    setIfUnset("HRAUTO_CAPTURE_MAX_WIDTH", numStr(capture.maxWidth));
    setIfUnset("HRAUTO_CAPTURE_SLICE_HEIGHT", numStr(capture.sliceHeight));
    setIfUnset("HRAUTO_CAPTURE_SLICE_OVERLAP", numStr(capture.sliceOverlap));
    setIfUnset("HRAUTO_CAPTURE_MAX_SLICES", numStr(capture.maxSlices));
  }

  const browserHealth = override.browserHealth;
  if (browserHealth) {
    setIfUnset("HRAUTO_HEALTH_MONITOR_TICK_MS", numStr(browserHealth.monitorTickMs));
    setIfUnset("HRAUTO_HEALTH_MONITOR_MAX_REFRESH", numStr(browserHealth.maxAutoRefresh));
    setIfUnset("HRAUTO_HEALTH_MONITOR_MAX_REOPEN", numStr(browserHealth.maxReopen));
  }

  const concurrency = override.concurrency;
  if (concurrency) {
    setIfUnset("HRAUTO_DEFAULT_WORKERS", numStr(concurrency.defaultWorkers));
  }

  const daemon = override.daemon;
  if (daemon) {
    setIfUnset("HRAUTO_DAEMON_IDLE_MS", numStr(daemon.idleMs));
    setIfUnset("HRAUTO_DAEMON_IDLE_REPOLL_MS", numStr(daemon.idleRepollMs));
  }

  const features = override.features;
  if (features) {
    setIfUnset("DEBUG_SCREENSHOTS", boolStr(features.debugScreenshots));
    setIfUnset("HR_AUTOMATION_DUO_WEBAUTHN", boolStr(features.duoWebAuthn));
  }
}

export function applyOperatorSettingsToEnv(): void {
  const ov = overrideCached();
  if (!ov) return;
  applyOperatorSettingsEnv(ov, process.env);
}
