import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readOfflineSnapshot, type Database } from "@hr-automation/platform/sqlite";
import { isDeletionManifest } from "@hr-automation/tracker/deletions/types";
import { getRunIdOr, isTrackerEntry } from "@hr-automation/tracker/jsonl-core";
import {
  compactionJournalFile, compactionLockFile, compactionPendingFile, deletionsDir, parseWorkflowDateFilename, rowsDir,
} from "@hr-automation/tracker/paths";
import { LATEST_SCHEMA_VERSION } from "@hr-automation/tracker/state/schema";
import { inspect, requireProfile } from "@hr-automation/platform/profile";

const busy = "Tracker is active or unresolved. Finish work, quit both apps and workers and verify a clean SQLite shutdown.";
const invalid = "Invalid or unsupported tracker. Verify the source schema, history and deletion records.";

export function digest(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

export function names(folder: string) {
  return inspect(folder, "directory") ? readdirSync(folder).sort() : [];
}

export function checkIdle(tracker: string, bytes: number) {
  const files = names(tracker);
  requireProfile(!files.some(name => /^(state\.db-|.*\.lock)|\.jsonl$/i.test(name)), busy);
  for (const path of [compactionLockFile(tracker), compactionJournalFile(tracker), compactionPendingFile(tracker)]) {
    requireProfile(!inspect(path, "file"), busy);
  }
  for (const folder of ["daemons", "sessions", "logs", "runtime", "rows", "deletions"]) {
    requireProfile(!names(join(tracker, folder)).some(name => /\.lock(?:\.|$)|\.pid$/i.test(name)), busy);
  }
  requireProfile(inspect(join(tracker, "state.db"), "file") === (bytes > 0), busy);
}

function checkDatabase(db: Database) {
  const schema = db.prepare("SELECT version FROM schema_version WHERE id = 1").get() as { version: number };
  requireProfile(schema?.version === LATEST_SCHEMA_VERSION, invalid);
  for (const query of [
    "workers WHERE status NOT IN ('dead','stopped','stale')",
    "browser_processes WHERE status NOT IN ('terminated','lost')",
    "worker_commands WHERE state NOT IN ('completed','failed','cancelled')",
    "tasks WHERE control_state IS NULL OR control_state NOT IN ('done','failed','cancelled','blocked')",
    "task_attempts WHERE control_state IS NULL OR control_state NOT IN ('done','failed','cancelled')",
    "task_dependencies WHERE status='pending'",
    "ocr_approvals WHERE state NOT IN ('approved','failed') OR (state='approved' AND presented_at IS NULL)",
    "runs WHERE latest_status NOT IN ('done','failed','skipped','cancelled')",
  ]) requireProfile(!db.prepare("SELECT 1 FROM " + query + " LIMIT 1").get(), busy);
}

interface Run {
  workflow: string;
  id: string;
  runId: string;
  timestamp: string;
  status: string;
}

function identity(row: Pick<Run, "workflow" | "id" | "runId">) {
  return digest(JSON.stringify([row.workflow, row.id, row.runId]));
}

function lines(folder: string, inputs: string[], visit: (name: string, value: unknown) => void) {
  for (const name of names(folder)) {
    const file = join(folder, name);
    requireProfile(name.endsWith(".jsonl") && inspect(file, "file"), invalid);
    const bytes = readFileSync(file);
    inputs.push(digest(name), digest(bytes));
    for (const line of new TextDecoder("utf8", { fatal: true }).decode(bytes).split(/\r?\n/)) {
      if (line) visit(name, JSON.parse(line));
    }
  }
}

function readRows(tracker: string, inputs: string[], deleted: Set<string>) {
  const runs = new Map<string, Run>();
  lines(deletionsDir(tracker), inputs, (_, value) => {
    requireProfile(isDeletionManifest(value), invalid);
    for (const { workflow, itemId, runId } of value.targets) deleted.add(identity({ workflow, id: itemId, runId }));
  });
  lines(rowsDir(tracker), inputs, (name, value) => {
    const file = parseWorkflowDateFilename(name);
    requireProfile(isTrackerEntry(value) && file?.workflow === value.workflow, invalid);
    const { workflow, id, timestamp, status } = value;
    const row = { workflow, id, timestamp, status, runId: getRunIdOr(value) };
    runs.set(identity(row), row);
  });
  return runs;
}

function databaseRuns(db: Database, runs: Map<string, Run>, deleted: Set<string>) {
  checkDatabase(db);
  for (const item of db.prepare(
    "SELECT workflow,item_id AS id,run_id AS runId FROM deletion_tombstones UNION SELECT workflow,item_id,run_id FROM runs WHERE deleted_at IS NOT NULL",
  ).iterate()) deleted.add(identity(item as Run));
  for (const query of [
    "SELECT workflow,item_id AS id,run_id AS runId,latest_tracker_ts AS timestamp,latest_status AS status FROM runs",
    "SELECT workflow,item_id AS id,coalesce(run_id,id) AS runId,updated_at AS timestamp,control_state AS status FROM tasks",
  ]) {
    for (const item of db.prepare(query).iterate()) {
      const row = item as Run;
      const key = identity(row);
      if (!runs.has(key)) runs.set(key, row);
    }
  }
}

function archive(row: Run) {
  const { workflow, id, runId, timestamp, status } = row;
  requireProfile(["done", "failed", "skipped", "cancelled", "blocked"].includes(status), busy);
  requireProfile(typeof workflow === "string" && /^[a-z][a-z0-9-]{0,79}$/.test(workflow) &&
    typeof timestamp === "string" && Number.isFinite(Date.parse(timestamp)) && typeof id === "string" &&
    typeof runId === "string" && id && runId, invalid);
  return JSON.stringify({
    workflow, status, timestamp: new Date(timestamp).toISOString(), itemHash: digest(id),
    run: /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(runId) ? runId : digest(runId),
  }) + "\n";
}

export function readHistory(tracker: string, database: Buffer, inputs: string[]) {
  checkIdle(tracker, database.length);
  const deleted = new Set<string>();
  const runs = readRows(tracker, inputs, deleted);
  if (database.length) readOfflineSnapshot(database, db => databaseRuns(db, runs, deleted));
  const history = [];
  for (const [key, row] of runs) {
    const line = archive(row);
    if (!deleted.has(key)) history.push(line);
  }
  return history.sort();
}
