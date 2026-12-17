import { log } from "../log.js";
import type { TrackerEntry } from "../jsonl.js";
import type { TaskStore } from "./store.js";

export interface ProjectedRun {
  workflow: string;
  id: string;
  runId?: string;
  parentRunId?: string;
  status: TrackerEntry["status"];
  step?: string;
  data?: Record<string, string>;
  error?: string;
  timestamp: string;
}

export interface DependencyProjectionReader {
  getLatestRun(args: { workflow: string; itemId: string; runId?: string }): Promise<ProjectedRun | null>;
  getLatestParentRun(args: { workflow: string; itemId: string; runId?: string }): Promise<ProjectedRun | null>;
}

export function makeDependencyProjectionReader(store: TaskStore): DependencyProjectionReader {
  return {
    async getLatestRun(args) {
      return readLatestProjectedRun(store, args);
    },
    async getLatestParentRun(args) {
      return readLatestProjectedRun(store, args);
    },
  };
}

function readLatestProjectedRun(
  store: TaskStore,
  args: { workflow: string; itemId: string; runId?: string },
): ProjectedRun | null {
  const row = store.db.prepare(`
    SELECT
      workflow,
      item_id,
      run_id,
      parent_run_id,
      latest_status,
      latest_step,
      latest_data_json,
      latest_error,
      latest_tracker_ts
    FROM runs
    WHERE workflow = @workflow
      AND item_id = @itemId
      AND (@runId IS NULL OR run_id = @runId)
    ORDER BY latest_tracker_ts DESC
    LIMIT 1
  `).get({
    workflow: args.workflow,
    itemId: args.itemId,
    runId: args.runId ?? null,
  }) as {
    workflow: string;
    item_id: string;
    run_id: string | null;
    parent_run_id: string | null;
    latest_status: TrackerEntry["status"];
    latest_step: string | null;
    latest_data_json: string | null;
    latest_error: string | null;
    latest_tracker_ts: string;
  } | undefined;
  if (!row) return null;
  return {
    workflow: row.workflow,
    id: row.item_id,
    ...(row.run_id ? { runId: row.run_id } : {}),
    ...(row.parent_run_id ? { parentRunId: row.parent_run_id } : {}),
    status: row.latest_status,
    ...(row.latest_step ? { step: row.latest_step } : {}),
    data: parseStringRecord(row.latest_data_json, {
      workflow: row.workflow,
      itemId: row.item_id,
      runId: row.run_id,
    }),
    ...(row.latest_error ? { error: row.latest_error } : {}),
    timestamp: row.latest_tracker_ts,
  };
}

function parseStringRecord(
  raw: string | null,
  context?: { workflow: string; itemId: string; runId: string | null },
): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") out[key] = value;
      else if (value !== undefined && value !== null) out[key] = String(value);
    }
    return out;
  } catch (err) {
    log.warn(
      `[scheduler] failed to parse latest_data_json for ` +
        `workflow=${context?.workflow ?? "?"} item=${context?.itemId ?? "?"} ` +
        `run=${context?.runId ?? "?"}: ${String(err)}`,
    );
    return {};
  }
}
