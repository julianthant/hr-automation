import {
  existsSync,
  statSync,
  watch as fsWatch,
} from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { dateLocal, type TrackerEntry } from "@hr-automation/tracker/jsonl";
import { rowFilePath } from "@hr-automation/tracker/paths";
import { makeTailState, tailIncremental, type TailState } from "@hr-automation/tracker/tail-incremental";
import { createWatcher } from "./child-file-watcher.js";
import { createOperatorDiscardError } from "@hr-automation/domain/discard-error";
import { openControlDb } from "./control-db.js";
import { createTaskStore, type ControlTaskStore, type TaskRow } from "./task-store/index.js";
import { errorMessage } from "@hr-automation/domain/errors";
import { log } from "@hr-automation/tracker/log";

export interface ChildOutcome {
  workflow: string;
  itemId: string;
  runId: string;
  status: "done" | "failed";
  data?: Record<string, string>;
  error?: string;
  terminalEntry?: TrackerEntry;
}

export interface WatchChildRunsOpts {
  workflow: string;
  expectedItemIds: string[];
  trackerDir?: string;
  date?: string;
  timeoutMs?: number;
  isTerminal?: (entry: TrackerEntry) => boolean;
  onProgress?: (outcome: ChildOutcome, remaining: number) => void;
  abortIfRowState?: {
    workflow: string;
    id: string;
    step: string;
    status?: string;
  };
  shouldAbort?: () => boolean;
  watcherFactory?: typeof fsWatch;
}

export type ChildWatchErrorKind = "timeout" | "cancelled" | "blocked-parent" | "infrastructure";

export class ChildWatchError extends Error {
  constructor(
    public readonly kind: ChildWatchErrorKind,
    message: string,
    public readonly pendingItemIds: readonly string[],
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ChildWatchError";
  }
}

export function isChildWatchError(error: unknown): error is ChildWatchError {
  return error instanceof ChildWatchError;
}

const DEFAULT_TIMEOUT_MS = 60 * 60_000;

const WATCH_CHILD_POLL_MS = 200;

interface AbortFileCache {
  path: string;
  size: number;
  mtimeMs: number;
  result: boolean;
  tailState: TailState;
  lastStepForId: string | undefined;
  lastStatusForId: string | undefined;
}

function readAbortRequestedCached(
  opts: WatchChildRunsOpts,
  dir: string,
  date: string,
  cache: { current: AbortFileCache | null },
): boolean {
  if (!opts.abortIfRowState) return false;
  const sentinel = opts.abortIfRowState;
  const abortFile = rowFilePath(sentinel.workflow, date, dir);
  if (!existsSync(abortFile)) {
    cache.current = null;
    return false;
  }
  let st;
  try {
    st = statSync(abortFile);
  } catch {
    return false;
  }
  const prev = cache.current;
  if (
    prev &&
    prev.path === abortFile &&
    prev.size === st.size &&
    prev.mtimeMs === st.mtimeMs
  ) {
    return prev.result;
  }
  const sameFile = prev?.path === abortFile;
  const tailState = sameFile && prev ? prev.tailState : makeTailState();
  let lastStepForId = sameFile && prev ? prev.lastStepForId : undefined;
  let lastStatusForId = sameFile && prev ? prev.lastStatusForId : undefined;
  if (sameFile && prev && st.size < prev.tailState.lastSize) {
    lastStepForId = undefined;
    lastStatusForId = undefined;
  }
  for (const line of tailIncremental(abortFile, tailState)) {
    let entry: TrackerEntry;
    try {
      entry = JSON.parse(line) as TrackerEntry;
    } catch {
      continue;
    }
    if (entry.id !== sentinel.id) continue;
    lastStepForId = entry.step;
    lastStatusForId = entry.status;
  }
  const result =
    lastStepForId === sentinel.step ||
    (sentinel.status !== undefined && lastStatusForId === sentinel.status);
  cache.current = {
    path: abortFile, size: st.size,
    mtimeMs: st.mtimeMs,
    result,
    tailState,
    lastStepForId,
    lastStatusForId,
  };
  return result;
}

async function maybeWatchSqliteChildRuns(
  opts: WatchChildRunsOpts,
  dir: string,
): Promise<ChildOutcome[] | null> {
  const selection = openChildTasks(opts, dir)
  if (!selection) return null
  const { controlDb, taskStore, tasks } = selection
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollMs = WATCH_CHILD_POLL_MS;
  const started = Date.now();
  const outcomes: ChildOutcome[] = [];
  const seen = new Set<string>();
  const abortCache: { current: AbortFileCache | null } = { current: null };
  const dateForAbort = opts.date ?? dateLocal();
  const isTerminalFn = opts.isTerminal ?? ((e: TrackerEntry) => e.status === "done" || e.status === "failed");
  try {
    for (;;) {
      rejectIfDiscardRequested(opts);
      if (readAbortRequestedCached(opts, dir, dateForAbort, abortCache)) {
        throw new ChildWatchError(
          "cancelled",
          `watchChildRuns aborted by parent row state (${opts.abortIfRowState!.workflow}/${opts.abortIfRowState!.id} step="${opts.abortIfRowState!.step}")`,
          tasks.filter((task) => !seen.has(task.itemId)).map((task) => task.itemId),
        );
      }
      collectTerminalChildren(tasks, seen, taskStore, opts, isTerminalFn, outcomes);
      if (seen.size === tasks.length) return outcomes;
      const remainingTaskIds = tasks.filter((t) => !seen.has(t.itemId)).map((t) => t.taskId);
      const blockedParentId = findBlockedParentBatch(taskStore.db, remainingTaskIds);
      if (blockedParentId) {
        throw new ChildWatchError(
          "blocked-parent",
          `watchChildRuns blocked by parent task ${blockedParentId}`,
          tasks.filter((task) => !seen.has(task.itemId)).map((task) => task.itemId),
        );
      }
      if (Date.now() - started > timeoutMs) {
        const waiting = tasks.filter((task) => !seen.has(task.itemId)).map((task) => task.itemId).join(", ");
        throw new ChildWatchError(
          "timeout",
          `watchChildRuns timeout (${timeoutMs}ms) — still waiting for: ${waiting}`,
          tasks.filter((task) => !seen.has(task.itemId)).map((task) => task.itemId),
        );
      }
      await sleep(pollMs);
    }
  } finally {
    controlDb.close();
  }
}

function openChildTasks(opts: WatchChildRunsOpts, dir: string) {
  let controlDb: ReturnType<typeof openControlDb> | null = null;
  let taskStore: ReturnType<typeof createTaskStore>;
  let tasks: TaskRow[];
  try {
    controlDb = openControlDb({ trackerDir: dir });
    taskStore = createTaskStore(controlDb);
    const byItem = new Map(
      taskStore
        .listTasksForWorkflow(opts.workflow)
        .filter((task) => opts.expectedItemIds.includes(task.itemId))
        .map((task) => [task.itemId, task]),
    );
    if (byItem.size !== opts.expectedItemIds.length) {
      controlDb.close();
      return null;
    }
    tasks = opts.expectedItemIds.map((itemId) => byItem.get(itemId)!).filter(Boolean);
  } catch (error) {
    controlDb?.close();
    throw new ChildWatchError(
      "infrastructure",
      `watchChildRuns could not read authoritative child tasks: ${errorMessage(error)}`,
      opts.expectedItemIds,
      { cause: error },
    );
  }
  return { controlDb, taskStore, tasks }
}
interface FreshTaskState {
  taskId: string;
  itemId: string;
  workflow: string;
  runId: string | null;
  state: string;
  error: string | null;
}

function collectTerminalChildren(tasks: TaskRow[], seen: Set<string>, taskStore: ControlTaskStore, opts: WatchChildRunsOpts, isTerminalFn: (entry: TrackerEntry) => boolean, outcomes: ChildOutcome[]) {
  const pendingTasks = tasks.filter((t) => !seen.has(t.itemId));
  const freshMap = batchGetTaskStates(taskStore.db, pendingTasks.map((t) => t.taskId));
  const newlyTerminal: Array<{ itemId: string; workflow: string; runId: string | null; state: string; error: string | null; }> = [];
  for (const task of pendingTasks) {
    const fresh = freshMap.get(task.taskId);
    if (!fresh || !sqliteTaskStatus(fresh)) continue;
    newlyTerminal.push(fresh);
  }
  const projectionMap = newlyTerminal.length > 0
    ? batchGetItemProjections(taskStore.db, opts.workflow, newlyTerminal.map((f) => f.itemId))
    : new Map<string, { data: Record<string, string>; error?: string; }>();
  for (const fresh of newlyTerminal) {
    const status = sqliteTaskStatus(fresh)!;
    const projected = projectionMap.get(fresh.itemId) ?? null;
    const synthetic: TrackerEntry = {
      workflow: fresh.workflow,
      id: fresh.itemId,
      runId: fresh.runId ?? undefined,
      timestamp: new Date().toISOString(),
      status,
      data: projected?.data ?? {},
      error: projected?.error ?? (fresh.error ?? undefined),
    };
    if (!isTerminalFn(synthetic)) continue;
    const outcome: ChildOutcome = {
      workflow: fresh.workflow,
      itemId: fresh.itemId,
      runId: fresh.runId ?? "",
      status,
      data: synthetic.data,
      error: synthetic.error,
      terminalEntry: synthetic,
    };
    outcomes.push(outcome);
    seen.add(fresh.itemId);
    opts.onProgress?.(outcome, tasks.length - outcomes.length);
  }
}

function batchGetTaskStates(
  db: ReturnType<typeof createTaskStore>["db"],
  taskIds: string[],
): Map<string, FreshTaskState> {
  if (taskIds.length === 0) return new Map();
  const placeholders = taskIds.map(() => "?").join(", ");
  const rows = db.prepare(
    `SELECT id, item_id, workflow, run_id, control_state, terminal_error FROM tasks WHERE id IN (${placeholders})`,
  ).all(...taskIds) as Array<{
    id: string;
    item_id: string;
    workflow: string;
    run_id: string | null;
    control_state: string | null;
    terminal_error: string | null;
  }>;
  const out = new Map<string, FreshTaskState>();
  for (const row of rows) {
    out.set(row.id, {
      taskId: row.id,
      itemId: row.item_id,
      workflow: row.workflow,
      runId: row.run_id,
      state: row.control_state ?? "queued",
      error: row.terminal_error,
    });
  }
  return out;
}

function batchGetItemProjections(
  db: ReturnType<typeof createTaskStore>["db"],
  workflow: string,
  itemIds: string[],
): Map<string, { data: Record<string, string>; error?: string }> {
  if (itemIds.length === 0) return new Map();
  const placeholders = itemIds.map(() => "?").join(", ");
  const rows = db.prepare(
    `SELECT item_id, latest_data_json, latest_error FROM items WHERE workflow = ? AND item_id IN (${placeholders})`,
  ).all(workflow, ...itemIds) as Array<{
    item_id: string;
    latest_data_json: string | null;
    latest_error: string | null;
  }>;
  const out = new Map<string, { data: Record<string, string>; error?: string }>();
  for (const row of rows) {
    out.set(row.item_id, {
      data: parseStringRecord(row.latest_data_json, `item ${row.item_id} (workflow ${workflow})`),
      ...(row.latest_error ? { error: row.latest_error } : {}),
    });
  }
  return out;
}

function findBlockedParentBatch(
  db: ReturnType<typeof createTaskStore>["db"],
  taskIds: string[],
): string | null {
  if (taskIds.length === 0) return null;
  const placeholders = taskIds.map(() => "?").join(", ");
  const row = db.prepare(`
    SELECT t.id AS task_id
    FROM task_dependencies td
    JOIN tasks t ON t.id = td.parent_task_id
    WHERE td.child_task_id IN (${placeholders})
      AND t.control_state IN ('blocked', 'failed', 'cancelled')
    LIMIT 1
  `).get(...taskIds) as { task_id: string } | undefined;
  return row ? row.task_id : null;
}

function parseStringRecord(raw: string | null, context?: string): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") out[key] = value;
      else if (value !== undefined && value !== null) out[key] = String(value);
    }
    return out;
  } catch (err) {
    log.warn(
      `watch-child-runs: failed to parse stored data JSON${context ? ` for ${context}` : ""}: ${errorMessage(err)}`,
    );
    return {};
  }
}

function sqliteTaskStatus(task: { state: string }): "done" | "failed" | null {
  if (task.state === "done") return "done";
  if (task.state === "failed" || task.state === "cancelled" || task.state === "blocked") return "failed";
  return null;
}

function rejectIfDiscardRequested(opts: WatchChildRunsOpts): void {
  if (opts.shouldAbort?.()) throw createOperatorDiscardError();
}

export async function watchChildRuns(opts: WatchChildRunsOpts): Promise<ChildOutcome[]> {
  const dir = opts.trackerDir ?? ".tracker";
  const date = opts.date ?? dateLocal();
  const sentinel = opts.abortIfRowState;
  if (sentinel && readAbortRequestedCached(opts, dir, date, { current: null })) {
    throw new ChildWatchError(
      "cancelled",
      `watchChildRuns aborted by parent row state (${sentinel.workflow}/${sentinel.id} step="${sentinel.step}")`,
      [...opts.expectedItemIds],
    );
  }
  const sqliteOutcomes = await maybeWatchSqliteChildRuns(opts, dir);
  if (sqliteOutcomes) return sqliteOutcomes;
  return watchFileRows(opts, dir, date);
}

function watchFileRows(opts: WatchChildRunsOpts, dir: string, date: string) {
  const file = rowFilePath(opts.workflow, date, dir);
  const expected = new Set(opts.expectedItemIds);
  const totalExpected = expected.size;
  const isTerminal = opts.isTerminal ?? ((e: TrackerEntry) => e.status === "done" || e.status === "failed");
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const watchFile = opts.watcherFactory ?? fsWatch;
  const outcomes: ChildOutcome[] = [];
  const tailState = makeTailState();
  return new Promise<ChildOutcome[]>((resolve, reject) => {
    let finalized = false;
    const abortCache: { current: AbortFileCache | null } = { current: null };
    const cleanup = (): void => {
      finalized = true;
      watcher.close();
      clearInterval(pollHandle);
      clearTimeout(timeoutHandle);
    };
    const ingestLines = createLineReader(expected, isTerminal, outcomes, totalExpected, opts);
    const checkFile = (): void => {
      if (finalized) return;
      try {
        rejectIfDiscardRequested(opts);
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      if (!existsSync(file)) return;
      ingestLines(tailIncremental(file, tailState));
      if (expected.size === 0) {
        cleanup();
        resolve(outcomes);
      }
    };
    const watcher = createWatcher(file, watchFile, checkFile);
    const checkAbort = createAbortCheck(opts, dir, date, abortCache, expected, cleanup, reject);
    const timeoutHandle = setTimeout(() => {
      if (finalized) return;
      cleanup();
      const stillWaiting = Array.from(expected).join(", ");
      reject(new ChildWatchError(
        "timeout",
        `watchChildRuns timeout (${timeoutMs}ms) — still waiting for: ${stillWaiting}`,
        Array.from(expected),
      ));
    }, timeoutMs);
    timeoutHandle.unref?.();
    const pollHandle = setInterval(() => {
      checkFile();
      if (!finalized) checkAbort();
      if (!finalized) watcher.start();
    }, WATCH_CHILD_POLL_MS);
    pollHandle.unref?.();
    if (!finalized) watcher.start();
    checkFile();
    if (finalized) return;
    checkAbort();
  });
}

function createAbortCheck(
  opts: WatchChildRunsOpts, dir: string, date: string, abortCache: { current: AbortFileCache | null },
  expected: Set<string>, cleanup: () => void, reject: (error: Error) => void,
) {
  return () => {
    try {
      rejectIfDiscardRequested(opts);
    } catch (err) {
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    const sentinel = opts.abortIfRowState;
    if (!sentinel) return;
    if (!readAbortRequestedCached(opts, dir, date, abortCache)) return;
    cleanup();
    reject(new ChildWatchError(
      "cancelled",
      `watchChildRuns aborted by parent row state (${sentinel.workflow}/${sentinel.id} step="${sentinel.step}")`,
      Array.from(expected),
    ));
  };
}

function createLineReader(expected: Set<string>, isTerminal: (entry: TrackerEntry) => boolean, outcomes: ChildOutcome[], totalExpected: number, opts: WatchChildRunsOpts) {
  return (lines: string[]): void => {
    for (const line of lines) {
      if (!line) continue;
      let entry: TrackerEntry;
      try {
        entry = JSON.parse(line) as TrackerEntry;
      } catch {
        continue;
      }
      if (!entry.id || !expected.has(entry.id)) continue;
      if (!isTerminal(entry)) continue;
      const outcome: ChildOutcome = {
        workflow: entry.workflow,
        itemId: entry.id,
        runId: entry.runId ?? "",
        status: entry.status as "done" | "failed",
        data: entry.data,
        error: entry.error,
        terminalEntry: entry,
      };
      outcomes.push(outcome);
      expected.delete(entry.id);
      const remaining = totalExpected - outcomes.length;
      if (opts.onProgress) {
        try { opts.onProgress(outcome, remaining); } catch { log.debug("Child progress callback failed") }
      }
    }
  };
}
