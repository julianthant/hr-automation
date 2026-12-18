import { loadPersonLookup } from "@hr-automation/workflows/catalog";
import { existsSync, readFileSync } from "node:fs";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { emitTrackerRow, dateLocal, type TrackerRowEmission, type StampedData } from "@hr-automation/tracker/jsonl";
import type { TrackerEntry } from "@hr-automation/tracker/jsonl";
import { buildOcrReviewSnapshotData } from "@hr-automation/services/ocr/review-snapshot";
import { getFormSpec } from "@hr-automation/workflows/forms/registry";
import type { ChildOutcome, WatchChildRunsOpts } from "@hr-automation/runtime/watch-child-runs";
import { isOcrPrepareAbortRequested, isOperatorDiscardAbortError } from "@hr-automation/services/ocr/prepare-abort";
import { openTaskStore, cancelQueuedChildTasksForParentRun } from "@hr-automation/tracker/tasks/store";
import type { OcrRequest, OcrResult } from "@hr-automation/services/ocr";
import { rowKey, hasRowLock, acquireRowLock, releaseRowLock } from "./lock.js";
import { rowFilePath } from "@hr-automation/tracker/paths";
import { DEFAULT_DIR } from "@hr-automation/tracker/jsonl";
import type { OcrLookupKind } from "@hr-automation/services/ocr/eid-lookup-results";
import { patchOcrRecordFromEidLookupOutcome } from "@hr-automation/services/ocr/eid-lookup-results";
import { extractOcrRecordEid } from "@hr-automation/workflows/ocr/record-helpers";
import { readQueueTitle } from "@hr-automation/domain/queue-title";
import { tracePrefix } from "@hr-automation/domain/queue-trace-id";
import { parseParallelWorkers, type RunOptions } from "@hr-automation/contracts/run-options";
const WORKFLOW = "ocr";

// ─── POST /api/ocr/reocr-whole-pdf ────────────────────────────

export interface ReocrWholePdfBody {
  sessionId: string;
  runId: string;
}
export interface ReocrWholePdfResult {
  kind: "completed" | "accepted" | "invalid" | "missing" | "conflict";
  value:
    | { ok: true; recordCount: number; verifiedCount: number }
    | { ok: true; accepted: true; parentRunId?: string }
    | { ok: false; error: string };
}
export interface ReocrWholePdfHandlerOpts {
  trackerDir?: string;
  date?: string;
  _emitOverride?: (entry: TrackerEntry) => void;
  _wholePdfOverride?: <U>(req: OcrRequest<U>) => Promise<OcrResult<U>>;
  _loadRosterOverride?: (path: string) => Promise<unknown>;
  _watchChildRunsOverride?: (opts: WatchChildRunsOpts) => Promise<ChildOutcome[]>;
  _enqueueEidLookupOverride?: (
    items: Array<{ name?: string; emplId?: string; itemId: string }>,
    context: { parentRunId: string },
  ) => Promise<void>;
}

export function buildOcrReocrWholePdfHandler(opts: ReocrWholePdfHandlerOpts = {}) {
  const trackerDir = opts.trackerDir;
  return async (input: ReocrWholePdfBody): Promise<ReocrWholePdfResult> => {
    if (!input.sessionId || !input.runId) {
      return { kind: "invalid", value: { ok: false, error: "Missing sessionId/runId" } };
    }
    const key = rowKey(input.sessionId, input.runId);
    if (hasRowLock(key)) {
      return { kind: "conflict", value: { ok: false, error: "Operation already in progress for this row" } };
    }
    acquireRowLock(key);
    let backgroundStarted = false;
    try {
      const date = opts.date ?? dateLocal();
      const file = rowFilePath(WORKFLOW, date, trackerDir ?? DEFAULT_DIR);
      if (!existsSync(file)) return { kind: "missing", value: { ok: false, error: "OCR row not found" } };
      const lines = readFileSync(file, "utf-8").split("\n").filter(Boolean);
      let row: TrackerEntry | null = null;
      // `pdfPath`/`rosterPath` are immutable inputs stamped on the PENDING row only.
      // OCR snapshot rows re-stamp `pdfFileId` (the stable ref) but NOT `pdfPath`
      // (a transient local FS path), so reading them off the LATEST matching row
      // 400s every re-OCR past the pending phase. Capture them from whichever
      // matching row carries them while `row` still tracks the latest for
      // form/trace/records.
      let capturedPdfPath: string | undefined;
      let capturedRosterPath: string | undefined;
      for (const line of lines) {
        try {
          const e = JSON.parse(line) as TrackerEntry;
          if (e.id === input.sessionId && e.runId === input.runId) {
            row = e;
            const p = e.data?.pdfPath;
            if (p) capturedPdfPath = p;
            const rp = e.data?.rosterPath;
            if (rp) capturedRosterPath = rp;
          }
        } catch (ignored) { void ignored; }
      }
      if (!row) return { kind: "missing", value: { ok: false, error: "OCR row not found" } };
      const formType = row.data?.formType;
      if (!formType) return { kind: "invalid", value: { ok: false, error: "Row missing formType" } };
      const spec = getFormSpec(formType);
      if (!spec) return { kind: "invalid", value: { ok: false, error: `Unknown formType "${formType}"` } };

      const pdfPath = capturedPdfPath ?? (row.data?.pdfPath);
      if (!pdfPath) return { kind: "invalid", value: { ok: false, error: "Row missing pdfPath" } };
      const rosterPath = capturedRosterPath ?? (row.data?.rosterPath) ?? "";

      const { runOcrWholePdf } = await import("@hr-automation/services/ocr/pipeline");
      const ocrResult = await runOcrWholePdf({
        pdfPath,
        arraySchema: spec.ocrArraySchema,
        prompt: spec.prompt,
        schemaName: spec.schemaName,
        _override: opts._wholePdfOverride,
      });

      const { loadRoster: realLoadRoster } = await import("@hr-automation/services/matching");
      const loadRosterFn = opts._loadRosterOverride ?? realLoadRoster;
      const roster = rosterPath ? (await loadRosterFn(rosterPath) as unknown[]) : [];

      const records = await Promise.all(
        (ocrResult.data).map((r) => spec.matchRecord({ record: r, roster: roster as never })),
      );

      // Eid-lookup fan-out (mirror the orchestrator's lookup phase)
      const lookupTargets: Array<{ rec: unknown; index: number; kind: OcrLookupKind }> = [];
      records.forEach((rec, index) => {
        const kind = spec.needsLookup(rec);
        if (kind) lookupTargets.push({ rec, index, kind });
      });

      const childParentRunId = row.parentRunId ?? input.runId;
      // Root trace propagation: re-fanned person-lookups must SHARE the OCR root's
      // operation prefix instead of minting fresh `pl-…` ids. Computed off the
      // OCR row's frozen `__traceId` (see `rootTracePrefixFromRow`).
      const childRootTracePrefix = rootTracePrefixFromRow(row);
      let enqueueItems: Array<{ record: unknown; index: number; kind: OcrLookupKind; itemId: string }> = [];
      if (lookupTargets.length > 0) {
        enqueueItems = lookupTargets.map((t) => ({
          record: t.rec,
          index: t.index,
          kind: t.kind,
          itemId: `ocr-whole-${input.runId}-r${t.index}`,
        }));
        if (opts._enqueueEidLookupOverride) {
          await opts._enqueueEidLookupOverride(
            enqueueItems.map((e) => ({
              ...(e.kind === "name"
                ? { name: spec.carryForwardKey(e.record as never) }
                : { emplId: extractOcrRecordEid(e.record) }),
              itemId: e.itemId,
            })),
            { parentRunId: childParentRunId },
          );
        } else {
          // Contract 3: route the re-fan through delegateToAllImpl like its
          // siblings (force-research / retry-page / verify-relookup) — so
          // parentRunId stamping, canonical archetype derivation, child pending
          // pre-emit, AND root-trace propagation (`rootTracePrefix`) all share
          // one code path. The prior raw `ensureDaemonsAndEnqueue` passed no
          // rootTracePrefix, so re-fanned lookups minted fresh standalone `pl-…`
          // prefixes instead of the OCR operation prefix. `fireAndForget: true`
          // because the background `watchChildRuns` below drives the wait.
          const { delegateToAllImpl } = await import("@hr-automation/runtime/delegate");
          const { personLookupWorkflow } = await loadPersonLookup();
          const inputs = enqueueItems.map((e) =>
            e.kind === "name"
              ? { name: spec.carryForwardKey(e.record as never) }
              : { emplId: extractOcrRecordEid(e.record), keepNonHdh: true },
          );
          const inputToItemId = new Map(
            enqueueItems.map((e) => [
              e.kind === "name" ? spec.carryForwardKey(e.record as never) : extractOcrRecordEid(e.record),
              e.itemId,
            ]),
          );
          type PersonLookupChildInput = { name?: string; emplId?: string; keepNonHdh?: boolean };
          await delegateToAllImpl<PersonLookupChildInput, readonly string[]>({
            parentRunId: childParentRunId,
            trackerDir,
            child: personLookupWorkflow as unknown as Parameters<
              typeof delegateToAllImpl<PersonLookupChildInput, readonly string[]>
            >[0]["child"],
            inputs,
            fireAndForget: true,
            ...(childRootTracePrefix ? { rootTracePrefix: childRootTracePrefix } : {}),
            deriveItemId: (inp: PersonLookupChildInput) =>
              inputToItemId.get(inp.name ?? inp.emplId ?? "") ?? `ocr-whole-fallback-${input.runId}`,
          });
        }
      }

      // All pre-watch work (validation, OCR, matching, enqueue) is done.
      // The watch can hold the connection for up to 1 hour — fire it in the
      // background and return 202 immediately. The frontend polls SSE for
      // OCR row state changes regardless of this HTTP response.
      const parentRunId = row.parentRunId;
      const emit = opts._emitOverride ?? ((e: TrackerEntry) => emitTrackerRow(e as TrackerRowEmission, trackerDir));
      const capturedRow = row;
      const capturedEnqueueItems = enqueueItems;
      const parentSubject =
        readQueueTitle(capturedRow.data) ??
        (capturedRow.data?.parentSubject);
      const rootTracePrefix = rootTracePrefixFromRow(capturedRow);
      const runOptions = runOptionsFromRow(capturedRow);
      const emitDataSnapshot = (
        nextRecords: unknown[],
        status: TrackerEntry["status"],
      ) => {
        emit({
          workflow: WORKFLOW,
          timestamp: new Date().toISOString(),
          id: input.sessionId,
          runId: input.runId,
          ...(parentRunId ? { parentRunId } : {}),
          status,
          step: status === "running" ? "person-lookup" : "awaiting-approval",
          data: buildReviewData({
            row: capturedRow,
            formType,
            sessionId: input.sessionId,
            parentRunId,
            records: nextRecords,
          }),
        });
      };
      backgroundStarted = true;
      void (async () => {
        try {
          let outcomes: ChildOutcome[] = [];
          if (capturedEnqueueItems.length > 0) {
            const { watchChildRuns: realWatchChildRuns } = await import("@hr-automation/runtime/watch-child-runs");
            const watchChildren = opts._watchChildRunsOverride ?? realWatchChildRuns;
            // Fail-loud: the prior `.catch(() => [])` silently swallowed every
            // watch failure (timeout, abort, fs error) → records stayed
            // lookup-pending with no diagnostic. The watch failures now propagate
            // to the catch below (which logs + cascade-cancels on cancel).
            outcomes = await watchChildren({
              workflow: "person-lookup",
              expectedItemIds: capturedEnqueueItems.map((e) => e.itemId),
              trackerDir,
              date,
              timeoutMs: 60 * 60_000,
              // Operator-cancel bridge: throws a discard-abort error when the
              // prepare-abort flag is set (orchestrator trips it on ctx.signal).
              shouldAbort: () => isOcrPrepareAbortRequested(input.sessionId, input.runId),
            });

            const outcomesByItemId = new Map(outcomes.map((o) => [o.itemId, o]));
            for (const enq of capturedEnqueueItems) {
              const outcome = outcomesByItemId.get(enq.itemId);
              const idx = enq.index;
              const rec = records[idx] as Record<string, unknown>;
              if (!outcome) {
                if (rec.matchState === "lookup-pending" || rec.matchState === "lookup-running") rec.matchState = "unresolved";
                continue;
              }
              patchOcrRecordFromEidLookupOutcome(records, idx, outcome, enq.kind);
            }
          }

          if (spec.enrichRecords) {
            const enriched = await spec.enrichRecords({
              records: records,
              runId: input.runId,
              sessionId: input.sessionId,
              trackerDir,
              date,
              parentSubject,
              rootTracePrefix,
              runOptions,
              emitProgress: (recs: unknown[]) => emitDataSnapshot(recs, "running"),
            });
            enriched.forEach((rec, index) => {
              records[index] = rec;
            });
          }

          emitDataSnapshot(records, "done");
        } catch (err) {
          if (isOperatorDiscardAbortError(err)) {
            // Operator cancel mid-re-OCR: cascade-cancel the still-queued
            // person-lookup children so a daemon doesn't run them after the
            // operator gave up, then emit a terminal failed/cancelled row.
            // Fail-loud — a cascade error is logged but never re-swallowed.
            try {
              cancelQueuedChildTasksForParentRun(openTaskStore(trackerDir), { parentRunId: childParentRunId });
            } catch (cascadeErr) {
              log.error(`[reocr-whole-pdf] cascade-cancel failed for parent=${input.runId}: ${errorMessage(cascadeErr)}`);
            }
            emit({
              workflow: WORKFLOW,
              timestamp: new Date().toISOString(),
              id: input.sessionId,
              runId: input.runId,
              ...(parentRunId ? { parentRunId } : {}),
              status: "failed",
              step: "cancelled",
              data: buildReviewData({ row: capturedRow, formType, sessionId: input.sessionId, parentRunId, records }),
              error: "Cancelled by user",
            });
          } else {
            // Genuine failure (timeout, fs error): surface it on the row instead
            // of leaving records stuck lookup-pending with no diagnostic (the old
            // `.catch(() => [])` swallow). emitDataSnapshot writes a failed row.
            log.error(`[reocr-whole-pdf] watch failed for parent=${input.runId}: ${errorMessage(err)}`);
            emit({
              workflow: WORKFLOW,
              timestamp: new Date().toISOString(),
              id: input.sessionId,
              runId: input.runId,
              ...(parentRunId ? { parentRunId } : {}),
              status: "failed",
              step: "person-lookup",
              data: buildReviewData({ row: capturedRow, formType, sessionId: input.sessionId, parentRunId, records }),
              error: errorMessage(err),
            });
          }
        } finally {
          releaseRowLock(key);
        }
      })();

      return {
        kind: "accepted",
        value: { ok: true, accepted: true, ...(parentRunId ? { parentRunId } : {}) },
      };
    } catch (err) {
      log.error(`[ocr-http] reocr-whole-pdf threw: ${errorMessage(err)}`);
      return { kind: "invalid", value: { ok: false, error: errorMessage(err) } };
    } finally {
      if (!backgroundStarted) releaseRowLock(key);
    }
  };
}

function buildReviewData(input: {
  row: TrackerEntry;
  formType: string;
  sessionId: string;
  parentRunId?: string;
  records: unknown[];
}): StampedData {
  const { row, formType, sessionId, parentRunId, records } = input;
  const parentSubject =
    readQueueTitle(row.data) ?? (row.data?.parentSubject);
  // Shared OCR preview-row envelope (BM-5): the canonical re-stamp set (mode/
  // archetype/__id/__name/parentSubject) overlaid on the explicit fields a
  // whole-PDF re-OCR rebuilds. failedPages/pageStatusSummary are cleared because
  // a whole-PDF re-OCR reprocesses every page.
  return buildOcrReviewSnapshotData({
    base: {
      ...stringData(row.data),
      formType,
      pdfOriginalName: (row.data?.pdfOriginalName) ?? "",
      sessionId,
      ...(parentRunId ? { parentRunId } : {}),
      recordCount: records.length,
      verifiedCount: countVerified(records),
      failedPages: [],
      pageStatusSummary: { total: 0, succeeded: 0, failed: 0 },
    },
    sessionId,
    records,
    parent: {
      ...(parentRunId ? { parentRunId } : {}),
      ...(parentSubject ? { parentSubject } : {}),
    },
  });
}

function countVerified(records: unknown[]): number {
  return records.filter((r) => {
    const v = (r as Record<string, unknown>).verification as { state?: string } | undefined;
    return v?.state === "verified";
  }).length;
}

function stringData(data: TrackerEntry["data"]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

function rootTracePrefixFromRow(row: TrackerEntry): string {
  const traceId = row.data?.__traceId;
  return typeof traceId === "string" && traceId ? tracePrefix(traceId) : "";
}

function runOptionsFromRow(row: TrackerEntry): RunOptions | undefined {
  const raw = row.data?.parallelWorkers;
  if (raw === undefined) return undefined;
  try {
    const parallelWorkers = parseParallelWorkers(raw);
    return parallelWorkers === undefined ? {} : { parallelWorkers };
  } catch {
    return undefined;
  }
}
