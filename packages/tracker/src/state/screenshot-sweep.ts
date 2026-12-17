import { existsSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import { defaultScreenshotsDir } from "../paths.js";
import { transaction } from "@hr-automation/platform/sqlite";
import { log } from "../log.js";
import { isStateDbReady, openStateDb } from "./db.js";

export interface ScreenshotSweepResult {

  terminalRunFilesDeleted: number;

  orphanFilesDeleted: number;

  fileRowsDeleted: number;
}

export function sweepStaleRunScreenshots(
  dir: string,
  screenshotsDir: string = defaultScreenshotsDir,
  maxAgeDays: number = 30,
): ScreenshotSweepResult {
  const result: ScreenshotSweepResult = {
    terminalRunFilesDeleted: 0,
    orphanFilesDeleted: 0,
    fileRowsDeleted: 0,
  };
  if (!isStateDbReady(dir)) return result;

  const db = openStateDb(dir);
  const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  pruneRegistered(db, result, cutoffMs);
  pruneOrphans(db, result, screenshotsDir, cutoffMs);
  return result;
}

function pruneRegistered(db: ReturnType<typeof openStateDb>, result: ScreenshotSweepResult, cutoffMs: number) {
  const cutoffIso = new Date(cutoffMs).toISOString();

  const staleFiles = db
    .prepare(
      `SELECT f.file_id AS fileId, f.storage_path AS storagePath, f.run_id AS runId
       FROM files f
       JOIN runs r
         ON r.run_id = f.run_id
        AND r.workflow = f.workflow
        AND r.item_id = f.item_id
       WHERE f.kind = 'screenshot'
         AND f.workflow IS NOT NULL
         AND f.item_id IS NOT NULL
         AND r.terminal_at IS NOT NULL
         AND r.terminal_at < @cutoffIso`,
    )
    .all({ cutoffIso }) as Array<{ fileId: string; storagePath: string; runId: string | null }>;

  const deletedFileIds: string[] = [];
  const affectedRunIds = new Set<string>();
  for (const row of staleFiles) {
    if (deleteFile(row.storagePath)) {
      result.terminalRunFilesDeleted++;
    }
    deletedFileIds.push(row.fileId);
    if (row.runId) affectedRunIds.add(row.runId);
  }

  if (deletedFileIds.length > 0) {
    transaction(db, () => {
      const deleteStmt = db.prepare("DELETE FROM files WHERE file_id = ?");
      for (const id of deletedFileIds) {
        deleteStmt.run(id);
        result.fileRowsDeleted++;
      }
      const zeroStmt = db.prepare(
        "UPDATE runs SET screenshot_count = 0, updated_at = @now WHERE run_id = @runId",
      );
      const now = new Date().toISOString();
      for (const runId of affectedRunIds) {
        zeroStmt.run({ runId, now });
      }
    });
  }
}

function pruneOrphans(db: ReturnType<typeof openStateDb>, result: ScreenshotSweepResult, screenshotsDir: string, cutoffMs: number) {
  if (existsSync(screenshotsDir)) {
    const registered = new Set<string>(
      (db.prepare("SELECT storage_path FROM files WHERE kind = 'screenshot'").all() as Array<{ storage_path: string }>)
        .map((r) => resolve(r.storage_path)),
    );

    for (const name of readdirSync(screenshotsDir)) {
      if (!name.endsWith(".png")) continue;
      const fullPath = resolve(join(screenshotsDir, name));
      if (registered.has(fullPath)) continue;

      const stripped = name.slice(0, -".png".length);
      const lastDash = stripped.lastIndexOf("-");
      let tsMs = -1;
      if (lastDash !== -1) {
        const tsNum = Number(stripped.slice(lastDash + 1));
        if (Number.isFinite(tsNum) && tsNum > 0) tsMs = tsNum;
      }

      if (tsMs < 0) {
        try {
          tsMs = statSync(fullPath).mtimeMs;
        } catch {
          continue;
        }
      }
      if (tsMs >= cutoffMs) continue;
      if (deleteFile(fullPath)) {
        result.orphanFilesDeleted++;
      }
    }
  }
}

function deleteFile(path: string): boolean {
  try {
    if (!existsSync(path)) return false;
    unlinkSync(path);
    return true;
  } catch (err) {
    log.warn(
      `screenshot sweep: could not delete ${basename(path)}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
}
