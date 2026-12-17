import type { Database } from "@hr-automation/platform/sqlite";
import { log } from "../../log.js";
import { isTrackerStatus, parseJsonObject, readStmts } from "./statements.js";

export interface PriorEntriesByKeyOpts {
  workflow: string;

  keyField: string;

  keyValue: string;

  excludeId?: string;

  cutoffDate: string;
}

export interface PriorEntrySummaryRow {
  id: string;
  runId: string | null;
  status: string;
  step: string | null;
  timestamp: string;
  date: string;
  data: Record<string, unknown>;
}

export function queryPriorEntriesByKey(
  db: Database,
  opts: PriorEntriesByKeyOpts,
): PriorEntrySummaryRow[] {

  const rows = readStmts(db).selectPriorEntriesByKey.all({
    workflow: opts.workflow,
    cutoff: opts.cutoffDate,
    key: opts.keyField,
    value: opts.keyValue,
  }) as Array<{
    item_id: string;
    latest_run_id: string | null;
    latest_status: string;
    latest_step: string | null;
    latest_ts: string;
    tracker_date: string;
    latest_data_json: string | null;
  }>;

  const latestById = new Map<string, typeof rows[0]>();
  for (const row of rows) {
    if (opts.excludeId && row.item_id === opts.excludeId) continue;
    if (!isTrackerStatus(row.latest_status)) {
      log.warn(
        `[queries] queryPriorEntriesByKey: dropping item row with unknown status workflow=${opts.workflow} itemId=${row.item_id} status=${row.latest_status}`,
      );
      continue;
    }
    if (!latestById.has(row.item_id)) {

      latestById.set(row.item_id, row);
    }
  }

  return [...latestById.values()].map((row) => ({
    id: row.item_id,
    runId: row.latest_run_id,
    status: row.latest_status,
    step: row.latest_step,
    timestamp: row.latest_ts,
    date: row.tracker_date,
    data: parseJsonObject(row.latest_data_json, {}),
  }));
}
