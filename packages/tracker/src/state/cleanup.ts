import { trackerWarn } from "../log-sink.js";
import {
  isStateDbReady,
  openStateDb,
} from "./db.js";
import { transaction } from "@hr-automation/platform/sqlite";

export interface PruneResult {
  runEventsDeleted: number;
  runsDeleted: number;
  itemsDeleted: number;
  logsDeleted: number;
  sessionEventsDeleted: number;
  filesDeleted: number;
  taskAttemptsDeleted: number;
  workerCommandsDeleted: number;
}

export function pruneStateDb(dir: string, cutoffDate: string): PruneResult {
  const zero: PruneResult = {
    runEventsDeleted: 0,
    runsDeleted: 0,
    itemsDeleted: 0,
    logsDeleted: 0,
    sessionEventsDeleted: 0,
    filesDeleted: 0,
    taskAttemptsDeleted: 0,
    workerCommandsDeleted: 0,
  };
  if (!isStateDbReady(dir)) return zero;
  const db = openStateDb(dir);
  const cutoffIso = `${cutoffDate}T00:00:00.000Z`;
  const cutoffMs = Date.parse(cutoffIso);
  const result = { ...zero };

  transaction(db, () => {
    result.runEventsDeleted = db
      .prepare("DELETE FROM run_events WHERE tracker_date < @cutoffDate")
      .run({ cutoffDate }).changes;
    result.runsDeleted = db
      .prepare("DELETE FROM runs WHERE tracker_date < @cutoffDate")
      .run({ cutoffDate }).changes;
    result.itemsDeleted = db
      .prepare("DELETE FROM items WHERE tracker_date < @cutoffDate")
      .run({ cutoffDate }).changes;
    result.logsDeleted = db
      .prepare("DELETE FROM logs WHERE tracker_date < @cutoffDate")
      .run({ cutoffDate }).changes;

    result.sessionEventsDeleted = db
      .prepare("DELETE FROM session_events WHERE ts_ms < @cutoffMs")
      .run({ cutoffMs }).changes;

    result.filesDeleted = db
      .prepare("DELETE FROM files WHERE created_at < @cutoffIso")
      .run({ cutoffIso }).changes;

    result.taskAttemptsDeleted = db
      .prepare(
        "DELETE FROM task_attempts WHERE created_at < @cutoffIso " +
          "AND control_state IN ('done', 'failed', 'cancelled')",
      )
      .run({ cutoffIso }).changes;

    result.workerCommandsDeleted = db
      .prepare("DELETE FROM worker_commands WHERE requested_at < @cutoffIso")
      .run({ cutoffIso }).changes;
  });

  try {
    db.exec("VACUUM");
  } catch (error) {
    trackerWarn("Tracker vacuum skipped: " + String(error));
  }

  return result;
}
