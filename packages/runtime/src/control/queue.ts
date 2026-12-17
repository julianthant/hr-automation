import { log } from "@hr-automation/tracker/log";
import { daemonsDir } from "@hr-automation/tracker/paths";
import { existsSync, readFileSync, readdirSync } from "fs";
import { join } from "path";
import {
  dateLocal,
  emitTrackerRow,
  emitTrackerRowForDate,
  listDatesForWorkflow,
  type StampedData,
  type TrackerEntry,
} from "@hr-automation/tracker/jsonl";
import { serializeValue } from "@hr-automation/tracker/jsonl-core";
import { readVisibleEntries, readVisibleEntriesForDate } from "@hr-automation/tracker/deletions/visible";
import { resolveRowArchetype } from "@hr-automation/domain/row-archetype";
import {
} from "../daemon/registry.js";
import { transaction } from "@hr-automation/platform/sqlite";
import { openControlDb } from "../control-db.js";
import { openControlStores, resolveControlTask } from "./shared.js";
import { isStateDbReady, openStateDb } from "@hr-automation/tracker/state/db";
import { queryPriorEntriesByKey } from "@hr-automation/tracker/state/queries";

export interface QueueBumpRequest {
  workflow: string;
  id: string;
  runId?: string;
}

export interface SaveDataRequest {
  workflow: string;
  id: string;
  date?: string;
  data: Record<string, unknown>;
}

export function buildQueueBumpHandler(dir: string) {
  return async (
    req: QueueBumpRequest,
  ): Promise<{ ok: true } | { ok: false; error: string; status?: number }> => {
    if (!req.workflow || !req.id) return { ok: false, error: "workflow and id are required" };
    const stores = openControlStores(dir);
    const task = resolveControlTask(stores.taskStore, req.workflow, req.id, req.runId);
    if (task) {
      if (task.state !== "queued") {
        return {
          ok: false as const,
          error: `cannot bump item in state ${task.state}`,
          status: 409,
        };
      }
      const now = new Date().toISOString();
      const bumpFn = (): number => transaction(stores.taskStore.db, () => {
        const row = stores.taskStore.db.prepare(`
          SELECT COALESCE(MAX(priority), 0) + 1 AS priority
          FROM tasks
          WHERE workflow = @workflow AND control_state = 'queued'
        `).get({ workflow: req.workflow }) as { priority: number };
        const info = stores.taskStore.db.prepare(`
          UPDATE tasks
          SET priority = @priority,
              updated_at = @now
          WHERE id = @taskId AND control_state = 'queued'
        `).run({ taskId: task.taskId, priority: row.priority, now });
        return info.changes;
      });
      return bumpFn() === 1
        ? { ok: true as const }
        : { ok: false as const, error: "item already claimed by a daemon", status: 409 };
    }
    return {
      ok: false as const,
      error: "task not found in SQLite control store",
      status: 404,
    };
  };
}

export function buildSaveDataHandler(dir: string) {
  return async (
    req: SaveDataRequest,
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!req.workflow || !req.id || !req.data || typeof req.data !== "object") {
      return { ok: false, error: "workflow, id, and data are required" };
    }
    const entries = (req.date
      ? readVisibleEntriesForDate(req.workflow, req.date, dir)
      : readVisibleEntries(req.workflow, dir)).filter((e) => e.id === req.id);
    if (entries.length === 0) {
      return { ok: false, error: `no tracker entry found for id=${req.id}` };
    }
    entries.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
    const latest = entries[0];
    if (latest.status === "pending" || latest.status === "running") {
      return {
        ok: false,
        error: `cannot save while entry is ${latest.status} — wait for it to finish`,
      };
    }
    const merged: Record<string, string> = { ...(latest.data ?? {}) };
    for (const [k, v] of Object.entries(req.data)) {
      merged[k] = serializeValue(v, k);
    }
    const priorArchetype = resolveRowArchetype(latest);
    const mergedStamped: StampedData = { ...merged, archetype: priorArchetype };
    const emission = {
      workflow: req.workflow,
      timestamp: new Date().toISOString(),
      id: req.id,
      ...(latest.runId ? { runId: latest.runId } : {}),
      ...(latest.parentRunId ? { parentRunId: latest.parentRunId } : {}),
      status: latest.status,
      ...(latest.step ? { step: latest.step } : {}),
      data: mergedStamped,
      ...(latest.error ? { error: latest.error } : {}),
    };
    if (req.date) {
      emitTrackerRowForDate(emission, req.date, dir);
    } else {
      emitTrackerRow(emission, dir);
    }
    return { ok: true };
  };
}

export interface PriorEntrySummary {
  id: string;
  runId?: string;
  status: string;
  step?: string;
  timestamp: string;
  date: string;
  data: Record<string, string>;
}

export interface FindPriorByKeyRequest {
  workflow: string;
  keyField: string;
  keyValue: string;
  excludeId?: string;
  days?: number;
}

export function findPriorEntriesByKey(
  workflow: string,
  keyField: string,
  keyValue: string,
  excludeId: string | undefined,
  dir: string,
  opts: { days?: number } = {},
): PriorEntrySummary[] {
  const days = Math.max(1, Math.min(opts.days ?? 90, 365));
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const cutoffMs = cutoff.getTime();
  const wantedValue = keyValue.trim();
  if (!wantedValue) return [];
  if (isStateDbReady(dir)) {
    try {
      const db = openStateDb(dir);
      const cutoffDate = dateLocal(cutoff);
      const rows = queryPriorEntriesByKey(db, {
        workflow,
        keyField,
        keyValue: wantedValue,
        excludeId,
        cutoffDate,
      });
      return rows.map((row) => ({
        id: row.id,
        runId: row.runId ?? undefined,
        status: row.status,
        step: row.step ?? undefined,
        timestamp: row.timestamp,
        date: row.date,
        data: row.data as Record<string, string>,
      }));
    } catch { log.debug("Queue history lookup failed") }
  }
  return findPriorInHistory(workflow, dir, cutoffMs, keyField, wantedValue, excludeId);
}

function findPriorInHistory(workflow: string, dir: string, cutoffMs: number, keyField: string, wantedValue: string, excludeId: string | undefined) {
  const allDates = listDatesForWorkflow(workflow, dir);
  const recentDates = allDates.filter((d) => {
    const t = new Date(d + "T00:00:00").getTime();
    return Number.isFinite(t) && t >= cutoffMs;
  });
  const latestById = new Map<string, { entry: TrackerEntry; date: string; }>();
  for (const date of recentDates) {
    const entries = readVisibleEntriesForDate(workflow, date, dir);
    for (const e of entries) {
      const value = e.data?.[keyField];
      if (!value || String(value).trim() !== wantedValue) continue;
      if (excludeId && e.id === excludeId) continue;
      if (e.status === "failed" && (e.step === "cancelled" || e.step === "discarded")) continue;
      const prev = latestById.get(e.id);
      if (!prev || prev.entry.timestamp < e.timestamp) {
        latestById.set(e.id, { entry: e, date });
      }
    }
  }
  return [...latestById.values()]
    .sort((a, b) => (a.entry.timestamp < b.entry.timestamp ? 1 : -1))
    .map(({ entry, date }) => ({
      id: entry.id,
      runId: entry.runId,
      status: entry.status,
      step: entry.step,
      timestamp: entry.timestamp,
      date,
      data: { ...(entry.data ?? {}) },
    }));
}

export function buildFindPriorByKeyHandler(dir: string) {
  return (
    req: FindPriorByKeyRequest,
  ): { ok: true; entries: PriorEntrySummary[] } | { ok: false; error: string } => {
    if (!req.workflow || !req.keyField || !req.keyValue) {
      return { ok: false, error: "workflow, keyField, and keyValue are required" };
    }
    const entries = findPriorEntriesByKey(
      req.workflow,
      req.keyField,
      req.keyValue,
      req.excludeId,
      dir,
      { days: req.days },
    );
    return { ok: true, entries };
  };
}

export async function resolveDaemonLogPath(
  pid: number,
  dir: string,
): Promise<string | null> {
  const d = daemonsDir(dir);
  if (!existsSync(d)) return null;
  for (const file of readdirSync(d)) {
    if (!file.endsWith(".lock.json")) continue;
    let lock: { pid?: number; workflow?: string };
    try {
      lock = JSON.parse(readFileSync(join(d, file), "utf8")) as typeof lock;
    } catch {
      continue;
    }
    if (lock.pid === pid && lock.workflow) {
      const logPath = join(d, `${lock.workflow}-${pid}.log`);
      return existsSync(logPath) ? logPath : null;
    }
  }
  return null;
}

export function readQueueDepth(workflow: string, dir: string): number {
  const { db } = openControlDb({ trackerDir: dir });
  const row = db.prepare(`
    SELECT COUNT(*) AS n FROM tasks
    WHERE workflow = ?
      AND control_state = 'queued'
      AND task_kind = 'workflow_item'
      AND source = 'daemon'
  `).get(workflow) as { n: number };
  return row?.n ?? 0;
}
