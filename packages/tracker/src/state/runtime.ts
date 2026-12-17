import type { TrackerEntry, LogEntry } from "../jsonl-core.js";
import type { SessionEvent, ScreenshotSessionEvent } from "@hr-automation/contracts/session-events";
import { trackerError } from "../log-sink.js";
import { isStateDbReady, openStateDb } from "./db.js";
import { applyTrackerEntry, applyLogEntry, applySessionEvent } from "./apply.js";
import { rebuildProjectionForDate } from "./rebuild.js";
import type { ProjectionSourceRef } from "./types.js";
import { canonicalSourcePath } from "./source-path.js";
import { logFilePath, rowFilePath } from "../paths.js";

function getReadyDb(dir: string) {
  if (!isStateDbReady(dir)) return null;
  return openStateDb(dir);
}

const REBUILD_FAILURE_THRESHOLD = 3;

const consecutiveFailures = new Map<string, number>();
const rebuildsInFlight = new Set<string>();

function failureKey(dir: string, date: string): string {
  return `${dir}\u0000${date}`;
}

function projectionDateForRef(source: ProjectionSourceRef, fallbackTimestamp: string): string {
  if (source.trackerDate) return source.trackerDate;
  return fallbackTimestamp.slice(0, 10);
}

function noteApplySuccess(dir: string, date: string): void {
  consecutiveFailures.delete(failureKey(dir, date));
}

function noteApplyFailure(dir: string, date: string, kind: string, err: unknown): void {
  const key = failureKey(dir, date);
  const count = (consecutiveFailures.get(key) ?? 0) + 1;
  consecutiveFailures.set(key, count);
  const message = err instanceof Error ? err.message : String(err);
  trackerError(
    `SQLite projection failed to apply ${kind} (dir=${dir} date=${date}, ` +
      `consecutive failure ${count}): ${message}`,
  );
  if (count >= REBUILD_FAILURE_THRESHOLD) {
    scheduleProjectionRebuild(dir, date);
  }
}

function scheduleProjectionRebuild(dir: string, date: string): void {
  const key = failureKey(dir, date);
  if (rebuildsInFlight.has(key)) return;
  rebuildsInFlight.add(key);
  setImmediate(() => {
    try {
      if (!isStateDbReady(dir)) return;
      const db = openStateDb(dir);
      trackerError(
        `SQLite projection drift detected (dir=${dir} date=${date}) — ` +
          `rebuilding from JSONL after ${REBUILD_FAILURE_THRESHOLD} consecutive apply failures`,
      );
      rebuildProjectionForDate(db, { dir, date });

      consecutiveFailures.delete(key);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      trackerError(`SQLite projection rebuild failed (dir=${dir} date=${date}): ${message}`);
    } finally {
      rebuildsInFlight.delete(key);
    }
  });
}

export function applyTrackerEntryLive(entry: TrackerEntry, source: ProjectionSourceRef, dir: string): void {
  const date = projectionDateForRef(source, entry.timestamp);
  try {
    const db = getReadyDb(dir);
    if (!db) return;
    applyTrackerEntry(db, entry, source);
    noteApplySuccess(dir, date);
  } catch (err) {
    noteApplyFailure(dir, date, "tracker event", err);
  }
}

export function applyLogEntryLive(entry: LogEntry, source: ProjectionSourceRef, dir: string): void {
  const date = projectionDateForRef(source, entry.ts);
  try {
    const db = getReadyDb(dir);
    if (!db) return;
    applyLogEntry(db, entry, source);
    noteApplySuccess(dir, date);
  } catch (err) {
    noteApplyFailure(dir, date, "log event", err);
  }
}

export function applySessionEventLive(event: SessionEvent | ScreenshotSessionEvent, source: ProjectionSourceRef, dir: string): void {
  const fallbackTs =
    "timestamp" in event && event.timestamp
      ? event.timestamp
      : new Date((event as ScreenshotSessionEvent).ts).toISOString();
  const date = projectionDateForRef(source, fallbackTs);
  try {
    const db = getReadyDb(dir);
    if (!db) return;
    applySessionEvent(db, event, source);
    noteApplySuccess(dir, date);
  } catch (err) {
    noteApplyFailure(dir, date, "session event", err);
  }
}

export function applySigintTerminalToProjection(
  trackEntry: TrackerEntry,
  logEntry: LogEntry,
  source: { trackerPath: string; logPath: string; trackerDate: string },
  dir: string,
): void {
  try {
    if (!isStateDbReady(dir)) return;
    const db = openStateDb(dir);
    const expectedTrackerPath = canonicalSourcePath(
      rowFilePath(trackEntry.workflow, source.trackerDate, dir),
    );
    const expectedLogPath = canonicalSourcePath(
      logFilePath(logEntry.workflow, source.trackerDate, dir),
    );
    if (
      canonicalSourcePath(source.trackerPath) !== expectedTrackerPath ||
      canonicalSourcePath(source.logPath) !== expectedLogPath
    ) return;

    rebuildProjectionForDate(db, { dir, date: source.trackerDate });
  } catch (error) {
    trackerError("Interrupted run projection failed: " + String(error));
  }
}

export function __resetProjectionFailureStateForTests(): void {
  consecutiveFailures.clear();
  rebuildsInFlight.clear();
}
