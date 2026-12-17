import { join } from "node:path";

export const ROWS_SUBDIR = "rows";
export const LOGS_SUBDIR = "logs";
export const SESSIONS_SUBDIR = "sessions";
export const RUNTIME_SUBDIR = "runtime";
export const SCREENSHOTS_SUBDIR = "screenshots";
export const SHAREPOINT_SUBDIR = "sharepoint";
export const ROSTERS_SUBDIR = "rosters";
export const E2E_GATES_SUBDIR = "e2e-gates";
export const CAPTURES_SUBDIR = "captures";
export const UPLOADS_SUBDIR = "uploads";
export const DELETIONS_SUBDIR = "deletions";
export const BLOBS_SUBDIR = "blobs";

export function rowsDir(dir: string): string {
  return join(dir, ROWS_SUBDIR);
}

export function logsDir(dir: string): string {
  return join(dir, LOGS_SUBDIR);
}

export function sessionsDir(dir: string): string {
  return join(dir, SESSIONS_SUBDIR);
}

export function runtimeDir(dir: string): string {
  return join(dir, RUNTIME_SUBDIR);
}

export const DEFAULT_CACHE_DIR = runtimeDir(process.env.HRAUTO_TRACKER_DIR ?? ".tracker");

export function blobsDir(dir: string): string {
  return join(dir, BLOBS_SUBDIR);
}

export function blobFilePath(dir: string, sha256: string): string {
  return join(blobsDir(dir), sha256.slice(0, 2), sha256);
}

export function screenshotsDir(dir: string): string {
  return join(dir, SCREENSHOTS_SUBDIR);
}

export function sharepointDir(dir: string): string {
  return join(dir, SHAREPOINT_SUBDIR);
}

export function rostersDir(dir: string): string {
  return join(dir, ROSTERS_SUBDIR);
}

export function e2eGatesDir(dir: string): string {
  return join(dir, E2E_GATES_SUBDIR);
}

export function capturesDir(dir: string): string {
  return join(dir, CAPTURES_SUBDIR);
}

export function uploadsDir(dir: string): string {
  return join(dir, UPLOADS_SUBDIR);
}

export function deletionsDir(dir: string): string {
  return join(dir, DELETIONS_SUBDIR);
}

export function deletionFilePath(date: string, dir: string): string {
  return join(deletionsDir(dir), `${date}.jsonl`);
}

export function compactionRuntimeDir(dir: string): string {
  return join(runtimeDir(dir), "compaction");
}

export function compactionJournalFile(dir: string): string {
  return join(compactionRuntimeDir(dir), "journal.json");
}

export function compactionPendingFile(dir: string): string {
  return join(compactionRuntimeDir(dir), "pending.jsonl");
}

export function compactionLockFile(dir: string): string {
  return join(compactionRuntimeDir(dir), "compaction.lock");
}

export function compactionArchiveFile(
  dir: string,
  generation: number,
  kind: "rows" | "logs" | "sessions",
  filename: string,
): string {
  return join(dir, "archive", `generation-${generation}`, kind, filename);
}

export function operatorSettingsFile(repoRoot: string): string {
  return join(repoRoot, "config", "settings.json");
}

export function operatorSettingsBackupFile(repoRoot: string): string {
  return join(repoRoot, "config", "settings.json.bak");
}

export function workflowPresentationDir(repoRoot: string): string {
  return join(repoRoot, "config", "workflow-presentation");
}

export function workflowPresentationFile(repoRoot: string, workflow: string): string {
  return join(workflowPresentationDir(repoRoot), `${workflow}.json`);
}

export function workflowDesignDir(repoRoot: string): string {
  return join(repoRoot, "config", "workflow-design");
}

export function workflowDesignFile(repoRoot: string, workflow: string): string {
  return join(workflowDesignDir(repoRoot), `${workflow}.json`);
}

export function dataBankIndexFile(repoRoot: string): string {
  return join(workflowDesignDir(repoRoot), "data-bank", "index.json");
}

export function workflowDesignBriefFile(repoRoot: string, workflow: string): string {
  return join(workflowDesignDir(repoRoot), `${workflow}.md`);
}

export function e2eGateHoldPath(workflow: string, step: string | undefined, dir: string): string {
  return join(e2eGatesDir(dir), step ? `${workflow}--${step}.hold` : `${workflow}.hold`);
}

export function e2eGateFailPath(workflow: string, step: string, dir: string): string {
  return join(e2eGatesDir(dir), `${workflow}--fail-at--${step}.fail`);
}

export function rowFilePath(workflow: string, date: string, dir: string): string {
  return join(rowsDir(dir), `${workflow}-${date}.jsonl`);
}

export function logFilePath(workflow: string, date: string, dir: string): string {
  return join(logsDir(dir), `${workflow}-${date}.jsonl`);
}

export function sessionFilePath(date: string, dir: string): string {
  return join(sessionsDir(dir), `${date}.jsonl`);
}

export function runtimeFilePath(name: string, dir: string): string {
  return join(runtimeDir(dir), name);
}

const WORKFLOW_DATE_RE = /^(.+)-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const DATE_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

export function parseWorkflowDateFilename(
  name: string,
): { workflow: string; date: string } | null {
  const m = name.match(WORKFLOW_DATE_RE);
  if (!m) return null;
  return { workflow: m[1], date: m[2] };
}

export function parseSessionFilename(name: string): string | null {
  const m = name.match(DATE_FILE_RE);
  return m ? m[1] : null;
}

export function trackerKindForPath(path: string): "tracker" | "log" | "session" {
  const segments = path.split(/[\\/]/);
  const parent = segments[segments.length - 2];
  if (parent === LOGS_SUBDIR) return "log";
  if (parent === SESSIONS_SUBDIR) return "session";
  return "tracker";
}

export function duoCheckFile(dir: string): string {
  return join(dir, RUNTIME_SUBDIR, "duo-check.json");
}

export function notificationDbFile(dir: string): string {
  return join(dir, "notifications.db");
}

export const defaultScreenshotsDir = screenshotsDir(process.env.HRAUTO_TRACKER_DIR ?? ".tracker");

export function daemonsDir(trackerDir?: string): string {
  return trackerDir ? join(trackerDir, "daemons") : ".tracker/daemons";
}
