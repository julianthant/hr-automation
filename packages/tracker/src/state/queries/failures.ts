import type { Database } from "@hr-automation/platform/sqlite";
import { dateLocal, listWorkflows, type TrackerEntry } from "../../jsonl.js";
import { readVisibleEntries } from "../../deletions/visible.js";
import { log } from "../../log.js";

export function readFailedEntriesForScan(
  stateDb: Database | null,
  projectionReady: boolean,
  dir: string,
): TrackerEntry[] {
  if (projectionReady && stateDb) {
    try {
      const today = dateLocal();
      const rows = stateDb.prepare(`
        SELECT workflow, item_id AS id, run_id AS runId, event_ts AS timestamp, error
        FROM run_events
        WHERE tracker_date = @date
          AND status = 'failed'
          AND error IS NOT NULL
          AND error != ''
          AND EXISTS (
            SELECT 1 FROM runs r
            WHERE r.workflow = run_events.workflow AND r.tracker_date = run_events.tracker_date
              AND r.item_id = run_events.item_id AND r.run_id = run_events.run_id
              AND r.deleted_at IS NULL
          )
      `).all({ date: today }) as Array<{
        workflow: string;
        id: string;
        runId: string;
        timestamp: string;
        error: string;
      }>;
      return rows.map((r) => ({
        workflow: r.workflow,
        id: r.id,
        runId: r.runId,
        timestamp: r.timestamp,
        status: "failed" as const,
        error: r.error,
        data: {},
      }));
    } catch (err) {
      log.warn(
        `[sweeps] SQLite failed-entries read error, falling back to JSONL: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  const workflows = listWorkflows(dir);
  return workflows.flatMap((w) => readVisibleEntries(w, dir));
}
