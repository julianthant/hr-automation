import type { Database } from "@hr-automation/platform/sqlite";
import type { LogEntryRow, RunEventRow } from "../types.js";
import { dateLocal, type TrackerEntry } from "../../jsonl-io.js";
import { log } from "../../log.js";
import { isTrackerStatus, readStmts } from "./statements.js";

export const TERMINAL_STATUSES: ReadonlySet<TrackerEntry["status"]> = new Set([
  "done",
  "failed",
  "skipped",
]);

export function dateCanHaveContinuation(date: string, today: string = dateLocal()): boolean {
  return date < today;
}

export function openRunIdsFromEvents(rows: Array<{ run_id: string; status: string }>): string[] {
  const latestStatusByRun = new Map<string, string>();
  for (const row of rows) latestStatusByRun.set(row.run_id, row.status);
  const open: string[] = [];
  for (const [runId, status] of latestStatusByRun) {
    if (!TERMINAL_STATUSES.has(status as TrackerEntry["status"])) open.push(runId);
  }
  return open;
}

export interface CrossMidnightEventRow {
  id: number;
  workflow: string;
  event_ts: string;
  item_id: string;
  run_id: string;
  parent_run_id: string | null;
  status: TrackerEntry["status"];
  step: string | null;
  data_json: string | null;
  typed_data_json: string | null;
  input_json: string | null;
  error: string | null;
  first_log_ts: string | null;
  last_log_ts: string | null;
  last_log_message: string | null;
  run_ordinal: number;
  screenshot_count: number;
  first_any_ts: string;
  first_work_ts: string | null;
  latest_tracker_ts: string;
}
type RawCrossMidnightEventRow = Omit<CrossMidnightEventRow, "status"> & { status: unknown };

export function selectCrossMidnightEventRowsWithRuns(
  db: Database,
  args: { workflow: string; date: string; openRunIds: string[]; today?: string },
): CrossMidnightEventRow[] {
  const today = args.today ?? dateLocal();
  if (!dateCanHaveContinuation(args.date, today) || args.openRunIds.length === 0) return [];
  const raw = readStmts(db).selectRunEventsWithRunsAfterDateForRuns.all({
    workflow: args.workflow,
    date: args.date,
    today,
    runIds: JSON.stringify(args.openRunIds),
  }) as RawCrossMidnightEventRow[];
  const out: CrossMidnightEventRow[] = [];
  for (const row of raw) {
    if (isTrackerStatus(row.status)) {
      out.push({ ...row, status: row.status });
    } else {
      log.warn(
        `[queries] selectCrossMidnightEventRowsWithRuns: dropping continuation row with unknown status workflow=${row.workflow} itemId=${row.item_id} runId=${row.run_id} status=${String(row.status)}`,
      );
    }
  }
  return out;
}

export function selectCrossMidnightRunEventRows(
  db: Database,
  args: { workflow: string; date: string; openRunIds: string[]; today?: string },
): RunEventRow[] {
  const today = args.today ?? dateLocal();
  if (!dateCanHaveContinuation(args.date, today) || args.openRunIds.length === 0) return [];
  return readStmts(db).selectRunEventsAfterDateForRuns.all({
    workflow: args.workflow,
    date: args.date,
    today,
    runIds: JSON.stringify(args.openRunIds),
  }) as RunEventRow[];
}

export function mergeAndCap<T extends { id: number }>(
  base: T[],
  continuation: T[],
  msOf: (row: T) => number,
  limit: number,
): T[] {
  return [...base, ...continuation]
    .sort((a, b) => msOf(a) - msOf(b) || a.id - b.id)
    .slice(0, limit);
}

export function selectCrossMidnightLogRowsForRun(
  db: Database,
  args: { workflow: string; trackerDate: string; itemId: string; runId: string; today?: string },
): LogEntryRow[] {
  const today = args.today ?? dateLocal();
  if (!dateCanHaveContinuation(args.trackerDate, today)) return [];
  const statusRow = readStmts(db).selectRunLatestStatusOnDate.get({
    workflow: args.workflow,
    date: args.trackerDate,
    itemId: args.itemId,
    runId: args.runId,
  }) as { latest_status: string } | undefined;
  if (!statusRow || TERMINAL_STATUSES.has(statusRow.latest_status as TrackerEntry["status"])) {
    return [];
  }
  return readStmts(db).selectLogsAfterDateForRuns.all({
    workflow: args.workflow,
    date: args.trackerDate,
    today,
    runIds: JSON.stringify([args.runId]),
  }) as LogEntryRow[];
}
