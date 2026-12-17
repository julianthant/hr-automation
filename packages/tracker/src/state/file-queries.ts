import type { Database } from "@hr-automation/platform/sqlite";

export interface FileRow {
  file_id: string;
  kind: string;
  storage_path: string;
  workflow: string | null;
  item_id: string | null;
  run_id: string | null;
  tracker_date: string | null;
  source: string;
  bytes: number;
  created_at: string;
  last_accessed_at: string | null;
}

export function queryScreenshotsForItem(
  db: Database,
  opts: { workflow: string; itemId: string; runId?: string | null },
): FileRow[] {
  const runId = opts.runId?.trim();
  if (runId) {
    return db.prepare(`
      SELECT file_id, kind, storage_path, workflow, item_id, run_id, tracker_date, source, bytes,
             created_at, last_accessed_at
      FROM files
      WHERE workflow = @workflow AND item_id = @itemId AND kind = 'screenshot'
        AND run_id = @runId
        AND NOT EXISTS (
          SELECT 1 FROM deletion_tombstones dt
          WHERE dt.workflow = files.workflow AND dt.item_id = files.item_id
            AND dt.run_id = files.run_id
            AND (files.tracker_date IS NULL OR dt.tracker_date = files.tracker_date)
        )
      ORDER BY created_at DESC
    `).all({ workflow: opts.workflow, itemId: opts.itemId, runId }) as FileRow[];
  }
  return db.prepare(`
    SELECT file_id, kind, storage_path, workflow, item_id, run_id, tracker_date, source, bytes,
           created_at, last_accessed_at
    FROM files
    WHERE workflow = @workflow AND item_id = @itemId AND kind = 'screenshot'
      AND NOT EXISTS (
        SELECT 1 FROM deletion_tombstones dt
        WHERE dt.workflow = files.workflow AND dt.item_id = files.item_id
          AND dt.run_id = files.run_id
          AND (files.tracker_date IS NULL OR dt.tracker_date = files.tracker_date)
      )
    ORDER BY created_at DESC
  `).all(opts) as FileRow[];
}
