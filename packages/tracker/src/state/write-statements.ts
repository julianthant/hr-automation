import type { Database, Statement } from "@hr-automation/platform/sqlite";


interface CachedStatements {
  insertRunEvent: Statement;
  upsertRun: Statement;
  selectRunExists: Statement;
  upsertItem: Statement;
  insertLog: Statement;
  updateRunLogTs: Statement;
  insertSessionEvent: Statement;
  selectRunForScreenshot: Statement;
  countRunsForScreenshot: Statement;
  updateRunScreenshotCount: Statement;
  assignNextRunOrdinalForRun: Statement;
  selectSourceGeneration: Statement;
}

const stmtCache = new WeakMap<Database, CachedStatements>();

function runWrites(db: Database) {
  return {
    insertRunEvent: db.prepare(`
      INSERT OR IGNORE INTO run_events (
        source_path, source_generation, source_line, source_offset, workflow, tracker_date, item_id,
        run_id, parent_run_id, status, step, event_ts, event_ms, data_json,
        typed_data_json, input_json, error, applied_at
      ) VALUES (
        @sourcePath, @sourceGeneration, @sourceLine, @sourceOffset, @workflow, @trackerDate, @itemId,
        @runId, @parentRunId, @status, @step, @eventTs, @eventMs, @dataJson,
        @typedDataJson, @inputJson, @error, @appliedAt
      )
    `),
    upsertRun: db.prepare(`
      INSERT INTO runs (
        workflow, tracker_date, item_id, run_id, parent_run_id,
        first_any_ts, first_work_ts, latest_tracker_ts, latest_status, latest_step,
        latest_data_json, latest_typed_data_json, latest_input_json, latest_error,
        terminal_at, updated_at
      ) VALUES (
        @workflow, @trackerDate, @itemId, @runId, @parentRunId,
        @eventTs, @firstWorkTs, @eventTs, @status, @step,
        @dataJson, @typedDataJson, @inputJson, @error,
        @terminalAt, @updatedAt
      )
      ON CONFLICT(workflow, tracker_date, item_id, run_id) DO UPDATE SET
        parent_run_id = COALESCE(excluded.parent_run_id, runs.parent_run_id),
        first_any_ts = CASE WHEN excluded.first_any_ts < runs.first_any_ts THEN excluded.first_any_ts ELSE runs.first_any_ts END,
        first_work_ts = CASE
          WHEN excluded.first_work_ts IS NULL THEN runs.first_work_ts
          WHEN runs.first_work_ts IS NULL THEN excluded.first_work_ts
          WHEN excluded.first_work_ts < runs.first_work_ts THEN excluded.first_work_ts
          ELSE runs.first_work_ts
        END,
        latest_tracker_ts = CASE WHEN excluded.latest_tracker_ts >= runs.latest_tracker_ts THEN excluded.latest_tracker_ts ELSE runs.latest_tracker_ts END,
        latest_status = CASE WHEN excluded.latest_tracker_ts >= runs.latest_tracker_ts THEN excluded.latest_status ELSE runs.latest_status END,
        latest_step = CASE WHEN excluded.latest_tracker_ts >= runs.latest_tracker_ts THEN excluded.latest_step ELSE runs.latest_step END,
        latest_data_json = CASE WHEN excluded.latest_tracker_ts >= runs.latest_tracker_ts THEN excluded.latest_data_json ELSE runs.latest_data_json END,
        latest_typed_data_json = CASE WHEN excluded.latest_tracker_ts >= runs.latest_tracker_ts THEN excluded.latest_typed_data_json ELSE runs.latest_typed_data_json END,
        latest_input_json = COALESCE(runs.latest_input_json, excluded.latest_input_json),
        latest_error = CASE WHEN excluded.latest_tracker_ts >= runs.latest_tracker_ts THEN excluded.latest_error ELSE runs.latest_error END,
        terminal_at = CASE
          WHEN runs.terminal_at IS NOT NULL THEN runs.terminal_at
          WHEN excluded.terminal_at IS NOT NULL THEN excluded.terminal_at
          ELSE NULL
        END,
        updated_at = excluded.updated_at
    `),
  };
}

function itemWrites(db: Database) {
  return {
    selectRunExists: db.prepare(`
      SELECT 1
      FROM runs
      WHERE workflow = @workflow
        AND tracker_date = @trackerDate
        AND item_id = @itemId
        AND run_id = @runId
      LIMIT 1
    `),
    upsertItem: db.prepare(`
      INSERT INTO items (
        workflow, tracker_date, item_id, latest_run_id, latest_status,
        latest_step, latest_ts, latest_data_json, latest_error, resolved_prep,
        latest_empl_id, updated_at
      ) VALUES (
        @workflow, @trackerDate, @itemId, @runId, @status,
        @step, @eventTs, @dataJson, @error, @resolvedPrep,
        @emplId, @updatedAt
      )
      ON CONFLICT(workflow, tracker_date, item_id) DO UPDATE SET
        latest_run_id = CASE WHEN excluded.latest_ts >= items.latest_ts THEN excluded.latest_run_id ELSE items.latest_run_id END,
        latest_status = CASE WHEN excluded.latest_ts >= items.latest_ts THEN excluded.latest_status ELSE items.latest_status END,
        latest_step = CASE WHEN excluded.latest_ts >= items.latest_ts THEN excluded.latest_step ELSE items.latest_step END,
        latest_ts = CASE WHEN excluded.latest_ts >= items.latest_ts THEN excluded.latest_ts ELSE items.latest_ts END,
        latest_data_json = CASE WHEN excluded.latest_ts >= items.latest_ts THEN excluded.latest_data_json ELSE items.latest_data_json END,
        latest_error = CASE WHEN excluded.latest_ts >= items.latest_ts THEN excluded.latest_error ELSE items.latest_error END,
        resolved_prep = CASE WHEN excluded.latest_ts >= items.latest_ts THEN excluded.resolved_prep ELSE items.resolved_prep END,
        latest_empl_id = CASE
          WHEN excluded.latest_empl_id IS NOT NULL THEN excluded.latest_empl_id
          ELSE items.latest_empl_id
        END,
        updated_at = excluded.updated_at
    `),
  };
}

function logWrites(db: Database) {
  return {
    insertLog: db.prepare(`
      INSERT OR IGNORE INTO logs (
        source_path, source_generation, source_line, source_offset, workflow, tracker_date, item_id,
        run_id, level, message, ts, ts_ms, raw_json, applied_at
      ) VALUES (
        @sourcePath, @sourceGeneration, @sourceLine, @sourceOffset, @workflow, @trackerDate, @itemId,
        @runId, @level, @message, @ts, @tsMs, @rawJson, @appliedAt
      )
    `),
    updateRunLogTs: db.prepare(`
      UPDATE runs SET
        first_log_ts = CASE
          WHEN first_log_ts IS NULL THEN @ts
          WHEN @ts < first_log_ts THEN @ts
          ELSE first_log_ts
        END,
        last_log_ts = CASE
          WHEN last_log_ts IS NULL THEN @ts
          WHEN @ts >= last_log_ts THEN @ts
          ELSE last_log_ts
        END,
        last_log_message = CASE
          WHEN last_log_ts IS NULL THEN @message
          WHEN @ts >= last_log_ts THEN @message
          ELSE last_log_message
        END,
        updated_at = @updatedAt
      WHERE workflow = @workflow
        AND tracker_date = @trackerDate
        AND item_id = @itemId
        AND run_id = @runId
    `),
  };
}

function sessionWrites(db: Database) {
  return {
    insertSessionEvent: db.prepare(`
      INSERT OR IGNORE INTO session_events (
        source_path, source_generation, source_line, source_offset, tracker_date, event_type, workflow_instance,
        run_id, timestamp, ts_ms, raw_json, applied_at
      ) VALUES (
        @sourcePath, @sourceGeneration, @sourceLine, @sourceOffset, @trackerDate, @eventType, @workflowInstance,
        @runId, @timestamp, @tsMs, @rawJson, @appliedAt
      )
    `),
    selectRunForScreenshot: db.prepare(`
      SELECT workflow, item_id, tracker_date
      FROM runs
      WHERE run_id = ?
      ORDER BY latest_tracker_ts DESC
      LIMIT 1
    `),
    countRunsForScreenshot: db.prepare(
      "SELECT COUNT(*) AS n FROM runs WHERE run_id = ?",
    ),
    updateRunScreenshotCount: db.prepare(`
      UPDATE runs
      SET screenshot_count = screenshot_count + @delta, updated_at = @updatedAt
      WHERE run_id = @runId
    `),

    assignNextRunOrdinalForRun: db.prepare(`
      UPDATE runs
      SET run_ordinal = (
        SELECT COALESCE(MAX(r2.run_ordinal), 0) + 1
        FROM runs r2
        WHERE r2.workflow = @workflow
          AND r2.tracker_date = @date
          AND r2.item_id = @itemId
          AND r2.run_id != @runId
      )
      WHERE workflow = @workflow
        AND tracker_date = @date
        AND item_id = @itemId
        AND run_id = @runId
    `),
    selectSourceGeneration: db.prepare(`
      SELECT generation FROM source_generations WHERE path = ?
    `),
  };
}

export function stmts(db: Database): CachedStatements {
  let cached = stmtCache.get(db);
  if (cached) return cached;
  cached = {
    ...runWrites(db),
    ...itemWrites(db),
    ...logWrites(db),
    ...sessionWrites(db),
  };
  stmtCache.set(db, cached);
  return cached;
}
