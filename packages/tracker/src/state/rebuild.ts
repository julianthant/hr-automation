import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from "node:fs";

import { transaction, type Database } from "@hr-automation/platform/sqlite";

import { dateLocal, isLogEntry, isTrackerEntry, type TrackerEntry, type LogEntry } from "../jsonl-core.js";
import { trackerWarn } from "../log-sink.js";
import type { SessionEvent, ScreenshotSessionEvent } from "@hr-automation/contracts/session-events";
import { replayDeletionManifests } from "../deletions/store.js";
import { applyTrackerEntry, applyLogEntry, applySessionEvent } from "./apply.js";
import type { ProjectionSourceKind, ProjectionSourceRef } from "./types.js";
import { canonicalSourcePath } from "./source-path.js";
import {
  logFilePath,
  logsDir,
  rowFilePath,
  rowsDir,
  sessionFilePath,
  sessionsDir,
  parseSessionFilename,
  parseWorkflowDateFilename,
} from "../paths.js";

export interface RebuildProjectionOpts {
  dir: string;
  date: string;
}

interface ParsedLine<T> {
  value: T;
  line: number;
  offset: number;
}

interface ParsedJsonl<T> {
  rows: ParsedLine<T>[];
  checkpointOffset: number;
  snapshotSize: number;
  snapshotMtimeMs: number;
}

function parseJsonlFrom<T>(path: string, startAt: number): ParsedJsonl<T> {
  const stat = existsSync(path) ? statSync(path) : null;
  if (!stat) return { rows: [], checkpointOffset: 0, snapshotSize: 0, snapshotMtimeMs: 0 };

  let effectiveStart = stat.size < startAt ? 0 : startAt;
  const fd = openSync(path, "r");
  let complete: Buffer;
  try {

    if (effectiveStart > 0) {
      const boundary = Buffer.alloc(1);
      readSync(fd, boundary, 0, 1, effectiveStart - 1);
      if (boundary[0] !== 0x0a) effectiveStart = 0;
    }
    if (stat.size <= effectiveStart) {
      return {
        rows: [],
        checkpointOffset: effectiveStart,
        snapshotSize: stat.size,
        snapshotMtimeMs: stat.mtimeMs,
      };
    }
    const remaining = stat.size - effectiveStart;
    const buf = Buffer.alloc(remaining);
    let read = 0;
    while (read < remaining) {
      const count = readSync(fd, buf, read, remaining - read, effectiveStart + read);
      if (count === 0) break;
      read += count;
    }
    const snapshot = read === remaining ? buf : buf.subarray(0, read);
    const finalNewline = snapshot.lastIndexOf(0x0a);
    complete = finalNewline === -1 ? Buffer.alloc(0) : snapshot.subarray(0, finalNewline + 1);
  } finally {
    closeSync(fd);
  }
  const text = complete.toString("utf-8");
  const out: ParsedLine<T>[] = [];
  let offset = effectiveStart;

  let line = 1;
  for (const rawLine of text.split("\n")) {
    const bytes = Buffer.byteLength(rawLine + "\n");
    if (rawLine.trim()) {
      try {
        out.push({ value: JSON.parse(rawLine) as T, line, offset });
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    offset += bytes;
    line += 1;
  }
  return {
    rows: out,
    checkpointOffset: effectiveStart + complete.length,
    snapshotSize: stat.size,
    snapshotMtimeMs: stat.mtimeMs,
  };
}

function source(
  path: string,
  kind: ProjectionSourceKind,
  line: number,
  offset: number,
  date: string,
  generation: number,
  workflow?: string,
): ProjectionSourceRef {
  return { sourceKind: kind, workflow, trackerDate: date, path, line, offset, generation };
}

function sessionEventDate(event: SessionEvent | ScreenshotSessionEvent): string {
  const timestamp = "timestamp" in event && event.timestamp
    ? event.timestamp
    : new Date((event as ScreenshotSessionEvent).ts).toISOString();

  return dateLocal(new Date(timestamp));
}

function recordSource(db: Database, args: {
  path: string;
  sourceKind: ProjectionSourceKind;
  workflow?: string;
  trackerDate?: string;
  lineCount: number;
  checkpointOffset: number;
  snapshotSize: number;
  snapshotMtimeMs: number;
  generation: number;
}): void {
  db.prepare(`
    INSERT INTO projection_sources (
      source_kind, workflow, tracker_date, path, generation, size_bytes, mtime_ms,
      line_count, byte_offset, rebuild_version, updated_at
    ) VALUES (
      @sourceKind, @workflow, @trackerDate, @path, @generation, @sizeBytes, @mtimeMs,
      @lineCount, @byteOffset, 1, @updatedAt
    )
    ON CONFLICT(source_kind, path, generation) DO UPDATE SET
      workflow = excluded.workflow,
      tracker_date = excluded.tracker_date,
      size_bytes = excluded.size_bytes,
      mtime_ms = excluded.mtime_ms,
      line_count = excluded.line_count,
      byte_offset = excluded.byte_offset,
      updated_at = excluded.updated_at
  `).run({
    sourceKind: args.sourceKind,
    workflow: args.workflow ?? null,
    trackerDate: args.trackerDate ?? null,
    path: args.path,
    generation: args.generation,
    sizeBytes: args.snapshotSize,
    mtimeMs: args.snapshotMtimeMs,
    lineCount: args.lineCount,
    byteOffset: args.checkpointOffset,
    updatedAt: new Date().toISOString(),
  });
}

function loadExistingOffsets(db: Database): Map<string, number> {
  const rows = db.prepare(`
    SELECT ps.path, ps.byte_offset
    FROM projection_sources ps
    WHERE ps.generation = COALESCE(
      (SELECT sg.generation FROM source_generations sg WHERE sg.path = ps.path),
      1
    )
  `).all() as Array<{ path: string; byte_offset: number }>;
  const map = new Map<string, number>();
  for (const row of rows) map.set(row.path, row.byte_offset);
  return map;
}

function generationForPath(db: Database, path: string): number {
  const row = db.prepare("SELECT generation FROM source_generations WHERE path = ?").get(path) as {
    generation: number;
  } | undefined;
  return row?.generation ?? 1;
}

export function listProjectionDates(
  dir: string,
  includeDates: readonly string[] = [],
): string[] {
  const dates = new Set(includeDates);
  for (const root of [rowsDir(dir), logsDir(dir)]) {
    if (!existsSync(root)) continue;
    for (const name of readdirSync(root)) {
      const parsed = parseWorkflowDateFilename(name);
      if (parsed) dates.add(parsed.date);
    }
  }
  const sessionRoot = sessionsDir(dir);
  if (existsSync(sessionRoot)) {
    for (const name of readdirSync(sessionRoot)) {
      const date = parseSessionFilename(name);
      if (date) dates.add(date);
    }
  }
  return [...dates].sort();
}

export function rebuildProjectionForAllDates(
  db: Database,
  opts: { dir: string; includeDates?: readonly string[] },
): string[] {
  const dates = listProjectionDates(opts.dir, opts.includeDates);
  if (dates.length) rebuildDates(db, opts.dir, dates);
  return dates;
}

export function rebuildProjectionForDate(db: Database, opts: RebuildProjectionOpts): void {
  rebuildDates(db, opts.dir, [opts.date]);
}

function rebuildDates(db: Database, dir: string, dates: string[]): void {
  transaction(db, () => {
    const offsets = loadExistingOffsets(db);
    const rowNames = existsSync(rowsDir(dir)) ? readdirSync(rowsDir(dir)) : [];
    const logNames = existsSync(logsDir(dir)) ? readdirSync(logsDir(dir)) : [];
    for (const date of dates) applyDateSources(db, dir, date, offsets, rowNames, logNames);

    replayDeletionManifests(db, dir);
    for (const date of dates) recomputeRunOrdinals(db, date);
  });
}

function applyDateSources(db: Database, dir: string, date: string,
  existingOffsets: Map<string, number>, rowFilenames: string[], logFilenames: string[]): void {
  applyRows(db, dir, date, existingOffsets, rowFilenames);
  applyLogs(db, dir, date, existingOffsets, logFilenames);
  applySessions(db, dir, date, existingOffsets);
}

function applyRows(db: Database, dir: string, date: string,
  existingOffsets: Map<string, number>, rowFilenames: string[]): void {
  for (const filename of rowFilenames) {
    const parsedName = parseWorkflowDateFilename(filename);
    if (!parsedName || parsedName.date !== date) continue;
    const workflow = parsedName.workflow;
    const path = rowFilePath(workflow, date, dir);
    const sourcePath = canonicalSourcePath(path);
    const generation = generationForPath(db, sourcePath);
    const startAt = existingOffsets.get(sourcePath) ?? 0;
    const parsed = parseJsonlFrom<TrackerEntry>(path, startAt);
    for (const row of parsed.rows) {
      if (!isTrackerEntry(row.value)) {
        trackerWarn(
          `[rebuild] skipping invalid tracker line ${row.line} in ${path}`,
        );
        continue;
      }
      applyTrackerEntry(db, row.value, source(sourcePath, "tracker", row.line, row.offset, date, generation, workflow));
    }
    recordSource(db, {
      path: sourcePath,
      sourceKind: "tracker",
      workflow,
      trackerDate: date,
      lineCount: parsed.rows.length,
      checkpointOffset: parsed.checkpointOffset,
      snapshotSize: parsed.snapshotSize,
      snapshotMtimeMs: parsed.snapshotMtimeMs,
      generation,
    });
  }
}

function applyLogs(db: Database, dir: string, date: string,
  existingOffsets: Map<string, number>, logFilenames: string[]): void {
  for (const filename of logFilenames) {
    const parsedName = parseWorkflowDateFilename(filename);
    if (!parsedName || parsedName.date !== date) continue;
    const workflow = parsedName.workflow;
    const path = logFilePath(workflow, date, dir);
    const sourcePath = canonicalSourcePath(path);
    const generation = generationForPath(db, sourcePath);
    const startAt = existingOffsets.get(sourcePath) ?? 0;
    const parsed = parseJsonlFrom<LogEntry>(path, startAt);
    for (const row of parsed.rows) {
      if (!isLogEntry(row.value)) {
        trackerWarn(`[rebuild] skipping invalid log line ${row.line} in ${path}`);
        continue;
      }
      applyLogEntry(db, row.value, source(sourcePath, "log", row.line, row.offset, date, generation, workflow));
    }
    recordSource(db, {
      path: sourcePath,
      sourceKind: "log",
      workflow,
      trackerDate: date,
      lineCount: parsed.rows.length,
      checkpointOffset: parsed.checkpointOffset,
      snapshotSize: parsed.snapshotSize,
      snapshotMtimeMs: parsed.snapshotMtimeMs,
      generation,
    });
  }
}

function applySessions(db: Database, dir: string, date: string,
  existingOffsets: Map<string, number>): void {
  const datedSessionPath = sessionFilePath(date, dir);
  const sessionSourcePath = canonicalSourcePath(datedSessionPath);
  const sessionsGeneration = generationForPath(db, sessionSourcePath);
  const sessionsStartAt = existingOffsets.get(sessionSourcePath) ?? 0;
  const sessions = parseJsonlFrom<SessionEvent | ScreenshotSessionEvent>(datedSessionPath, sessionsStartAt);
  let sessionLineCount = 0;
  for (const row of sessions.rows) {
    const eventDate = sessionEventDate(row.value);
    if (eventDate !== date) continue;
    sessionLineCount += 1;
    applySessionEvent(db, row.value, source(sessionSourcePath, "session", row.line, row.offset, eventDate, sessionsGeneration));
  }
  const sessionLinesAppliedTotal = sessionLineCount;
  recordSource(db, {
    path: sessionSourcePath,
    sourceKind: "session",
    trackerDate: date,
    lineCount: sessionLineCount,
    checkpointOffset: sessions.checkpointOffset,
    snapshotSize: sessions.snapshotSize,
    snapshotMtimeMs: sessions.snapshotMtimeMs,
    generation: sessionsGeneration,
  });

  if (sessionLinesAppliedTotal > 0) {
    db.prepare(`
      UPDATE files
      SET workflow = (SELECT workflow FROM runs WHERE runs.run_id = files.run_id),
          item_id  = (SELECT item_id  FROM runs WHERE runs.run_id = files.run_id)
      WHERE files.kind = 'screenshot'
        AND files.run_id IS NOT NULL
        AND (files.workflow IS NULL OR files.item_id IS NULL)
        AND EXISTS (SELECT 1 FROM runs WHERE runs.run_id = files.run_id)
    `).run();
  }
}

export function recomputeRunOrdinals(db: Database, date: string): void {

  db.prepare(`
    WITH ordered AS (
      SELECT
        workflow, item_id, run_id,
        ROW_NUMBER() OVER (
          PARTITION BY workflow, item_id
          ORDER BY COALESCE(first_work_ts, first_any_ts), run_id
        ) AS ordinal
      FROM runs
      WHERE tracker_date = @date
        AND deleted_at IS NULL
    )
    UPDATE runs
    SET run_ordinal = (
      SELECT ordinal FROM ordered
      WHERE ordered.workflow = runs.workflow
        AND ordered.item_id = runs.item_id
        AND ordered.run_id  = runs.run_id
    )
    WHERE tracker_date = @date
      AND deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM ordered
        WHERE ordered.workflow = runs.workflow
          AND ordered.item_id  = runs.item_id
          AND ordered.run_id   = runs.run_id
      );
  `).run({ date });
}
