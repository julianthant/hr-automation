import type { Database } from "@hr-automation/platform/sqlite";
import type { TrackerEntry, TypedValue } from "../../jsonl-io.js";
import { log } from "../../log.js";

export function parseJsonObject<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch (err) {

    log.warn(
      `[queries] parseJsonObject: dropping unparseable JSON (${err instanceof Error ? err.message : String(err)}) ` +
        `— this masks corrupted row data as empty; raw=${raw.slice(0, 200)}`,
    );
    return fallback;
  }
}

const TRACKER_STATUSES = new Set<TrackerEntry["status"]>(["pending", "running", "done", "failed", "skipped"]);
const TYPED_VALUE_TYPES = new Set<TypedValue["type"]>(["string", "number", "boolean", "date", "null"]);

export function isTrackerStatus(value: unknown): value is TrackerEntry["status"] {
  return typeof value === "string" && TRACKER_STATUSES.has(value as TrackerEntry["status"]);
}

function isTypedValue(value: unknown): value is TypedValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const typed = value as { type?: unknown; value?: unknown };
  if (typeof typed.type !== "string" || !TYPED_VALUE_TYPES.has(typed.type as TypedValue["type"])) {
    return false;
  }
  if (typed.type === "null") return typed.value === "";
  return typeof typed.value === "string";
}

function validateTypedDataMap(
  raw: unknown,
  ctx: { mapper: string; rowId: string | number; sourcePath?: string | null; sourceLine?: number | null },
): Record<string, TypedValue> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    log.warn(
      `[queries] ${ctx.mapper}: dropping non-object typed_data_json for row=${ctx.rowId}` +
        `${ctx.sourcePath ? ` source=${ctx.sourcePath}:${ctx.sourceLine ?? "?"}` : ""} payload=${JSON.stringify(raw)}`,
    );
    return undefined;
  }

  const out: Record<string, TypedValue> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isTypedValue(value)) {
      out[key] = value;
    } else {
      log.warn(
        `[queries] ${ctx.mapper}: dropping non-TypedValue entry for row=${ctx.rowId} key=${key}` +
          `${ctx.sourcePath ? ` source=${ctx.sourcePath}:${ctx.sourceLine ?? "?"}` : ""} payload=${JSON.stringify(value)}`,
      );
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function parseTypedDataJson(
  raw: string | null | undefined,
  ctx: { mapper: string; rowId: string | number; sourcePath?: string | null; sourceLine?: number | null },
): Record<string, TypedValue> | undefined {
  if (!raw) return undefined;
  try {
    return validateTypedDataMap(JSON.parse(raw) as unknown, ctx);
  } catch (err) {
    log.warn(
      `[queries] ${ctx.mapper}: failed to parse typed_data_json for row=${ctx.rowId}` +
        `${ctx.sourcePath ? ` source=${ctx.sourcePath}:${ctx.sourceLine ?? "?"}` : ""}: ${(err as Error).message}`,
    );
    return undefined;
  }
}

interface CachedReadStatements {
  selectSchemaVersion: ReturnType<Database["prepare"]>;
  countProjectionSources: ReturnType<Database["prepare"]>;
  countRunEvents: ReturnType<Database["prepare"]>;
  countLogs: ReturnType<Database["prepare"]>;
  countSessionEvents: ReturnType<Database["prepare"]>;
  selectLogsForRun: ReturnType<Database["prepare"]>;
  selectRunEventsForRunWithItem: ReturnType<Database["prepare"]>;
  selectRunEventsForRunNoItem: ReturnType<Database["prepare"]>;
  selectRunEventsWithRunsForDate: ReturnType<Database["prepare"]>;
  selectRunEventsWithRunsAfterDateForRuns: ReturnType<Database["prepare"]>;
  selectRunEventsAfterDateForRuns: ReturnType<Database["prepare"]>;
  selectLogsAfterDateForRuns: ReturnType<Database["prepare"]>;
  selectRunLatestStatusOnDate: ReturnType<Database["prepare"]>;
  selectDistinctWorkflowsForDate: ReturnType<Database["prepare"]>;
  selectWfCountRowsForDate: ReturnType<Database["prepare"]>;
  selectAllLatestRowsForDate: ReturnType<Database["prepare"]>;
  selectRunsForItem: ReturnType<Database["prepare"]>;
  selectRunHistoryForItem: ReturnType<Database["prepare"]>;
  selectSessionEventsByRunId: ReturnType<Database["prepare"]>;
  selectSessionEventsByRunIdAndInstance: ReturnType<Database["prepare"]>;
  selectPriorEntriesByKey: ReturnType<Database["prepare"]>;
  selectResolvedEmplIds: ReturnType<Database["prepare"]>;
  selectRunEventsByParentRunId: ReturnType<Database["prepare"]>;
}

const readStmtCache = new WeakMap<Database, CachedReadStatements>();

function healthAndLogs(db: Database) {
  return {
    selectSchemaVersion: db.prepare(
      "SELECT version FROM schema_version WHERE id = 1",
    ),
    countProjectionSources: db.prepare(
      "SELECT COUNT(*) AS n FROM projection_sources",
    ),
    countRunEvents: db.prepare(
      "SELECT COUNT(*) AS n FROM run_events",
    ),
    countLogs: db.prepare(
      "SELECT COUNT(*) AS n FROM logs",
    ),
    countSessionEvents: db.prepare(
      "SELECT COUNT(*) AS n FROM session_events",
    ),
    selectLogsForRun: db.prepare(`
      SELECT *
      FROM logs
      WHERE workflow = @workflow
        AND tracker_date = @trackerDate
        AND item_id = @itemId
        AND run_id = @runId
        AND NOT EXISTS (
          SELECT 1 FROM deletion_tombstones dt
          WHERE dt.workflow = logs.workflow AND dt.tracker_date = logs.tracker_date
            AND dt.item_id = logs.item_id AND dt.run_id = logs.run_id
        )
      ORDER BY ts_ms ASC, id ASC
      LIMIT @limit
    `),
  };
}

function runEvents(db: Database) {
  return {
    selectRunEventsForRunWithItem: db.prepare(`
      SELECT *
      FROM run_events
      WHERE workflow = @workflow
        AND tracker_date = @trackerDate
        AND item_id = @itemId
        AND run_id = @runId
        AND NOT EXISTS (
          SELECT 1 FROM deletion_tombstones dt
          WHERE dt.workflow = run_events.workflow AND dt.tracker_date = run_events.tracker_date
            AND dt.item_id = run_events.item_id AND dt.run_id = run_events.run_id
        )
      ORDER BY event_ms ASC, id ASC
      LIMIT @limit
    `),
    selectRunEventsForRunNoItem: db.prepare(`
      SELECT *
      FROM run_events
      WHERE workflow = @workflow
        AND tracker_date = @trackerDate
        AND run_id = @runId
        AND NOT EXISTS (
          SELECT 1 FROM deletion_tombstones dt
          WHERE dt.workflow = run_events.workflow AND dt.tracker_date = run_events.tracker_date
            AND dt.item_id = run_events.item_id AND dt.run_id = run_events.run_id
        )
      ORDER BY event_ms ASC, id ASC
      LIMIT @limit
    `),
    selectRunEventsWithRunsForDate: db.prepare(`
      SELECT re.*, r.first_log_ts, r.last_log_ts, r.last_log_message, r.run_ordinal, r.screenshot_count,
             r.first_any_ts, r.first_work_ts, r.latest_tracker_ts
      FROM run_events re
      JOIN runs r
        ON r.workflow = re.workflow
       AND r.tracker_date = re.tracker_date
       AND r.item_id = re.item_id
       AND r.run_id = re.run_id
      WHERE re.workflow = @workflow AND re.tracker_date = @date
        AND r.deleted_at IS NULL
      ORDER BY re.event_ms ASC, re.id ASC
    `),

  };
}

function continuationEvents(db: Database) {
  return {
    selectRunEventsWithRunsAfterDateForRuns: db.prepare(`
      SELECT re.*, r.first_log_ts, r.last_log_ts, r.last_log_message, r.run_ordinal, r.screenshot_count,
             r.first_any_ts, r.first_work_ts, r.latest_tracker_ts
      FROM run_events re
      JOIN runs r
        ON r.workflow = re.workflow
       AND r.tracker_date = re.tracker_date
       AND r.item_id = re.item_id
       AND r.run_id = re.run_id
      WHERE re.workflow = @workflow
        AND re.tracker_date > @date
        AND re.tracker_date <= @today
        AND re.run_id IN (SELECT value FROM json_each(@runIds))
        AND r.deleted_at IS NULL
      ORDER BY re.event_ms ASC, re.id ASC
    `),

    selectRunEventsAfterDateForRuns: db.prepare(`
      SELECT *
      FROM run_events
      WHERE workflow = @workflow
        AND tracker_date > @date
        AND tracker_date <= @today
        AND run_id IN (SELECT value FROM json_each(@runIds))
        AND NOT EXISTS (
          SELECT 1 FROM deletion_tombstones dt
          WHERE dt.workflow = run_events.workflow AND dt.tracker_date = run_events.tracker_date
            AND dt.item_id = run_events.item_id AND dt.run_id = run_events.run_id
        )
      ORDER BY event_ms ASC, id ASC
    `),

    selectLogsAfterDateForRuns: db.prepare(`
      SELECT *
      FROM logs
      WHERE workflow = @workflow
        AND tracker_date > @date
        AND tracker_date <= @today
        AND run_id IN (SELECT value FROM json_each(@runIds))
        AND NOT EXISTS (
          SELECT 1 FROM deletion_tombstones dt
          WHERE dt.workflow = logs.workflow AND dt.tracker_date = logs.tracker_date
            AND dt.item_id = logs.item_id AND dt.run_id = logs.run_id
        )
      ORDER BY ts_ms ASC, id ASC
    `),

  };
}

function dailyCounts(db: Database) {
  return {
    selectRunLatestStatusOnDate: db.prepare(`
      SELECT latest_status
      FROM runs
      WHERE workflow = @workflow
        AND tracker_date = @date
        AND item_id = @itemId
        AND run_id = @runId
        AND deleted_at IS NULL
    `),
    selectDistinctWorkflowsForDate: db.prepare(
      `SELECT DISTINCT i.workflow
       FROM items i
       WHERE i.tracker_date = @date
         AND EXISTS (
           SELECT 1 FROM runs r
           WHERE r.workflow = i.workflow AND r.tracker_date = i.tracker_date
             AND r.item_id = i.item_id AND r.run_id = i.latest_run_id
             AND r.deleted_at IS NULL
         )
       ORDER BY i.workflow`,
    ),
    selectWfCountRowsForDate: db.prepare(`
      SELECT i.workflow, i.item_id AS id, i.latest_run_id AS runId,
             r.parent_run_id AS parent_run_id,
             i.latest_status AS status, i.latest_step AS step, i.latest_ts AS timestamp,
             i.latest_data_json AS data_json, i.latest_error AS error
      FROM items i
      JOIN runs r
        ON r.workflow = i.workflow
       AND r.tracker_date = i.tracker_date
       AND r.item_id = i.item_id
       AND r.run_id = i.latest_run_id
      WHERE i.tracker_date = @date
        AND r.deleted_at IS NULL
    `),
    selectAllLatestRowsForDate: db.prepare(`
      SELECT workflow, latest_ts AS timestamp, item_id AS id, latest_run_id AS runId,
             latest_status AS status, latest_step AS step, latest_data_json AS data_json,
             latest_error AS error
      FROM items
      WHERE tracker_date = @date
        AND EXISTS (
          SELECT 1 FROM runs r
          WHERE r.workflow = items.workflow AND r.tracker_date = items.tracker_date
            AND r.item_id = items.item_id AND r.run_id = items.latest_run_id
            AND r.deleted_at IS NULL
        )
    `),
  };
}

function itemHistory(db: Database) {
  return {
    selectRunsForItem: db.prepare(`
      SELECT * FROM runs
      WHERE workflow = @workflow AND tracker_date = @date AND item_id = @itemId
        AND deleted_at IS NULL
      ORDER BY run_ordinal ASC
    `),
    selectRunHistoryForItem: db.prepare(`
      SELECT run_id, event_ts AS timestamp, status, step
      FROM run_events
      WHERE workflow = @workflow AND tracker_date = @date AND item_id = @itemId
        AND NOT EXISTS (
          SELECT 1 FROM deletion_tombstones dt
          WHERE dt.workflow = run_events.workflow AND dt.tracker_date = run_events.tracker_date
            AND dt.item_id = run_events.item_id AND dt.run_id = run_events.run_id
        )
      ORDER BY event_ms ASC, id ASC
    `),
    selectSessionEventsByRunId: db.prepare(`
      SELECT raw_json FROM session_events
      WHERE run_id = @runId
      ORDER BY ts_ms ASC, id ASC
    `),
    selectSessionEventsByRunIdAndInstance: db.prepare(`
      SELECT raw_json FROM session_events
      WHERE run_id = @runId OR (run_id IS NULL AND workflow_instance = @instance)
      ORDER BY ts_ms ASC, id ASC
    `),
  };
}

function priorEntries(db: Database) {
  return {
    selectPriorEntriesByKey: db.prepare(`
      SELECT item_id, latest_run_id, latest_status, latest_step, latest_ts, tracker_date, latest_data_json
      FROM items
      WHERE workflow = @workflow
        AND tracker_date >= @cutoff
        AND latest_data_json IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM runs r
          WHERE r.workflow = items.workflow AND r.tracker_date = items.tracker_date
            AND r.item_id = items.item_id AND r.run_id = items.latest_run_id
            AND r.deleted_at IS NULL
        )
        AND TRIM(json_extract(latest_data_json, '$.' || @key)) = @value
        AND NOT (latest_status = 'failed' AND (latest_step = 'cancelled' OR latest_step = 'discarded'))
      ORDER BY latest_ts DESC
    `),
    selectResolvedEmplIds: db.prepare(`
      SELECT workflow, item_id, latest_empl_id
      FROM items
      WHERE tracker_date = @date
        AND latest_empl_id IS NOT NULL
        AND TRIM(latest_empl_id) != ''
        AND EXISTS (
          SELECT 1 FROM runs r
          WHERE r.workflow = items.workflow AND r.tracker_date = items.tracker_date
            AND r.item_id = items.item_id AND r.run_id = items.latest_run_id
            AND r.deleted_at IS NULL
        )
    `),
    selectRunEventsByParentRunId: db.prepare(`
      SELECT *
      FROM run_events
      WHERE parent_run_id = @parentRunId
        AND NOT EXISTS (
          SELECT 1 FROM deletion_tombstones dt
          WHERE dt.workflow = run_events.workflow AND dt.tracker_date = run_events.tracker_date
            AND dt.item_id = run_events.item_id AND dt.run_id = run_events.run_id
        )
      ORDER BY event_ms ASC, id ASC
      LIMIT @limit
    `),
  };
}

export function readStmts(db: Database): CachedReadStatements {
  const hit = readStmtCache.get(db);
  if (hit) return hit;
  const s: CachedReadStatements = {
    ...healthAndLogs(db),
    ...runEvents(db),
    ...continuationEvents(db),
    ...dailyCounts(db),
    ...itemHistory(db),
    ...priorEntries(db),
  };
  readStmtCache.set(db, s);
  return s;
}
