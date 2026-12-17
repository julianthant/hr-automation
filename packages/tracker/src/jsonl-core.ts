import type { TrackerEntry, TypedValue } from "@hr-automation/domain/tracker-entry";
export { toTypedValue, type TrackerEntry, type TypedValue } from "@hr-automation/domain/tracker-entry";
import { registerDashboardCacheReset } from "./test-caches.js";
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "fs";
import { createInterface } from "node:readline";

import type { StructuredLogEvent } from "@hr-automation/domain/log-events";
import { deriveRowArchetype, type RowArchetype, type WorkflowArchetype } from "@hr-automation/domain/row-archetype";
import { trackerWarn } from "./log-sink.js";
import { logFilePath, rowFilePath, rowsDir, parseWorkflowDateFilename } from "./paths.js";

export const DEFAULT_DIR = ".tracker";

export function dateLocal(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function trackerDateForTimestamp(timestamp: string): string {
  return dateLocal(new Date(timestamp));
}

export interface LogEntry extends Omit<Partial<StructuredLogEvent>, "level" | "message"> {
  workflow: string;
  itemId: string;
  runId?: string;
  level: "step" | "success" | "error" | "waiting" | "warn" | "debug";
  message: string;
  ts: string;
}

export function getLogsJsonlPathForDate(workflow: string, dir: string, date: string): string {
  return logFilePath(workflow, date, dir);
}

function getLogsJsonlPath(workflow: string, dir: string): string {
  return logFilePath(workflow, dateLocal(), dir);
}

const PARSE_CACHE_MAX = 64;
type JsonlCachedLine = { lineNum: number; value: unknown };
type ParseCacheEntry = { mtimeMs: number; size: number; entries: JsonlCachedLine[] };
const parseCache = new Map<string, ParseCacheEntry>();

export interface ReadJsonlOpts<T> {

  validate?: (raw: unknown, ctx: { file: string; lineNum: number }) => raw is T;
}

function materializeJsonlEntries<T>(path: string, entries: JsonlCachedLine[], opts?: ReadJsonlOpts<T>): T[] {
  const out: T[] = [];
  for (const entry of entries) {
    if (opts?.validate && !opts.validate(entry.value, { file: path, lineNum: entry.lineNum })) {
      trackerWarn(`[jsonl] skipping invalid line ${entry.lineNum} in ${path}`);
      continue;
    }
    out.push(entry.value as T);
  }
  return out;
}

export function readJsonlCached<T>(path: string, opts?: ReadJsonlOpts<T>): T[] {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  const cached = parseCache.get(path);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {

    parseCache.delete(path);
    parseCache.set(path, cached);
    return materializeJsonlEntries(path, cached.entries, opts);
  }
  const entries: JsonlCachedLine[] = [];
  const lines = readFileSync(path, "utf-8").split("\n");
  for (const [idx, line] of lines.entries()) {
    if (!line) continue;
    const lineNum = idx + 1;
    try {
      entries.push({ lineNum, value: JSON.parse(line) as unknown });
    } catch (err) {
      if (!opts?.validate) throw err;
      trackerWarn(`[jsonl] skipping malformed JSON line ${lineNum} in ${path}: ${(err as Error).message}`);
    }
  }

  parseCache.delete(path);
  parseCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, entries });
  if (parseCache.size > PARSE_CACHE_MAX) {
    const oldestKey = parseCache.keys().next().value;
    if (oldestKey !== undefined) parseCache.delete(oldestKey);
  }
  return materializeJsonlEntries(path, entries, opts);
}

export async function* readJsonlStream<T>(path: string): AsyncIterable<T> {
  if (!existsSync(path)) return;
  const lines = createInterface({
    input: createReadStream(path, { encoding: "utf-8" }),
    crlfDelay: Infinity,
  });
  try {
    for await (const line of lines) {
      if (!line) continue;
      yield JSON.parse(line) as T;
    }
  } finally {
    lines.close();
  }
}

export function __resetParseCacheForTests(): void {
  parseCache.clear();
}
registerDashboardCacheReset(__resetParseCacheForTests);

export function __getParseCacheSizeForTests(): number {
  return parseCache.size;
}

export function readLogEntries(
  workflow: string,
  itemId?: string,
  dir: string = DEFAULT_DIR,
): LogEntry[] {
  const all = readJsonlCached<LogEntry>(getLogsJsonlPath(workflow, dir), { validate: isLogEntry });
  if (itemId) return all.filter((e) => e.itemId === itemId);
  return all;
}

export type StampedData = Record<string, string> & { archetype: RowArchetype };

export interface TrackerRowEmission {
  workflow: string;
  timestamp: string;
  id: string;
  runId?: string;
  parentRunId?: string;
  status: TrackerEntry["status"];
  step?: string;
  data: StampedData;
  typedData?: Record<string, TypedValue>;
  input?: Record<string, unknown>;
  error?: string;
}

export function stampArchetypeForRow(
  data: Record<string, string>,
  args: { workflowArchetype: WorkflowArchetype; parentRunId?: string } | { override: RowArchetype },
): StampedData {
  if ("override" in args) {
    return { ...data, archetype: args.override };
  }
  return { ...data, archetype: deriveRowArchetype(args.workflowArchetype, args.parentRunId) };
}

const TRACKER_ENTRY_STATUSES = new Set<TrackerEntry["status"]>(["pending", "running", "done", "failed", "skipped"]);

export const LOG_ENTRY_LEVELS = new Set<LogEntry["level"]>(["step", "success", "error", "waiting", "warn", "debug"]);

export function isLogEntry(value: unknown): value is LogEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.workflow === "string" &&
    entry.workflow.length > 0 &&
    typeof entry.itemId === "string" &&
    entry.itemId.length > 0 &&
    typeof entry.level === "string" &&
    LOG_ENTRY_LEVELS.has(entry.level as LogEntry["level"]) &&
    typeof entry.message === "string" &&
    typeof entry.ts === "string" &&
    entry.ts.length > 0
  );
}

export function isTrackerEntryStatus(value: unknown): value is TrackerEntry["status"] {
  return typeof value === "string" && TRACKER_ENTRY_STATUSES.has(value as TrackerEntry["status"]);
}

export function isTrackerEntry(value: unknown): value is TrackerEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.workflow === "string" &&
    entry.workflow.length > 0 &&
    typeof entry.id === "string" &&
    entry.id.length > 0 &&
    typeof entry.timestamp === "string" &&
    entry.timestamp.length > 0 &&
    isTrackerEntryStatus(entry.status)
  );
}

function getTrackerJsonlPath(workflow: string, dir: string): string {
  return rowFilePath(workflow, dateLocal(), dir);
}

const DOB_KEYS: ReadonlySet<string> = new Set(["dob", "dateOfBirth", "birthdate"]);

export function serializeValue(v: unknown, key?: string): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {

    return key && DOB_KEYS.has(key) ? v.toISOString().slice(0, 10) : v.toISOString();
  }
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") {
    return String(v);
  }
  try {
    return JSON.stringify(v) ?? "[unserializable value]";
  } catch {
    return "[unserializable value]";
  }
}

type RunIdFallbackTarget = { runId?: string } & ({ id: string } | { itemId: string });

export function getRunIdOr(e: RunIdFallbackTarget): string {
  const itemId = "id" in e ? e.id : e.itemId;
  return e.runId || `${itemId}#1`;
}

export function byTimestampAsc<T extends { timestamp: string }>(a: T, b: T): number {
  return a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0;
}

export function parseTrackerFilename(name: string): { workflow: string; date: string } | null {

  return parseWorkflowDateFilename(name);
}

export function readEntries(workflow: string, dir: string = DEFAULT_DIR): TrackerEntry[] {
  return readJsonlCached<TrackerEntry>(getTrackerJsonlPath(workflow, dir), { validate: isTrackerEntry });
}

export function listWorkflows(dir: string = DEFAULT_DIR): string[] {
  const rows = rowsDir(dir);
  if (!existsSync(rows)) return [];
  const out = new Set<string>();
  for (const f of readdirSync(rows)) {
    const parsed = parseTrackerFilename(f);
    if (parsed) out.add(parsed.workflow);
  }
  return [...out];
}

export function listDatesForWorkflow(workflow: string, dir: string = DEFAULT_DIR): string[] {
  const rows = rowsDir(dir);
  if (!existsSync(rows)) return [];
  return readdirSync(rows)
    .map(parseTrackerFilename)
    .filter((parsed): parsed is { workflow: string; date: string } => parsed?.workflow === workflow)
    .map((parsed) => parsed.date)
    .sort()
    .reverse();
}

export function readEntriesForDate(
  workflow: string,
  date: string,
  dir: string = DEFAULT_DIR,
): TrackerEntry[] {
  return readJsonlCached<TrackerEntry>(rowFilePath(workflow, date, dir), { validate: isTrackerEntry });
}

export function isTerminalTrackerEntryStatus(e: TrackerEntry): boolean {
  return e.status === "done" || e.status === "failed" || e.status === "skipped";
}

export function findLatestEntryForRunOnDate(
  workflow: string,
  itemId: string,
  runId: string,
  date: string,
  dir: string = DEFAULT_DIR,
): TrackerEntry | undefined {
  const rows = readEntriesForDate(workflow, date, dir).filter((e) => e.id === itemId && e.runId === runId);
  if (rows.length === 0) return undefined;
  return rows[rows.length - 1];
}

export function readLogEntriesForDate(
  workflow: string,
  itemId: string | undefined,
  date: string,
  dir: string = DEFAULT_DIR,
): LogEntry[] {
  const all = readJsonlCached<LogEntry>(getLogsJsonlPathForDate(workflow, dir, date), { validate: isLogEntry });
  if (itemId) return all.filter((e) => e.itemId === itemId);
  return all;
}

export function readRunsForId(
  workflow: string,
  id: string,
  date?: string,
  dir: string = DEFAULT_DIR,
): { runId: string; status: string; step?: string; timestamp: string; data?: Record<string, unknown> }[] {
  const all = date ? readEntriesForDate(workflow, date, dir) : readEntries(workflow, dir);
  const runs = new Map<string, {
    entry: TrackerEntry;
    firstTs: string;
    step?: string;
    data?: Record<string, unknown>;
  }>();
  for (const e of all) {
    if (e.id !== id) continue;
    const rid = getRunIdOr(e);
    const existing = runs.get(rid);
    const next = existing ?? { entry: e, firstTs: e.timestamp };
    next.entry = e;
    if (e.timestamp < next.firstTs) next.firstTs = e.timestamp;
    if (e.step) next.step = e.step;
    if (e.data && Object.keys(e.data).length > 0) next.data = e.data;
    runs.set(rid, next);
  }

  const raw = [...runs.entries()]
    .map(([rid, run]) => {
      return {
        runId: rid,
        status: run.entry.status,
        step: run.step,
        timestamp: run.entry.timestamp,
        ...(run.data ? { data: run.data } : {}),
      };
    })

    .sort((a, b) => {
      const at = runs.get(a.runId)?.firstTs ?? a.timestamp;
      const bt = runs.get(b.runId)?.firstTs ?? b.timestamp;
      return at < bt ? -1 : at > bt ? 1 : 0;
    });

  if (raw.length <= 1) return raw;

  const newestIdx = raw.length - 1;
  return raw.map((r, i) => {
    if (i === newestIdx) return r;
    if (r.status === "pending" || r.status === "running") {
      return { ...r, status: "failed", step: r.step ?? "interrupted" };
    }
    return r;
  });
}
