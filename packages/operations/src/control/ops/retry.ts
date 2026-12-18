import { existsSync } from "fs";
import { RetryTaskBecameActiveError } from "@hr-automation/runtime/task-store";
import { listRosters, resolveRosterDirs } from "@hr-automation/services/matching/roster-loader";
import { byTimestampAsc, type TrackerEntry } from "@hr-automation/tracker/jsonl";
import { readVisibleEntries } from "@hr-automation/tracker/deletions/visible";
import { findLatestEntryForPredicate } from "@hr-automation/tracker/find-latest-entry";
import { enqueueFromHttp } from "../../dispatch.js";
import { taskBrowserMode } from "@hr-automation/runtime/worker-browser-mode";
import { ensureDaemonsAvailable } from "@hr-automation/runtime/daemon/client";
import type { Database } from "@hr-automation/platform/sqlite";
import {
  findRetryInputFromTaskStore,
  readEntriesForRetryItem,
  selectRetryInputFromEntries,
} from "@hr-automation/runtime/find-input";
import {
  openControlStores,
  appendQueueEnqueueAudit,
} from "@hr-automation/runtime/control/shared";
import { emitInheritedRow, findInheritedPriorEntry } from "@hr-automation/tracker/emit-inherited";
import { log } from "@hr-automation/tracker/log";
import { openControlDb } from "@hr-automation/runtime/control-db";
import { readOcrPrepareInput } from "@hr-automation/tracker/state/ocr-prepare-input-store";

export interface RetryRequest {
  workflow: string;
  id: string;
  runId?: string;
  date?: string;
  parentRunId?: string;
}

export interface RunWithDataRequest {
  workflow: string;
  id: string;
  data: Record<string, unknown>;
  runId?: string;
  date?: string;
  parentRunId?: string;
}

export interface RetryBulkRequest {
  workflow: string;
  ids?: string[];
  items?: Array<{ id: string; runId?: string }>;
  date?: string;
  parentRunId?: string;
}

type ReEnqueueResult = { ok: true } | { ok: false; error: string };
type EntryReEnqueueRequest = RetryRequest | RunWithDataRequest;

const IN_PROCESS_WORKFLOWS = new Set(["ocr", "sharepoint-download"]);

export function resolveRetryRosterPath(dir: string, storedRosterPath: string | undefined): string | undefined {
  if (!storedRosterPath) return findLatestDownloadedRosterPath(dir);
  if (existsSync(storedRosterPath)) return storedRosterPath;
  throw new Error(
    `retry: stored roster path no longer exists at "${storedRosterPath}" — refusing to substitute the most-recently-downloaded roster, which could resolve this retry against a different person's roster`,
  );
}

function findLatestDownloadedRosterPath(dir: string): string | undefined {
  const latest = resolveRosterDirs(dir)
    .flatMap((rosterDir) => listRosters(rosterDir))
    .sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
  return latest?.path;
}

export type FindEntryInputResult =
  | {
      input: Record<string, unknown>;
      latestParentRunId?: string;
      mergedEntryStrings: Record<string, string>;
    }
  | { error: string };

function mergeAccumulatedTrackerStrings(rows: TrackerEntry[]): Record<string, string> {
  const entries = rows.filter((e) => e.data);
  if (entries.length === 0) return {};
  entries.sort(byTimestampAsc);
  const merged: Record<string, string> = {};
  for (const e of entries) {
    for (const [k, v] of Object.entries(e.data ?? {})) {
      if (k === "__name" || k === "__id" || k === "instance") continue;
      if (v === undefined || v === null || v === "") continue;
      merged[k] = String(v);
    }
  }
  return merged;
}

function extractLatestParentRunId(rows: TrackerEntry[]): string | undefined {
  if (rows.length === 0) return undefined;
  const sorted = [...rows].sort(byTimestampAsc);
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i].parentRunId;
    if (typeof p === "string" && p.length > 0) return p;
  }
  return undefined;
}

export function findEntryInput(
  workflow: string,
  id: string,
  runId: string | undefined,
  dir: string,
  date?: string,
): FindEntryInputResult {
  let input: Record<string, unknown> | undefined;
  if (runId) {
    const fromTask = findRetryInputFromTaskStore(runId, dir);
    if (fromTask) input = fromTask;
  }
  const { allForId, scoped } = readEntriesForRetryItem(workflow, id, runId, dir, date);
  if (!input) {
    input = selectRetryInputFromEntries(scoped);
  }
  if (!input) {
    if (scoped.length === 0) {
      return { error: `no tracker entry found for id=${id}` };
    }
    return { error: "no input or data found to reconstruct retry payload" };
  }
  return {
    input,
    latestParentRunId: extractLatestParentRunId(runId ? scoped : allForId),
    mergedEntryStrings: mergeAccumulatedTrackerStrings(allForId),
  };
}

function asRecordInput(input: unknown): Record<string, unknown> | null {
  return input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : null;
}

interface RetryTaskSnapshot {
  taskId: string;
  workflow: string;
  itemId: string;
  parentRunId: string | null;
  inputJson: string | null;
  originalInputJson: string | null;
  controlState: string | null;
}

function findRetryTaskSnapshot(
  db: Database,
  workflow: string,
  id: string,
  runId: string,
): RetryTaskSnapshot | null {
  const row = db.prepare(`
    SELECT
      t.id AS taskId,
      t.workflow,
      t.item_id AS itemId,
      t.parent_run_id AS parentRunId,
      t.input_json AS inputJson,
      t.original_input_json AS originalInputJson,
      t.control_state AS controlState
    FROM task_attempts a
    JOIN tasks t ON t.id = a.task_id
    WHERE a.run_id = @runId
    LIMIT 1
  `).get({ runId }) as RetryTaskSnapshot | undefined;
  if (!row || row.workflow !== workflow || row.itemId !== id) return null;
  return row;
}

const ACTIVE_STATES_BLOCKING_RETRY = new Set(["claimed", "running", "cancel_requested", "cancelling"]);

export function findLatestEntryData(
  workflow: string,
  id: string,
  dir: string,
): Record<string, string> {
  const rows = readVisibleEntries(workflow, dir).filter((e) => e.id === id && e.data);
  return mergeAccumulatedTrackerStrings(rows);
}

export function findLatestParentRunId(
  workflow: string,
  id: string,
  dir: string,
): string | undefined {
  const { allForId } = readEntriesForRetryItem(workflow, id, undefined, dir);
  return extractLatestParentRunId(allForId);
}

interface ReEnqueueOptions {
  prefilledData?: Record<string, unknown>;
  parentRunId?: string;
}

async function reEnqueueEntry(
  workflow: string,
  id: string,
  runId: string | undefined,
  dir: string,
  options?: ReEnqueueOptions,
  date?: string,
): Promise<ReEnqueueResult> {
  const prefilledData = options?.prefilledData;
  const requestedParent = options?.parentRunId;

  const wf = workflow.trim().replace(/\/+$/, "");
  if (!wf || !id) return { ok: false, error: "workflow and id are required" };

  let resolvedRunId = runId;
  if (!resolvedRunId && !prefilledData) {
    const latest = findLatestEntryForPredicate({
      workflow: wf,
      trackerDir: dir,
      lookbackDays: 7,
      predicate: (e) => e.id === id && typeof e.runId === "string" && e.runId.length > 0,
    });
    if (latest?.runId) {
      resolvedRunId = latest.runId;
      log.step(`[retry] resolved missing runId for ${wf}/${id} → ${resolvedRunId} (latest tracker entry)`);
    }
  }

  if (resolvedRunId && !prefilledData) {
    const stores = openControlStores(dir);
    const deleted = stores.taskStore.db.prepare(`
      SELECT 1
      FROM deletion_tombstones
      WHERE workflow = @workflow AND item_id = @itemId AND run_id = @runId
        AND (@trackerDate IS NULL OR tracker_date = @trackerDate)
      LIMIT 1
    `).get({ workflow: wf, itemId: id, runId: resolvedRunId, trackerDate: date ?? null });
    if (deleted) {
      return {
        ok: false,
        error: `cannot retry deleted run workflow=${wf} id=${id} runId=${resolvedRunId}`,
      };
    }
    const task = findRetryTaskSnapshot(stores.taskStore.db, wf, id, resolvedRunId);
    if (task) {
      if (task.controlState && ACTIVE_STATES_BLOCKING_RETRY.has(task.controlState)) {
        return {
          ok: false,
          error: `item is currently ${task.controlState} — cancel the active attempt before retrying (runId=${resolvedRunId})`,
        };
      }
      const originalInput = stores.taskStore.findOriginalInputForRunId(resolvedRunId);
      const input = asRecordInput(originalInput);
      if (!input) {
        if (task.originalInputJson === null && task.inputJson === null) {
          return {
            ok: false,
            error: `retry: no original_input_json AND no current input_json for runId=${resolvedRunId} — task row is corrupt and cannot be retried.`,
          };
        }
        return {
          ok: false,
          error: `retry: tasks.original_input_json missing for runId=${resolvedRunId} — every row must be stamped at enqueue (Contract 2). This is a bug, not a legacy state.`,
        };
      }
      log.step(
        `[retry] enqueueing ${wf}/${id} from runId=${resolvedRunId} with pristine original input keys=[${Object.keys(input).sort().join(", ")}]`,
      );
      const resolvedParent =
        requestedParent ??
        task.parentRunId ??
        extractLatestParentRunId(readEntriesForRetryItem(wf, id, resolvedRunId, dir, date).scoped);
      const priorEntry = findInheritedPriorEntry({
        workflow: wf,
        trackerDir: dir,
        id,
        inheritFrom: { id, runId: resolvedRunId },
        db: stores.taskStore.db,
      });
      if (!priorEntry) {
        return {
          ok: false,
          error: `cannot retry: prior tracker row is missing for workflow=${wf} id=${id} runId=${resolvedRunId}`,
        };
      }
      let retried: ReturnType<typeof stores.taskStore.retryTaskFromAttempt>;
      try {
        retried = stores.taskStore.retryTaskFromAttempt({
          runId: resolvedRunId,
          blockedControlStates: [...ACTIVE_STATES_BLOCKING_RETRY],
        });
      } catch (err) {
        if (err instanceof RetryTaskBecameActiveError) {
          return {
            ok: false,
            error: `item became ${err.controlState} while retrying (a daemon claimed it) — cancel the active attempt before retrying (runId=${resolvedRunId})`,
          };
        }
        throw err;
      }
      resetRetriedOcrDependencies(stores.taskStore.db, retried.taskId);
      if (resolvedParent) {
        stores.taskStore.db
          .prepare(`UPDATE tasks SET parent_run_id = @p WHERE id = @tid`)
          .run({ p: resolvedParent, tid: retried.taskId });
      }
      stores.workerStore.enqueueWorkerCommand({
        commandType: "retry_task",
        workflow: wf,
        targetTaskId: retried.taskId,
        targetAttemptId: retried.attemptId,
        state: "completed",
        payload: { fromRunId: resolvedRunId, runId: retried.runId },
      });
      appendQueueEnqueueAudit(wf, retried.itemId, input, retried.runId, dir);
      try {
        emitInheritedRow({
          workflow: wf,
          trackerDir: dir,
          id: retried.itemId,
          runId: retried.runId,
          inheritFrom: { id, runId: resolvedRunId },
          status: "pending",
          input,
          data: { __retriedFrom: resolvedRunId },
          db: stores.taskStore.db,
          ...(resolvedParent ? { parentRunId: resolvedParent } : {}),
        });
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error
            ? err.message
            : "retry: failed to emit inherited pending row for retried run",
        };
      }
      await ensureDaemonsAvailable(wf, { browserMode: taskBrowserMode(input) }, { trackerDir: dir });
      return { ok: true };
    }
  }

  if (IN_PROCESS_WORKFLOWS.has(wf)) {
    return reEnqueueInProcessEntry(wf, id, resolvedRunId, dir, date);
  }

  const lookup = findEntryInput(wf, id, resolvedRunId, dir, date);
  if ("error" in lookup) {
    if (!prefilledData) {
      return {
        ok: false,
        error: `retry: no SQLite task record AND no tracker entries for workflow=${wf} id=${id}${resolvedRunId ? ` runId=${resolvedRunId}` : ""} — cannot reconstruct retry payload.`,
      };
    }
    return { ok: false, error: lookup.error };
  }

  if (
    (wf === "separations" || wf === "i9-check") &&
    lookup.mergedEntryStrings.i9Check === "true"
  ) {
    return {
      ok: false,
      error:
        `retry: i9-check rows cannot be reconstructed from tracker data — re-run the ` +
        `I-9 upload instead (workflow=${wf} id=${id}${resolvedRunId ? ` runId=${resolvedRunId}` : ""}).` +
        (wf === "separations"
          ? ` Reconstructing would enqueue a REAL termination for this person.`
          : ` The flat tracker data cannot rebuild the person/roster search input.`),
    };
  }

  if (!prefilledData) {
    log.warn(
      `[retry] SQLite task row missing, falling back to JSONL reconstruction — was the tracker pruned? workflow=${wf} id=${id}${resolvedRunId ? ` runId=${resolvedRunId}` : ""}`,
    );
  }

  const input: Record<string, unknown> = prefilledData
    ? {
        ...lookup.input,
        prefilledData: {
          ...lookup.mergedEntryStrings,
          ...prefilledData,
        },
      }
    : { ...lookup.input };

  const resolvedParent = requestedParent ?? lookup.latestParentRunId;
  const result = await enqueueFromHttp(wf, [input], {
    trackerDir: dir,
    ...(resolvedParent ? { parentRunId: resolvedParent } : {}),
  });
  if (!result.ok) return { ok: false, error: result.error ?? "enqueue failed" };
  return { ok: true };
}

function resetRetriedOcrDependencies(db: { prepare: (sql: string) => { run: (params: Record<string, unknown>) => unknown } }, taskId: string): void {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE task_dependencies
    SET status = 'pending',
        result_json = '{}',
        updated_at = @now,
        terminal_at = NULL
    WHERE child_task_id = @taskId
      AND kind IN ('ocr-eid-lookup', 'ocr-active-check')
      AND status IN ('failed', 'cancelled')
  `).run({ taskId, now });
  db.prepare(`
    UPDATE tasks
    SET control_state = 'waiting_dependencies',
        terminal_at = NULL,
        terminal_error = NULL,
        updated_at = @now
    WHERE id IN (
      SELECT parent_task_id
      FROM task_dependencies
      WHERE child_task_id = @taskId
        AND kind IN ('ocr-eid-lookup', 'ocr-active-check')
    )
  `).run({ taskId, now });
}

async function reEnqueueInProcessEntry(
  workflow: string,
  id: string,
  runId: string | undefined,
  dir: string,
  date?: string,
): Promise<ReEnqueueResult> {
  if (workflow === "ocr") return reEnqueueOcrEntry(id, runId, dir, date);
  if (workflow === "sharepoint-download") return reEnqueueSharePointEntry(id, runId, dir, date);
  return { ok: false, error: `in-process retry not implemented for "${workflow}"` };
}

export async function reEnqueueOcrEntry(
  id: string,
  runId: string | undefined,
  dir: string,
  _date?: string,
  prepareOverride?: (
    input: import("../../ocr/prepare-contract.js").PrepareInput,
  ) => Promise<{ value: { ok: boolean; error?: string } }>,
): Promise<ReEnqueueResult> {
  if (!runId) {
    return {
      ok: false,
      error: "OCR retry requires the exact prior runId; please re-upload the PDF",
    };
  }
  let persisted: unknown;
  try {
    persisted = readOcrPrepareInput(openControlDb({ trackerDir: dir }), {
      sessionId: id,
      runId,
    });
  } catch (error) {
    return {
      ok: false,
      error: `OCR retry input is corrupt for ${id}/${runId}; please re-upload the PDF: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
  if (persisted === undefined) {
    return {
      ok: false,
      error:
        `OCR retry input is unavailable for legacy run ${id}/${runId}; ` +
        "tracker display data is not authoritative — please re-upload the PDF",
    };
  }

  const { buildOcrPrepareHandler, OcrPrepareInputSchema } = await import(
    "../../ocr/index.js"
  );
  const parsed = OcrPrepareInputSchema.safeParse(persisted);
  if (!parsed.success || parsed.data.sessionId !== id) {
    return {
      ok: false,
      error:
        `OCR retry input failed validation for ${id}/${runId}; please re-upload the PDF` +
        (parsed.success ? " (session identity mismatch)" : `: ${parsed.error.message}`),
    };
  }
  const handler = prepareOverride ?? buildOcrPrepareHandler({ trackerDir: dir });
  const result = await handler(parsed.data);
  if (!result.value.ok) {
    if (typeof result.value.error !== "string" || result.value.error.length === 0) {
      throw new Error("OCR retry prepare handler returned a failed response without an error");
    }
    return { ok: false, error: result.value.error };
  }
  return { ok: true };
}

async function reEnqueueSharePointEntry(
  id: string,
  runId: string | undefined,
  dir: string,
  date?: string,
): Promise<ReEnqueueResult> {
  const lookup = findEntryInput("sharepoint-download", id, runId, dir, date);
  const specId =
    "input" in lookup && typeof lookup.input.id === "string" && lookup.input.id
      ? lookup.input.id
      : id;
  if (!specId) {
    return { ok: false, error: "sharepoint-download retry: missing spec id" };
  }

  const { buildSharePointRosterDownloadHandler } = await import(
    "@hr-automation/workflows/sharepoint-download/handler"
  );
  const handler = buildSharePointRosterDownloadHandler();
  const result = await handler({ id: specId });
  if (!result.value.ok) return { ok: false, error: result.value.error };
  return { ok: true };
}

export function buildEntryReEnqueueHandler(dir: string, opts: { withData?: boolean } = {}) {
  return (req: EntryReEnqueueRequest): Promise<ReEnqueueResult> => {
    const prefilledData = opts.withData && "data" in req ? req.data : undefined;
    if (opts.withData && (!prefilledData || typeof prefilledData !== "object")) {
      return Promise.resolve({ ok: false, error: "data is required" });
    }
    return reEnqueueEntry(req.workflow, req.id, req.runId, dir, {
      ...(prefilledData ? { prefilledData } : {}),
      parentRunId: req.parentRunId,
    }, req.date);
  };
}

export function buildRetryHandler(dir: string) {
  return buildEntryReEnqueueHandler(dir);
}

export function buildRunWithDataHandler(dir: string) {
  return buildEntryReEnqueueHandler(dir, { withData: true });
}

export function buildRetryBulkHandler(dir: string) {
  const retry = buildRetryHandler(dir);
  return async (
    req: RetryBulkRequest,
  ): Promise<{ ok: true; count: number; errors: Array<{ id: string; error: string }> }> => {
    const errors: Array<{ id: string; error: string }> = [];
    let count = 0;
    const items: Array<{ id: string; runId?: string }> = req.items && req.items.length > 0
      ? req.items
      : (req.ids ?? []).map((id) => ({ id }));
    for (const item of items) {
      const r = await retry({
        workflow: req.workflow,
        id: item.id,
        runId: item.runId,
        date: req.date,
        parentRunId: req.parentRunId,
      });
      if (r.ok) count++;
      else errors.push({ id: item.id, error: r.error });
    }
    return { ok: true, count, errors };
  };
}
