import { existsSync, readdirSync, statSync, unlinkSync } from "fs";
import { join } from "path";

import { defaultScreenshotsDir } from "./paths.js";
import { DEFAULT_DIR, dateLocal } from "./jsonl-io.js";
import {
  logsDir,
  rowsDir,
  sessionsDir,
  parseSessionFilename,
  parseWorkflowDateFilename,
} from "./paths.js";
import { daemonsDir } from "./paths.js";

function pruneWorkflowDateDir(subdir: string, cutoffStr: string): number {
  if (!existsSync(subdir)) return 0;
  let deleted = 0;
  for (const f of readdirSync(subdir)) {
    const parsed = parseWorkflowDateFilename(f);
    if (parsed && parsed.date < cutoffStr) {
      unlinkSync(join(subdir, f));
      deleted++;
    }
  }
  return deleted;
}

export function cleanOldTrackerFiles(maxAgeDays: number = 30, dir: string = DEFAULT_DIR): number {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - maxAgeDays);
  const cutoffStr = dateLocal(cutoff);
  return (
    pruneWorkflowDateDir(rowsDir(dir), cutoffStr) +
    pruneWorkflowDateDir(logsDir(dir), cutoffStr)
  );
}

export function cleanOldSessionFiles(maxAgeDays: number, dir: string = DEFAULT_DIR): number {
  const sessions = sessionsDir(dir);
  if (!existsSync(sessions)) return 0;
  const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  let deleted = 0;
  let entries: string[];
  try {
    entries = readdirSync(sessions);
  } catch {
    return 0;
  }
  for (const f of entries) {
    const dateStr = parseSessionFilename(f);
    if (!dateStr) continue;
    const dateMs = Date.parse(`${dateStr}T00:00:00Z`);
    if (!Number.isFinite(dateMs) || dateMs >= cutoffMs) continue;
    try {
      unlinkSync(join(sessions, f));
      deleted += 1;
    } catch {
      continue;
    }
  }
  return deleted;
}

export function cleanOldDaemonLogs(maxAgeDays: number, dir: string = DEFAULT_DIR): number {
  const daemons = daemonsDir(dir);
  if (!existsSync(daemons)) return 0;
  const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  let deleted = 0;
  let entries: string[];
  try {
    entries = readdirSync(daemons);
  } catch {
    return 0;
  }
  for (const f of entries) {
    if (!f.endsWith(".log")) continue;
    const full = join(daemons, f);
    try {
      if (statSync(full).mtimeMs >= cutoffMs) continue;
      unlinkSync(full);
      deleted += 1;
    } catch {
      continue;
    }
  }
  return deleted;
}

export function cleanOldScreenshots(
  maxAgeDays: number = 30,
  dir: string = defaultScreenshotsDir,
): number {
  if (!existsSync(dir)) return 0;
  const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;

  let deleted = 0;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".png")) continue;

    const stripped = f.slice(0, -".png".length);
    const lastDash = stripped.lastIndexOf("-");
    if (lastDash === -1) continue;
    const tsStr = stripped.slice(lastDash + 1);
    const tsNum = Number(tsStr);
    if (!Number.isFinite(tsNum) || tsNum <= 0) continue;
    if (tsNum < cutoffMs) {
      unlinkSync(join(dir, f));
      deleted++;
    }
  }
  return deleted;
}
