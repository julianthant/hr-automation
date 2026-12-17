import { existsSync } from "node:fs";
import { basename, dirname } from "node:path";
import { transaction, type Database } from "@hr-automation/platform/sqlite";

import type { TrackerEntry, LogEntry } from "../jsonl-core.js";
import { dateLocal, getRunIdOr, isTrackerEntry } from "../jsonl-core.js";
import { isResolvedPrepEntry } from "@hr-automation/domain/prep-rows";
import { trackerWarn } from "../log-sink.js";
import type { SessionEvent, ScreenshotSessionEvent } from "@hr-automation/contracts/session-events";
import { registerLocalFile } from "../files/files.js";
import type { ProjectionSourceRef } from "./types.js";
import { stmts } from "./write-statements.js";

function sourceGeneration(db: Database, source: ProjectionSourceRef): number {
  if (source.generation !== undefined) return source.generation;
  const row = stmts(db).selectSourceGeneration.get(source.path) as { generation: number } | undefined;
  return row?.generation ?? 1;
}

function toMs(ts: string | undefined, fallback = 0): number {
  const ms = Date.parse(ts ?? "");
  return Number.isFinite(ms) ? ms : fallback;
}

function trackerDateFromTimestamp(ts: string): string {
  return dateLocal(new Date(ts));
}

function extractEmplId(data: Record<string, string> | undefined): string | null {
  if (!data) return null;
  const raw = data.emplId;
  if (typeof raw === "string" && raw.trim().length > 0) return raw.trim();
  return null;
}

function isResolvedPrepData(
  workflow: string,
  status: TrackerEntry["status"],
  step: string | undefined,
  data: Record<string, string> | undefined,
): number {
  const entry: TrackerEntry = {
    workflow,
    timestamp: "",
    id: "",
    runId: "",
    status,
    ...(step ? { step } : {}),
    ...(data ? { data } : {}),
  };
  return isResolvedPrepEntry(entry) ? 1 : 0;
}

export function applyTrackerEntry(
  db: Database,
  entry: TrackerEntry,
  source: ProjectionSourceRef,
): void {
  if (!isTrackerEntry(entry)) {
    trackerWarn(
      `[apply] skipping invalid tracker entry workflow=${String((entry as TrackerEntry).workflow)} ` +
        `item=${String((entry as TrackerEntry).id)} status=${String((entry as TrackerEntry).status)} ` +
        `source=${source.path}:${source.line ?? "?"}`,
    );
    return;
  }
  const trackerDate = source.trackerDate ?? trackerDateFromTimestamp(entry.timestamp);
  const runId = getRunIdOr(entry);
  const eventMs = toMs(entry.timestamp);
  const dataJson = entry.data ? JSON.stringify(entry.data) : null;
  const typedDataJson = entry.typedData ? JSON.stringify(entry.typedData) : null;
  const inputJson = entry.input ? JSON.stringify(entry.input) : null;
  const now = new Date().toISOString();
  const isWork = entry.status !== "pending";
  const isTerminal =
    entry.status === "done" ||
    entry.status === "failed" ||
    entry.status === "skipped";

  const identity = { workflow: entry.workflow, trackerDate, itemId: entry.id, runId };
  const latest = { ...identity, status: entry.status, step: entry.step ?? null, eventTs: entry.timestamp,
    dataJson, error: entry.error ?? null };
  const event = { ...latest, parentRunId: entry.parentRunId ?? null, typedDataJson, inputJson };
  const s = stmts(db);
  transaction(db, () => {
    s.insertRunEvent.run({
      sourcePath: source.path,
      sourceGeneration: sourceGeneration(db, source),
      sourceLine: source.line ?? 0,
      sourceOffset: source.offset,
      ...event, eventMs, appliedAt: now,
    });
    const existingRun = s.selectRunExists.get(identity);
    s.upsertRun.run({
      ...event, firstWorkTs: isWork ? entry.timestamp : null,
      terminalAt: isTerminal ? entry.timestamp : null,
      updatedAt: now,
    });

    s.upsertItem.run({
      ...latest,
      resolvedPrep: isResolvedPrepData(entry.workflow, entry.status, entry.step, entry.data),
      emplId: extractEmplId(entry.data),
      updatedAt: now,
    });

    if (!existingRun) {
      s.assignNextRunOrdinalForRun.run({ workflow: entry.workflow, date: trackerDate, itemId: entry.id, runId });
    }
  });
}

export function applyLogEntry(
  db: Database,
  entry: LogEntry,
  source: ProjectionSourceRef,
): void {
  const trackerDate = source.trackerDate ?? trackerDateFromTimestamp(entry.ts);
  const runId = entry.runId;
  if (!runId) {
    return;
  }
  const tsMs = toMs(entry.ts);
  const now = new Date().toISOString();
  const s = stmts(db);
  transaction(db, () => {
    s.insertLog.run({
      sourcePath: source.path,
      sourceGeneration: sourceGeneration(db, source),
      sourceLine: source.line ?? 0,
      sourceOffset: source.offset,
      workflow: entry.workflow,
      trackerDate,
      itemId: entry.itemId,
      runId,
      level: entry.level,
      message: entry.message,
      ts: entry.ts,
      tsMs,
      rawJson: JSON.stringify(entry),
      appliedAt: now,
    });

    s.updateRunLogTs.run({
      workflow: entry.workflow,
      trackerDate,
      itemId: entry.itemId,
      runId,
      ts: entry.ts,
      message: entry.message,
      updatedAt: now,
    });
  });
}

function isScreenshotSessionEvent(
  event: SessionEvent | ScreenshotSessionEvent,
): event is ScreenshotSessionEvent {
  return event.type === "screenshot" && "files" in event;
}

export function applySessionEvent(
  db: Database,
  event: SessionEvent | ScreenshotSessionEvent,
  source: ProjectionSourceRef,
): void {
  if (isScreenshotSessionEvent(event)) {
    const screenshotEvent = event;
    const timestamp = screenshotEvent.timestamp;
    const tsMs = screenshotEvent.ts;
    const trackerDate = source.trackerDate ?? trackerDateFromTimestamp(timestamp);
    const inserted = stmts(db).insertSessionEvent.run({
      sourcePath: source.path,
      sourceGeneration: sourceGeneration(db, source),
      sourceLine: source.line ?? 0,
      sourceOffset: source.offset,
      trackerDate,
      eventType: screenshotEvent.type,
      workflowInstance: null,
      runId: screenshotEvent.runId,
      timestamp,
      tsMs,
      rawJson: JSON.stringify(screenshotEvent),
      appliedAt: new Date().toISOString(),
    });
    if (inserted.changes > 0) {
      applyScreenshotFiles(db, screenshotEvent, dirname(dirname(source.path)));
    }
    return;
  }

  const timestamp = event.timestamp;
  const tsMs = toMs(timestamp);
  const trackerDate = source.trackerDate ?? trackerDateFromTimestamp(timestamp);
  stmts(db).insertSessionEvent.run({
    sourcePath: source.path,
    sourceGeneration: sourceGeneration(db, source),
    sourceLine: source.line ?? 0,
    sourceOffset: source.offset,
    trackerDate,
    eventType: event.type,
    workflowInstance: event.workflowInstance ?? null,
    runId: event.runId ?? null,
    timestamp,
    tsMs,
    rawJson: JSON.stringify(event),
    appliedAt: new Date().toISOString(),
  });
}

function applyScreenshotFiles(
  db: Database,
  event: ScreenshotSessionEvent,
  trackerDir: string,
): void {
  const files = Array.isArray(event.files) ? event.files : [];

  let workflow: string | undefined;
  let itemId: string | undefined;
  let trackerDate: string | undefined;
  if (event.runId) {
    const s = stmts(db);
    const matchCount = s.countRunsForScreenshot.get(event.runId) as { n: number } | undefined;
    if (matchCount && matchCount.n > 1) {
      trackerWarn(
        `applyScreenshotFiles: run_id ${event.runId} matches ${matchCount.n} runs — using latest tracker row`,
      );
    }
    const run = s.selectRunForScreenshot.get(event.runId) as {
      workflow: string;
      item_id: string;
      tracker_date: string;
    } | undefined;
    if (run) {
      workflow = run.workflow;
      itemId = run.item_id;
      trackerDate = run.tracker_date;
    }
  }
  let registeredCount = 0;
  for (const file of files) {
    if (!file.path || !existsSync(file.path)) continue;
    registerLocalFile(db, {
      trackerDir,
      kind: "screenshot",
      mimeType: "image/png",
      path: file.path,
      originalName: basename(file.path),
      source: "screenshot-event",
      runId: event.runId,
      workflow,
      itemId,
      trackerDate,
      metadata: {
        system: file.system,
        label: event.label,
        step: event.step,
        kind: event.kind,
      },
    });
    registeredCount++;
  }
  if (registeredCount > 0) {
    stmts(db).updateRunScreenshotCount.run({
      delta: registeredCount,
      updatedAt: new Date().toISOString(),
      runId: event.runId,
    });
  }
}
