import { appendJsonlWithSource } from "./state/jsonl-source.js";
import { applyLogEntryLive, applySessionEventLive, applyTrackerEntryLive } from "./state/runtime.js";
import { getSessionsFilePathForDate } from "./session-events.js";
import type { ScreenshotSessionEvent } from "@hr-automation/contracts/session-events";
import { findLatestEntryForPredicate } from "./find-latest-entry.js";
import { rowFilePath } from "./paths.js";
import {
  DEFAULT_DIR,
  dateLocal,
  getLogsJsonlPathForDate,
  type LogEntry,
  type TrackerEntry,
  type TrackerRowEmission,
} from "./jsonl-core.js";

export * from "./jsonl-core.js";

export function appendLogEntry(entry: LogEntry, dir: string = DEFAULT_DIR): void {
  const scrubbed: LogEntry = { ...entry, message: String(entry.message ?? "") };
  const entryDate = dateLocal(new Date(scrubbed.ts));
  const logPath = getLogsJsonlPathForDate(scrubbed.workflow, dir, entryDate);
  const source = appendJsonlWithSource(logPath, scrubbed, {
    sourceKind: "log",
    workflow: scrubbed.workflow,
    trackerDate: entryDate,
  });
  applyLogEntryLive(scrubbed, source, dir);
}

function getTrackerJsonlPath(workflow: string, dir: string): string {
  return rowFilePath(workflow, dateLocal(), dir);
}

export function writeTrackerEntryRaw(entry: TrackerEntry, dir: string = DEFAULT_DIR): void {
  const logPath = getTrackerJsonlPath(entry.workflow, dir);
  const source = appendJsonlWithSource(logPath, entry, {
    sourceKind: "tracker",
    workflow: entry.workflow,
    trackerDate: dateLocal(new Date(entry.timestamp)),
  });
  applyTrackerEntryLive(entry, source, dir);
}

export function writeTrackerEntryRawForDate(
  entry: TrackerEntry,
  date: string,
  dir: string = DEFAULT_DIR,
): void {
  const logPath = rowFilePath(entry.workflow, date, dir);
  const source = appendJsonlWithSource(logPath, entry, {
    sourceKind: "tracker",
    workflow: entry.workflow,
    trackerDate: date,
  });
  applyTrackerEntryLive(entry, source, dir);
}

export function emitTrackerRow(emission: TrackerRowEmission, dir: string = DEFAULT_DIR): void {
  writeTrackerEntryRaw(emission, dir);
}

export function emitTrackerRowForDate(
  emission: TrackerRowEmission,
  date: string,
  dir: string = DEFAULT_DIR,
): void {
  writeTrackerEntryRawForDate(emission, date, dir);
}

export function trackEvent(entry: TrackerEntry, dir: string = DEFAULT_DIR): void {
  writeTrackerEntryRaw(entry, dir);
}

export function trackEventForDate(
  entry: TrackerEntry,
  date: string,
  dir: string = DEFAULT_DIR,
): void {
  writeTrackerEntryRawForDate(entry, date, dir);
}

export function readLatestTrackerEntriesByRunKey(
  workflow: string,
  dir: string = DEFAULT_DIR,
  lookbackDays = 7,
  now: Date = new Date(),
): Map<string, TrackerEntry> {
  const newestFirst: TrackerEntry[] = [];
  findLatestEntryForPredicate({
    workflow,
    trackerDir: dir,
    lookbackDays,
    now,
    predicate: (entry) => {
      newestFirst.push(entry);
      return false;
    },
  });

  const latestByKey = new Map<string, TrackerEntry>();
  for (let i = newestFirst.length - 1; i >= 0; i--) {
    const entry = newestFirst[i];
    const key = `${entry.id}#${entry.runId ?? ""}`;
    latestByKey.set(key, entry);
  }
  return latestByKey;
}

export function emitScreenshotEvent(
  event: ScreenshotSessionEvent,
  opts?: { dir?: string },
): void {
  const dir = opts?.dir ?? DEFAULT_DIR;

  const trackerDate = dateLocal(new Date(event.timestamp));
  const path = getSessionsFilePathForDate(trackerDate, dir);
  const source = appendJsonlWithSource(path, event, {
    sourceKind: "session",
    trackerDate,
  });
  applySessionEventLive(event, source, dir);
}
