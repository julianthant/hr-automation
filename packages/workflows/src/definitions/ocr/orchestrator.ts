import { loadPersonLookup } from "../../catalog.js";
import { basename, join } from "node:path";
import { loadRoster as realLoadRoster, precomputeRoster } from "@hr-automation/services/matching";
import type { RosterRow as MatchRosterRow } from "@hr-automation/domain/matching/match";
import { watchChildRuns as realWatchChildRuns, type ChildOutcome, type WatchChildRunsOpts } from "@hr-automation/runtime/watch-child-runs";
import { emitTrackerRow, dateLocal, type TrackerEntry, type TrackerRowEmission } from "@hr-automation/tracker/jsonl";
import { findLatestEntryForPredicate } from "@hr-automation/tracker/find-latest-entry";
import { errorMessage } from "@hr-automation/domain/errors";
import { log } from "@hr-automation/tracker/log";
import { withTimeout } from "@hr-automation/platform/with-timeout";
import { createOcrEidLookupDependencyBatch } from "@hr-automation/tracker/tasks/store";
import { runDependencySchedulerTickForTrackerDir } from "../../tasks/scheduler.js";
import { getFormSpec } from "../../forms/registry.js";
import { ocrChildItemIdPrefix } from "@hr-automation/contracts/ocr/review";
import { applyCarryForward } from "./carry-forward.js";
import {
  patchOcrRecordFromEidLookupOutcome,
  patchOcrRecordUnresolved,
  type OcrLookupKind,
} from "@hr-automation/services/ocr/eid-lookup-results";
import { flattenForData } from "@hr-automation/services/ocr/tracker-data";
import { countVerified } from "@hr-automation/services/ocr/records-stats";
import type { AnyOcrFormSpec, RosterRow as OcrRosterRow } from "@hr-automation/contracts/ocr/form";
import { extractOcrRecordEid, extractOcrRecordName } from "./record-helpers.js";
import type { OcrInput } from "./schema.js";
import type {
  SharePointDownloadRequest,
  SharePointDownloadResult,
} from "../sharepoint-download/index.js";
import { runOcrPipeline, runOcrSecondOpinionPage } from "@hr-automation/services/ocr/pipeline";
import type { LookupSuggestion } from "@hr-automation/services/ocr/lookup-suggestions";
import {
  normalizeEmergencyContactRecord,
  summarizeNormalizationChanges,
  type NormalizableEcRecord,
} from "@hr-automation/services/llm/normalize-contact";
import { normalizeUcpathEmployeeId } from "@hr-automation/domain/identity/eid";
import { buildTraceId, tracePrefix } from "@hr-automation/domain/queue-trace-id";
import { runOptionsToDaemonFlags, serializeRunOptionsForData } from "@hr-automation/contracts/run-options";
import { toLastFirstSearchName } from "@hr-automation/domain/identity/person-name";
import { buildHttpPendingData } from "@hr-automation/runtime/daemon/enqueue-dispatch";
import { openControlDb } from "@hr-automation/runtime/control-db";
import { markOcrAwaitingApproval } from "@hr-automation/tracker/state/ocr-approval-store";
import { isFileAttachmentId } from "@hr-automation/contracts/file-id";
import {
  clearOcrPrepareAbort,
  createOperatorDiscardError,
  isOcrPrepareAbortRequested,
  isOperatorDiscardAbortError,
  raceOcrPrepWithDiscard,
  requestOcrPrepareAbort,
} from "./prepare-abort.js";
const WORKFLOW = "ocr";

interface OcrPipelineResult {
  data: unknown[];
  provider: string;
  attempts: number;
  cached: boolean;
  pages?: Array<{
    page: number;
    success: boolean;
    error?: string;
    attemptedKeys: string[];
    poolKeyId?: string;
    attempts?: number;
  }>;
}

const SECOND_OPINION_MAX_DEFAULT = 5;

function secondOpinionCap(): number {
  const env = Number.parseInt(process.env.OCR_SECOND_OPINION_MAX ?? "", 10);
  return Number.isFinite(env) && env >= 0 ? env : SECOND_OPINION_MAX_DEFAULT;
}

function readOcrRecordName(rec: unknown): string {
  const r = rec as {
    printedName?: unknown;
    employee?: { name?: unknown };
    emergencyContact?: { name?: unknown };
  };
  const flat = typeof r.printedName === "string" ? r.printedName.trim() : "";
  if (flat) return flat;
  const employeeName = typeof r.employee?.name === "string" ? r.employee.name.trim() : "";
  if (employeeName) return employeeName;
  return typeof r.emergencyContact?.name === "string" ? r.emergencyContact.name.trim() : "";
}

function readUsableEid(rec: unknown): string | null {
  const normalized = extractOcrRecordEid(rec);
  if (normalized) return normalized;
  const r = rec as { employeeId?: unknown; employee?: { employeeId?: unknown } };
  const raw =
    typeof r.employeeId === "string"
      ? r.employeeId
      : typeof r.employee?.employeeId === "string"
        ? r.employee.employeeId
        : "";
  const digits = raw.replace(/\D/g, "");
  return /^\d{5,}$/.test(digits) ? digits : null;
}

function readOcrRecordEidForLog(rec: unknown): string {
  const normalized = extractOcrRecordEid(rec);
  if (normalized) return normalized;
  const r = rec as { employeeId?: unknown; employee?: { employeeId?: unknown } };
  const raw =
    typeof r.employeeId === "string"
      ? r.employeeId.trim()
      : typeof r.employee?.employeeId === "string"
        ? r.employee.employeeId.trim()
        : "";
  return raw;
}

function matchOutcomeRank(rec: unknown): number {
  const r = rec as { matchState?: string; rosterCandidates?: unknown[] };
  if (r.matchState && r.matchState !== "lookup-pending") return 3;
  if ((r.rosterCandidates?.length ?? 0) > 0) return 2;
  if (readUsableEid(rec)) return 2;
  return 1;
}

function isEcSecondOpinionSuspect(rec: unknown): boolean {
  const r = rec as {
    formKind?: string;
    matchState?: string;
    matchSource?: string;
    warnings?: string[];
    employee?: { name?: unknown };
    emergencyContact?: {
      sameAddressAsEmployee?: boolean;
      address?: { street?: unknown } | null;
      cellPhone?: unknown;
      homePhone?: unknown;
      workPhone?: unknown;
    };
  };
  if (r.formKind !== "emergency-contact") return false;

  if (
    r.matchState === "lookup-pending" &&
    r.matchSource === "form" &&
    readUsableEid(rec) &&
    r.warnings?.some((w) => w.includes("not in roster"))
  ) {
    return true;
  }

  const employeeName = typeof r.employee?.name === "string" ? r.employee.name.trim() : "";
  if (!employeeName || !r.emergencyContact) return false;
  const hasPhone = [r.emergencyContact.cellPhone, r.emergencyContact.homePhone, r.emergencyContact.workPhone]
    .some((p) => typeof p === "string" && p.replace(/\D/g, "").length >= 7);
  const hasStreet =
    typeof r.emergencyContact.address?.street === "string" &&
    r.emergencyContact.address.street.trim().length > 0;
  return !hasPhone && !hasStreet;
}

function isSecondOpinionSuspect(rec: unknown): boolean {
  if (readOcrRecordName(rec) === "") return false;
  if (matchOutcomeRank(rec) === 1) return true;
  return isEcSecondOpinionSuspect(rec);
}

function secondOpinionSuspectReason(rec: unknown): string {
  if (matchOutcomeRank(rec) === 1) {
    return "matched 0 roster rows and has no EID";
  }
  if (isEcSecondOpinionSuspect(rec)) {
    const r = rec as { matchState?: string; warnings?: string[] };
    if (r.warnings?.some((w) => w.includes("not in roster"))) {
      return "form EID not on roster (possible digit misread)";
    }
    return "emergency contact block missing phone and address";
  }
  return "low-confidence extraction";
}

export interface OcrOrchestratorOpts {
  runId: string;
  trackerDir?: string;
  date?: string;
  eidLookupTimeoutMs?: number;
  signal?: AbortSignal;
  rootTracePrefix?: string;

  onPhase?: (step: string) => void;

  onReviewData?: (data: Record<string, unknown>) => void;

  _emitOverride?: (entry: TrackerEntry) => void;
  _ocrPipelineOverride?: (opts: {
    pdfPath: string;
    formType: string;
    spec: AnyOcrFormSpec;
    sessionId: string;
  }) => Promise<OcrPipelineResult>;
  _secondOpinionOverride?: (args: {
    pageNum: number;
    excludeModels: string[];
  }) => Promise<{ records: unknown[]; poolKeyId?: string } | null>;
  _loadRosterOverride?: (path: string) => Promise<MatchRosterRow[]>;
  _watchChildRunsOverride?: (opts: WatchChildRunsOpts) => Promise<ChildOutcome[]>;
  _enqueueEidLookupOverride?: (
    items: Array<{
      name?: string;
      emplId?: string;
      itemId: string;
      taskRole?: string;
      taskGroupId?: string;
      parentSubject?: string;
    }>,
  ) => Promise<void>;
  _lookupSuggestionOverride?: (input: {
    formType: string;
    record: unknown;
    recordIndex: number;
  }) => Promise<LookupSuggestion[]>;
  _createDependencyBatchOverride?: (input: {
    parent: { workflow: "ocr"; itemId: string; runId: string; formType: string };
    children: Array<{
      workflow: "person-lookup";
      itemId: string;
      runId: string;
      recordIndex: number;
      lookupKind: OcrLookupKind;
      formType: string;
    }>;
  }) => Promise<void>;
  _scheduleDependencyTickOverride?: () => Promise<{ ok: true } | { ok: false; error: string }>;
  _disableSqliteDependencies?: boolean;
  _requestSharePointDownloadOverride?: (
    request: SharePointDownloadRequest,
  ) => Promise<SharePointDownloadResult>;
  _assertSharepointDispatchUnreached?: boolean;
}

export type OcrOrchestratorOutcome =
  | { status: "awaiting-approval" }
  | { status: "complete" }
  | { status: "discarded" };

export async function runOcrOrchestrator(
  input: OcrInput,
  opts: OcrOrchestratorOpts,
): Promise<OcrOrchestratorOutcome> {
  const spec = getFormSpec(input.formType);
  if (!spec) {
    throw new Error(`OCR: unknown formType "${input.formType}"`);
  }
  const trackerDir = opts.trackerDir;
  const date = opts.date ?? dateLocal();
  const id = input.sessionId;
  const runId = opts.runId;
  if (opts.signal) {
    if (opts.signal.aborted) requestOcrPrepareAbort(id, runId);
    else opts.signal.addEventListener("abort", () => requestOcrPrepareAbort(id, runId), { once: true });
  }
  const traceId = buildTraceId({
    code: operationTraceCode(input.operationWorkflow) ?? spec.traceCode ?? "oc",
    runId,
    at: new Date(),
    ...(opts.rootTracePrefix ? { rootPrefix: opts.rootTracePrefix } : {}),
  });
  const baseEmit =
    opts._emitOverride ??
    ((entry: TrackerEntry) => emitTrackerRow(entry as TrackerRowEmission, trackerDir));
  const emit = (entry: TrackerEntry): void => {
    baseEmit(entry);
    if (opts.onPhase && entry.status === "running" && entry.step) {
      opts.onPhase(entry.step);
    }
  };
  const loadRosterFn = opts._loadRosterOverride ?? realLoadRoster;
  const watchChildren = opts._watchChildRunsOverride ?? realWatchChildRuns;
  const trackerBaseDir = trackerDir ?? ".tracker";
  if (!input.pdfFileId) {
    throw new Error("OCR: pdfFileId is required (legacy page-images path removed)");
  }
  if (!isFileAttachmentId(input.pdfFileId)) {
    throw new Error(`OCR: invalid pdfFileId ${input.pdfFileId}`);
  }
  const pageImagesDir = join(trackerBaseDir, "pdf-cache", input.pdfFileId);

  const runOcr = opts._ocrPipelineOverride ?? (async ({ pdfPath, spec: s, preRenderedPages }: { pdfPath: string; formType: string; spec: AnyOcrFormSpec; sessionId: string; preRenderedPages?: string[] }) => {
    const result = await runOcrPipeline({
      pdfPath,
      pageImagesDir,
      recordSchema: s.ocrRecordSchema,
      schemaName: s.schemaName,
      prompt: s.prompt,
      signal: opts.signal,
      ...(preRenderedPages
        ? { _renderOverride: async () => preRenderedPages }
        : {}),
    });
    return {
      data: result.data,
      provider: result.provider,
      attempts: result.attempts,
      cached: result.cached,
      pages: result.pages,
    };
  });

  const cachedParentSubject =
    typeof input.parentSubject === "string" && input.parentSubject.trim()
      ? input.parentSubject.trim()
      : undefined;

  const lookupDaemonFlags = runOptionsToDaemonFlags(input.runOptions);
  const serializedWorkerData = serializeRunOptionsForData(input.runOptions);

  const completesAfterLookup = !input.parentRunId || spec.completeDelegatedRun === true;

  let lastAnnouncedPhase: string | undefined;
  let lastReviewData: Record<string, unknown> | undefined;
  const writeTracker = (
    status: TrackerEntry["status"],
    data: Record<string, unknown>,
    step?: string,
    error?: string,
  ): void => {
    if (isOcrPrepareAbortRequested(id, runId)) {
      throw createOperatorDiscardError();
    }
    if (status === "running" && step && step !== lastAnnouncedPhase) {
      lastAnnouncedPhase = step;
      log.step(`Phase: ${step}`);
    }
    const flat = flattenForData({
      ...data,
      ...(input.pdfFileId ? { pdfFileId: input.pdfFileId } : {}),
      mode: "prepare",
    });
    flat.__id = input.sessionId ?? "";
    flat.__name = cachedParentSubject ?? "OCR";
    flat.archetype = "preview";
    flat.ocrSessionId = id;
    flat.ocrRunId = runId;
    flat.queueRowKind = "file";
    flat.__traceId = traceId;
    if (input.operationWorkflow) flat.operationWorkflow = input.operationWorkflow;
    if (input.dryRun) flat.dryRun = "true";
    if (serializedWorkerData.parallelWorkers) flat.parallelWorkers = serializedWorkerData.parallelWorkers;
    if (cachedParentSubject) flat.parentSubject = cachedParentSubject;
    emit({
      workflow: WORKFLOW,
      timestamp: new Date().toISOString(),
      id,
      runId,
      ...(input.parentRunId ? { parentRunId: input.parentRunId } : {}),
      status,
      ...(step ? { step } : {}),
      data: flat,
      ...(error ? { error } : {}),
    });
  };

  writeTracker("pending", {
    formType: input.formType,
    pdfPath: input.pdfPath,
    pdfOriginalName: input.pdfOriginalName,
    sessionId: input.sessionId,
    ...(input.previousRunId ? { previousRunId: input.previousRunId } : {}),
    rosterMode: input.rosterMode,
  });

  try {
    log.step(`[ocr] starting prep (formType=${input.formType}, rosterMode=${input.rosterMode}, sessionId=${id})`);
    writeTracker("running", { formType: input.formType, rosterMode: input.rosterMode }, "loading-roster");

    let resolvedRosterPath = input.rosterPath;

    if (input.rosterMode === "download" || input.rosterMode === "wait") {
      const { requestSharePointDownload, SHAREPOINT_DOWNLOADS } = await import("../sharepoint-download/index.js");
      const spec0 = SHAREPOINT_DOWNLOADS[0];
      if (!spec0) throw new Error("OCR: no SharePoint download spec registered");
      const childItemId = `ocr-sp-${runId}`;

      if (opts._assertSharepointDispatchUnreached) {
        throw new Error(
          "OCR SharePoint dispatch reached while _assertSharepointDispatchUnreached was set — the run should have unwound before roster resolution",
        );
      }

      log.step(
        `[ocr] ${input.rosterMode === "wait" ? "waiting for queued" : "queueing"} sharepoint-download for "${spec0.label}" (childItemId=${childItemId})`,
      );
      const runSharePoint = opts._requestSharePointDownloadOverride ?? requestSharePointDownload;
      const result = await runSharePoint({
        id: spec0.id,
        mode: input.rosterMode === "wait" ? "wait" : "fresh",
        parentRunId: runId,
        rootTracePrefix: tracePrefix(traceId),
        trackerDir,
        itemId: childItemId,
      });
      resolvedRosterPath = (result.path ?? "").trim();
      if (!resolvedRosterPath) throw new Error("SharePoint download finished without saving a path");
      log.success(`[ocr] roster downloaded: ${resolvedRosterPath}`);
    }

    if (input.rosterMode === "none") {
      resolvedRosterPath = undefined;
      log.step("[ocr] rosterMode=none — operator chose to run without a roster; records resolve via person-lookup");
    } else if (!resolvedRosterPath && spec.rosterMode !== "optional") {
      throw new Error("OCR: no roster path resolved");
    }
    const roster = resolvedRosterPath
      ? (precomputeRoster(await loadRosterWithRetry(loadRosterFn, resolvedRosterPath)) as OcrRosterRow[])
      : [];

    log.step(`[ocr] pre-rendering PDF pages so the Preview tab populates immediately`);
    const pdfFileId = input.pdfFileId;
    const preRenderedPages = await raceOcrPrepWithDiscard(
      id,
      runId,
      (async () => {
        const { openStateDb } = await import("@hr-automation/tracker/state/db");
        const { ensurePdfPageCache } = await import("@hr-automation/tracker/files/pdf-cache");
        const cachedPages = await ensurePdfPageCache(openStateDb(trackerBaseDir), {
          trackerDir: trackerBaseDir,
          fileId: pdfFileId,
          pdfPath: input.pdfPath,
        });
        return cachedPages
          .filter((page) => page.status === "ready" && page.imagePath)
          .map((page) => basename(page.imagePath!));
      })(),
    );
    const knownPageCount = preRenderedPages.length;
    if (knownPageCount === 0) {
      log.warn(
        `[ocr] rendered 0 page(s) from ${basename(input.pdfPath)} — the PDF could not be read `
        + `(corrupt, empty, or not a PDF). The Preview tab will be empty and OCR is expected to fail next.`,
      );
    } else {
      log.success(
        `[ocr] rendered ${knownPageCount} page(s) — Preview tab now shows blank inputs ready to fill in`,
      );
    }

    let lastSnapshotKey = "";
    const emitSnapshot = (
      records: unknown[],
      step: string,
      status: TrackerEntry["status"],
      extras: Record<string, unknown> = {},
    ): void => {
      if (status === "running") {
        const recList = records as Record<string, unknown>[];
        const stateVec = recList
          .map((r) => {
            const ms = String((r?.matchState as string | undefined) ?? "");
            const ver = (r?.verification as { state?: string } | undefined)?.state ?? "";
            const eid = String(((r?.employeeId ?? r?.eid) as string | undefined) ?? "");
            const sel = r?.selected === true ? "1" : "0";
            return `${ms}:${ver}:${eid}:${sel}`;
          })
          .join("|");
        const key = `${step}|${recList.length}|${stateVec}`;
        if (key === lastSnapshotKey) return;
        lastSnapshotKey = key;
      }
      const verifiedCount = countVerified(records);
      const snapshotData: Record<string, unknown> = {
        formType: input.formType,
        pdfOriginalName: input.pdfOriginalName,
        sessionId: input.sessionId,
        pageImagesDir,
        ...(input.parentRunId ? { parentRunId: input.parentRunId } : {}),
        recordCount: records.length,
        verifiedCount,
        records,
        ...extras,
      };
      lastReviewData = snapshotData;
      opts.onReviewData?.(snapshotData);
      writeTracker(status, snapshotData, step);
    };

    const placeholderRecords: unknown[] = Array.from({ length: knownPageCount }, (_, i) => ({
      formKind: input.formType,
      sourcePage: i + 1,
      notes: [],
      documentType: "expected",
      originallyMissing: [],
      matchState: "lookup-pending",
      matchSource: "manual",
      selected: false,
      warnings: ["Loading… OCR running"],
      ...(spec.placeholderFields?.() ?? {
        rowIndex: 0,
        printedName: "",
        employeeId: "",
        employeeSigned: true,
        officerSigned: null,
        dateSigned: null,
      }),
    }));
    emitSnapshot(placeholderRecords, "ocr", "running", { rosterPath: resolvedRosterPath });

    log.step(`[ocr] running OCR pipeline against ${input.pdfOriginalName}`);
    const ocrResult = await raceOcrPrepWithDiscard(
      id,
      runId,
      runOcr({
        pdfPath: input.pdfPath,
        formType: input.formType,
        spec,
        sessionId: input.sessionId,
        preRenderedPages,
      }),
    );
    log.success(`[ocr] OCR complete (provider=${ocrResult.provider}, attempts=${ocrResult.attempts}, records=${(ocrResult.data).length})`);
    (ocrResult.data as Array<Record<string, unknown>>).forEach((rec, i) => {
      const name = readOcrRecordName(rec) || "(empty)";
      const eid = readOcrRecordEidForLog(rec) || "(none)";
      const date = (typeof rec.dateSigned === "string" ? rec.dateSigned : "").trim() || "(none)";
      const signed = rec.employeeSigned === true ? "✓" : rec.employeeSigned === false ? "✗" : "?";
      const docType = typeof rec.documentType === "string" ? rec.documentType : "expected";
      const missing = Array.isArray(rec.originallyMissing) && rec.originallyMissing.length > 0
        ? ` missing=[${(rec.originallyMissing as string[]).join(",")}]`
        : "";
      log.step(`[ocr] record ${i + 1}/${(ocrResult.data).length}: name="${name}" eid=${eid} date=${date} signed=${signed} type=${docType}${missing}`);
    });

    const pages = ocrResult.pages ?? [];
    const failedPages = pages
      .filter((p) => !p.success)
      .map((p) => ({
        page: p.page,
        error: p.error ?? "unknown error",
        attemptedKeys: p.attemptedKeys,
        pageImagePath: join(pageImagesDir, `page-${String(p.page).padStart(3, "0")}.png`),
        attempts: p.attempts ?? p.attemptedKeys?.length ?? 1,
      }));
    const pageStatusSummary = {
      total: pages.length,
      succeeded: pages.filter((p) => p.success).length,
      failed: failedPages.length,
    };

    const recordsByPage = new Set<number>();
    for (const r of (ocrResult.data as Array<{ sourcePage?: number }>)) {
      if (typeof r.sourcePage === "number") recordsByPage.add(r.sourcePage);
    }
    const emptyPages = pages
      .filter((p) => p.success && !recordsByPage.has(p.page))
      .map((p) => p.page)
      .sort((a, b) => a - b);

    emitSnapshot(ocrResult.data, "ocr", "running", {
      rosterPath: resolvedRosterPath,
      ocrProvider: ocrResult.provider,
      ocrAttempts: ocrResult.attempts,
      ocrCached: ocrResult.cached,
      failedPages,
      emptyPages,
      pageStatusSummary,
    });

    log.step(`[ocr] matching ${(ocrResult.data).length} OCR record(s) against roster`);
    log.step(`[ocr] roster has ${roster.length} row(s)${resolvedRosterPath ? ` loaded from ${resolvedRosterPath.split("/").pop()}` : input.rosterMode === "none" ? " (no roster — operator chose rosterMode none)" : " (no roster — rosterMode optional)"}`);
    let records = await raceOcrPrepWithDiscard(
      id,
      runId,
      Promise.all(
        (ocrResult.data).map((r) =>
          spec.matchRecord({ record: r, roster }),
        ),
      ),
    );
    for (const r of records) {
      const rec = r as { sourcePage?: number; extractedBy?: string };
      if (typeof rec.sourcePage !== "number") continue;
      const poolKeyId = pages.find((p) => p.page === rec.sourcePage)?.poolKeyId;
      if (poolKeyId) rec.extractedBy = poolKeyId;
    }
    log.step(
      `[ocr] extraction attributed by model: `
      + Object.entries(
          records.reduce<Record<string, number>>((acc, r) => {
            const by = (r as { extractedBy?: string }).extractedBy ?? "(unattributed)";
            acc[by] = (acc[by] ?? 0) + 1;
            return acc;
          }, {}),
        )
        .map(([model, n]) => `${model}=${n}`)
        .join(" "),
    );

    records.forEach((r, i) => {
      const rec = r as { matchState?: string; matchSource?: string; matchConfidence?: number; rosterCandidates?: Array<{ score: number }> };
      const conf = typeof rec.matchConfidence === "number" ? ` conf=${rec.matchConfidence.toFixed(2)}` : "";
      const candCount = rec.rosterCandidates?.length ?? 0;
      log.step(`[ocr] match ${i + 1}/${records.length}: state=${rec.matchState} source=${rec.matchSource ?? "(none)"} eid=${readOcrRecordEidForLog(r) || "(none)"}${conf} candidates=${candCount}`);
    });

    const secondOpinionFn =
      opts._secondOpinionOverride ??
      (async (args: { pageNum: number; excludeModels: string[] }) =>
        runOcrSecondOpinionPage({
          pageImagesDir,
          pageFilename: `page-${String(args.pageNum).padStart(3, "0")}.png`,
          pageNum: args.pageNum,
          recordSchema: spec.ocrRecordSchema,
          prompt: spec.prompt,
          excludeModels: args.excludeModels,
          signal: opts.signal,
        }));
    const specSecondOpinion = spec.secondOpinion;
    if (specSecondOpinion || roster.length > 0) {
      const isSuspectFn = specSecondOpinion?.isSuspect ?? isSecondOpinionSuspect;
      const reasonFn = specSecondOpinion?.reason ?? secondOpinionSuspectReason;
      const nameFn = specSecondOpinion?.readName ?? readOcrRecordName;
      const rankFn = specSecondOpinion?.rank ?? matchOutcomeRank;
      const anchor = specSecondOpinion ? "form-anchored" : "roster-anchored";
      const suspects = records
        .map((rec, index) => ({ rec, index }))
        .filter(({ rec }) => isSuspectFn(rec));
      const cap = secondOpinionCap();
      if (suspects.length > cap) {
        log.warn(`[ocr/second-opinion] ${suspects.length} suspect record(s); re-reading only the first ${cap} (OCR_SECOND_OPINION_MAX)`);
      }
      for (const { rec, index } of suspects.slice(0, cap)) {
        const r = rec as { sourcePage?: number; rowIndex?: number };
        const pageNum = r.sourcePage;
        if (typeof pageNum !== "number") continue;
        const pageInfo = pages.find((p) => p.page === pageNum);
        const firstModel = pageInfo?.poolKeyId?.split(":").slice(1).join(":") ?? "";
        const oldName = nameFn(rec);
        log.step(
          `[ocr/second-opinion] page ${pageNum}: "${oldName}" ${reasonFn(rec)} — re-reading on a tier-1 model${firstModel ? ` (first read: ${firstModel})` : ""}`,
        );
        const second = await raceOcrPrepWithDiscard(
          id,
          runId,
          secondOpinionFn({ pageNum, excludeModels: firstModel ? [firstModel] : [] }),
        );
        if (!second) continue;
        const pageRecords = second.records as Array<Record<string, unknown>>;
        const sameRow = pageRecords.filter((c) => (c.rowIndex ?? 0) === (r.rowIndex ?? 0));
        const candidate = sameRow.length === 1 ? sameRow[0] : pageRecords.length === 1 ? pageRecords[0] : undefined;
        if (!candidate) continue;
        const rematched = await spec.matchRecord({ record: { ...candidate, sourcePage: pageNum }, roster });
        const newName = nameFn(rematched);
        const oldRank = rankFn(records[index]);
        if (rankFn(rematched) > oldRank) {
          const guardIdentity = specSecondOpinion ? oldName.trim() !== "" : oldRank >= 2;
          if (guardIdentity && !namesShareIdentityToken(oldName, newName)) {
            log.warn(
              `[ocr/second-opinion] page ${pageNum}: re-read "${newName}" ranks better but shares no name tokens with "${oldName}" — NOT adopting (possible different person); flagged for review`,
            );
            pushRecordWarning(
              records[index],
              `Second-opinion re-read of this page produced a different person ("${newName}" vs extracted "${oldName}") — kept the original reading; verify the identity manually.`,
            );
            continue;
          }
          log.success(`[ocr/second-opinion] page ${pageNum}: "${oldName}" → "${newName}" (${second.poolKeyId ?? "tier-1"}) — adopted (${anchor})`);
          records[index] = rematched;
          if (second.poolKeyId) {
            (records[index] as { extractedBy?: string }).extractedBy = second.poolKeyId;
          }
          pushRecordWarning(
            records[index],
            `Second-opinion re-read adopted for this page: "${oldName}" → "${newName}" — confirm against the page image.`,
          );
        } else {
          log.step(`[ocr/second-opinion] page ${pageNum}: re-read "${newName}" ranks no better than "${oldName}" — keeping the original`);
        }
      }
    }

    if (spec.formType === "emergency-contact" || spec.formType === "onbase-emergency-contact") {
      let normalizedCount = 0;
      await raceOcrPrepWithDiscard(
        id,
        runId,
        (async () => {
          for (const rec of records) {
            const changes = await normalizeEmergencyContactRecord(rec as NormalizableEcRecord);
            if (changes.length === 0) continue;
            normalizedCount += 1;
            const warn = summarizeNormalizationChanges(changes);
            if (warn) {
              const r = rec as { warnings?: string[] };
              r.warnings = [...(r.warnings ?? []), warn];
            }
          }
        })(),
      );
      if (normalizedCount > 0) {
        log.step(`[ocr] normalized contact fields on ${normalizedCount}/${records.length} record(s)`);
      }
    }

    emitSnapshot(records, "ocr", "running", {
      failedPages,
      emptyPages,
      pageStatusSummary,
    });

    if (input.previousRunId) {
      const v1Records = readPreviousRecords(input.sessionId, input.previousRunId, trackerDir, date);
      if (v1Records.length > 0) {
        records = applyCarryForward({ v2Records: records, v1Records, spec });
      }
    }

    const disambigTargets: Array<{ index: number; rec: { rosterCandidates?: Array<{ eid: string; name: string; score: number }>; printedName?: string; matchState?: string; matchSource?: string } }> = [];
    records.forEach((rec, index) => {
      const r = rec as { matchState?: string; matchSource?: string; rosterCandidates?: Array<{ eid: string; name: string; score: number }>; printedName?: string };
      if (r.matchState !== "lookup-pending") return;
      if (r.matchSource === "form-eid" || r.matchSource === "manual") return;
      if (!r.rosterCandidates || r.rosterCandidates.length === 0) return;
      disambigTargets.push({ index, rec: r });
    });

    if (disambigTargets.length > 0) {
      log.step(`[ocr] disambiguating ${disambigTargets.length} ambiguous record(s) via LLM (others: ${records.length - disambigTargets.length} skipped — already matched, manual, or no candidates)`);
      emitSnapshot(records, "ocr", "running", { failedPages, emptyPages, pageStatusSummary });

      const { disambiguateMatch } = await import("@hr-automation/services/ocr/disambiguate");
      const concurrencyEnv = Number.parseInt(process.env.OCR_DISAMBIG_CONCURRENCY ?? "", 10);
      const concurrency = Number.isFinite(concurrencyEnv) && concurrencyEnv > 0 ? concurrencyEnv : 4;

      const results: Array<{ eid: string | null; confidence: number }> = new Array<{ eid: string | null; confidence: number }>(disambigTargets.length);
      let nextIdx = 0;
      const workers = Array.from({ length: Math.min(concurrency, disambigTargets.length) }, async () => {
        while (true) {
          const i = nextIdx++;
          if (i >= disambigTargets.length) return;
          const t = disambigTargets[i];
          try {
            results[i] = await disambiguateMatch({
              query: disambigQueryFromRecord(records[t.index]),
              candidates: t.rec.rosterCandidates!.slice(0, 5),
            });
          } catch (err) {
            log.warn(`[ocr] disambiguate failed for record ${t.index}: ${errorMessage(err)}`);
            pushRecordWarning(
              records[t.index],
              `Auto-disambiguation failed (${errorMessage(err)}) — identity not auto-resolved; verify manually.`,
            );
            results[i] = { eid: null, confidence: 0 };
          }
        }
      });
      await raceOcrPrepWithDiscard(id, runId, Promise.all(workers));

      disambigTargets.forEach((t, i) => {
        records[t.index] = spec.applyDisambiguation({
          record: records[t.index],
          result: results[i],
        });
      });
    } else {
      log.step(`[ocr] disambiguating skipped — 0 ambiguous records (all ${records.length} either matched, manual, or no candidates above 0.40)`);
      emitSnapshot(records, "ocr", "running", { failedPages, emptyPages, pageStatusSummary });
    }

    const suggestionTargets: Array<{ index: number; rec: unknown }> = [];
    records.forEach((rec, index) => {
      const kind = spec.needsLookup(rec);
      if (kind !== "name") return;
      const r = rec as { rosterCandidates?: unknown[] };
      if (Array.isArray(r.rosterCandidates) && r.rosterCandidates.length > 0) return;
      if (!extractOcrRecordName(rec, spec).trim()) return;
      suggestionTargets.push({ index, rec });
    });

    const lookupSuggestionsByIndex = new Map<number, LookupSuggestion[]>();
    if (suggestionTargets.length > 0) {
      log.step(`[ocr] asking LLM for lookup suggestions for ${suggestionTargets.length} record(s) with no fuzzy roster candidates`);
      const { suggestLookupCandidates } = await import("@hr-automation/services/ocr/lookup-suggestions");
      const suggestConcurrencyEnv = Number.parseInt(process.env.OCR_SUGGEST_CONCURRENCY ?? "", 10);
      const suggestConcurrency = Number.isFinite(suggestConcurrencyEnv) && suggestConcurrencyEnv > 0
        ? suggestConcurrencyEnv
        : 4;
      let suggestNextIdx = 0;
      const suggestWorkers = Array.from(
        { length: Math.min(suggestConcurrency, suggestionTargets.length) },
        async () => {
          while (true) {
            const i = suggestNextIdx++;
            if (i >= suggestionTargets.length) return;
            const target = suggestionTargets[i];
            try {
              const suggestions = opts._lookupSuggestionOverride
                ? await opts._lookupSuggestionOverride({
                    formType: spec.formType,
                    record: target.rec,
                    recordIndex: target.index,
                  })
                : await suggestLookupCandidates({
                    formType: spec.formType,
                    record: target.rec,
                  });
              if (suggestions.length > 0) {
                lookupSuggestionsByIndex.set(target.index, suggestions);
                const rendered = suggestions.map((s) => s.emplId ? `eid=${s.emplId}` : `name="${s.name}"`).join(", ");
                log.step(`[ocr] lookup suggestions for rec ${target.index + 1}: ${rendered}`);
              } else {
                log.step(`[ocr] lookup suggestions for rec ${target.index + 1}: none; falling back to extracted name`);
              }
            } catch (err) {
              log.warn(`[ocr] lookup suggestions failed for record ${target.index + 1}: ${errorMessage(err)}`);
              pushRecordWarning(
                records[target.index],
                `Lookup-suggestion enrichment failed (${errorMessage(err)}) — using the extracted name only.`,
              );
            }
          }
        },
      );
      await raceOcrPrepWithDiscard(id, runId, Promise.all(suggestWorkers));
    }

    const lookupTargets: Array<{
      rec: unknown;
      index: number;
      kind: OcrLookupKind;
      name?: string;
      eid?: string;
    }> = [];
    records.forEach((rec, index) => {
      const kind = spec.needsLookup(rec);
      if (kind === "name" || kind === "verify" || kind === "verify-only") {
        if (kind === "name" && !extractOcrRecordName(rec, spec).trim()) return;
        if ((kind === "verify" || kind === "verify-only") && !extractOcrRecordEid(rec).trim()) return;
        if (kind === "name") {
          const suggestions = lookupSuggestionsByIndex.get(index) ?? [];
          for (const suggestion of suggestions) {
            const suggestionEid = normalizeUcpathEmployeeId(suggestion.emplId);
            if (suggestionEid) {
              lookupTargets.push({ rec, index, kind: "verify-only", eid: suggestionEid });
            }
          }
          const primaryName = selectLookupName(extractOcrRecordName(rec, spec), suggestions).trim();
          if (primaryName) {
            lookupTargets.push({ rec, index, kind, name: primaryName });
          }
        } else {
          lookupTargets.push({ rec, index, kind });
        }
      }
    });

    if (lookupTargets.length > 0) {
      log.step(`[ocr] enqueuing ${lookupTargets.length} eid-lookup(s) for unmatched/verify-needed records (skipped ${records.length - countTargetRecords(lookupTargets)} record(s) — already resolved, no name/EID, or manual)`);
      lookupTargets.forEach((t) => {
        const inputDesc =
          t.kind === "name" ? `name="${targetName(t, spec)}"` : `eid=${t.eid ?? extractOcrRecordEid(t.rec)}`;
        log.step(`[ocr] lookup target rec ${t.index + 1}: kind=${t.kind} ${inputDesc}`);
      });
      emitSnapshot(records, "person-lookup", "running", { failedPages, emptyPages, pageStatusSummary });

      const lookupTargetsByRecord = countTargetsByRecord(lookupTargets);
      const eidLookupEnqueueItems = lookupTargets.map((t, ordinal) => {
        const baseItemId = `${ocrChildItemIdPrefix(spec.formType)}-${runId}-r${t.index}`;
        const itemId = lookupTargetsByRecord.get(t.index)! > 1 ? `${baseItemId}-n${ordinal}` : baseItemId;
        return { record: t.rec, index: t.index, kind: t.kind, name: t.name, eid: t.eid, itemId };
      });
      const eidLookupSqliteDepsEnabled =
        process.env.OCR_SQLITE_DEPENDENCIES !== "0" && !opts._disableSqliteDependencies;

      await runFanOutPhase({
        kind: "person-lookup",
        enqueueItems: eidLookupEnqueueItems,
        createDependencyBatch: async (children) => {
          const parent = { workflow: "ocr" as const, itemId: id, runId, formType: spec.formType };
          if (opts._createDependencyBatchOverride) {
            await opts._createDependencyBatchOverride({ parent, children });
          } else {
            createOcrEidLookupDependencyBatch({ trackerDir, parent, children });
          }
        },
        buildChild: (itemId, childRunId, item) => ({
          workflow: "person-lookup",
          itemId,
          runId: childRunId,
          recordIndex: item.index,
          lookupKind: item.kind,
          formType: spec.formType,
        }),
        hasDependencyBatchOverride: opts._createDependencyBatchOverride !== undefined,
        enqueueOverrideFn: opts._enqueueEidLookupOverride
          ? async () => {
              await opts._enqueueEidLookupOverride!(
                eidLookupEnqueueItems.map((e) => ({
                  ...(e.kind === "name"
                    ? { name: targetName(e, spec) }
                    : { emplId: lookupEnqueueEmplId(e) }),
                  itemId: e.itemId,
                  taskGroupId: input.sessionId,
                  ...(cachedParentSubject ? { parentSubject: cachedParentSubject } : {}),
                })),
              );
            }
          : undefined,
        preEmitPendingForOverride: async () => {
          const { personLookupWorkflow } = await loadPersonLookup();
          for (const e of eidLookupEnqueueItems) {
            const item = e.kind === "name"
              ? {
                  name: targetName(e, spec),
                  taskGroupId: input.sessionId,
                  ...(cachedParentSubject ? { parentSubject: cachedParentSubject } : {}),
                }
              : {
                  emplId: lookupEnqueueEmplId(e),
                  keepNonHdh: true,
                  taskGroupId: input.sessionId,
                  ...(cachedParentSubject ? { parentSubject: cachedParentSubject } : {}),
                };
            const overrideData = buildHttpPendingData(personLookupWorkflow, item, runId);
            emitTrackerRow({
              workflow: personLookupWorkflow.config.name,
              timestamp: new Date().toISOString(),
              id: e.itemId,
              runId: `override-${e.itemId}`,
              status: "pending",
              data: overrideData,
              parentRunId: runId,
              input: item,
            }, trackerDir);
          }
        },
        realEnqueue: async (onPreparedItems) => {
          const { delegateToAllImpl } = await import("@hr-automation/runtime/delegate");
          const { personLookupWorkflow } = await loadPersonLookup();
          const inputs = eidLookupEnqueueItems.map((e) =>
            e.kind === "name"
              ? {
                  name: targetName(e, spec),
                  taskGroupId: input.sessionId,
                  ...(cachedParentSubject ? { parentSubject: cachedParentSubject } : {}),
                }
              : {
                  emplId: lookupEnqueueEmplId(e),
                  keepNonHdh: true,
                  taskGroupId: input.sessionId,
                  ...(cachedParentSubject ? { parentSubject: cachedParentSubject } : {}),
                },
          );
          const deriveChildItemId = buildEidLookupItemIdResolver(
            inputs,
            eidLookupEnqueueItems.map((e) => e.itemId),
          );
          type EidLookupChildInput = (typeof inputs)[number];
          await delegateToAllImpl<EidLookupChildInput, readonly string[]>({
            parentRunId: runId,
            trackerDir,
            child: personLookupWorkflow as unknown as Parameters<typeof delegateToAllImpl<EidLookupChildInput, readonly string[]>>[0]["child"],
            inputs,
            fireAndForget: true,
            rootTracePrefix: tracePrefix(traceId),
            ...(lookupDaemonFlags.parallel ? { daemonFlags: lookupDaemonFlags } : {}),
            deriveItemId: deriveChildItemId,
            buildPendingExtras: (childItem, _itemId) => {
              const base = buildHttpPendingData(personLookupWorkflow, childItem, runId);
              const { __name: _n, __id: _i, archetype: _a, ...extras } = base as Record<string, unknown> & { __name?: string; __id?: string; archetype?: string };
              return extras;
            },
            ...(onPreparedItems
              ? {
                  onPreparedItems: async (prepared) =>
                    onPreparedItems(prepared.map((p) => ({ itemId: p.itemId, runId: p.runId }))),
                }
              : {}),
          });
        },
        patchRecord: (recs, index, outcome, kind) => patchOcrRecordFromEidLookupOutcome(recs, index, outcome, kind),
        scheduleDependencyTickOverride: opts._scheduleDependencyTickOverride,
        records,
        spec,
        watchChildren,
        trackerDir,
        date,
        eidLookupTimeoutMs: opts.eidLookupTimeoutMs,
        emitSnapshot,
        failedPages,
        emptyPages,
        pageStatusSummary,
        sqliteDependenciesEnabled: eidLookupSqliteDepsEnabled,
        id,
        runId,
      });
    }

    if (spec.enrichRecords) {
      log.step(`[ocr] enrichRecords: running form-specific enrichment for ${records.length} record(s)`);
      emitSnapshot(records, "person-lookup", "running", { failedPages, emptyPages, pageStatusSummary });
      const enriched = await raceOcrPrepWithDiscard(
        id,
        runId,
        spec.enrichRecords({
          records,
          runId,
          sessionId: input.sessionId,
          trackerDir,
          date,
          parentSubject: cachedParentSubject,
          rootTracePrefix: tracePrefix(traceId),
          runOptions: input.runOptions,
          emitProgress: (recs: unknown[]) =>
            emitSnapshot(recs, "person-lookup", "running", { failedPages, emptyPages, pageStatusSummary }),
        }),
      );
      enriched.forEach((r, i) => {
        records[i] = r;
      });
    }

    const verifiedCount = countVerified(records);

    if (completesAfterLookup && records.length === 0) {
      throw new Error(
        `[ocr] extraction produced zero records for "${input.pdfOriginalName}" (formType=${input.formType}, sessionId=${id}) — refusing to complete a standalone prep with nothing to review`,
      );
    }

    if (completesAfterLookup) {
      log.success({
        message: `[ocr] review complete — ${records.length} record(s), ${verifiedCount} verified`,
        event: "ocr:review-complete",
        category: "ocr",
        occasion: "completed",
        step: "person-lookup",
        count: records.length,
      });
      emitSnapshot(records, "person-lookup", "done", {
        failedPages,
        emptyPages,
        pageStatusSummary,
      });
      return { status: "complete" };
    }

    log.success({
      message: `[ocr] preparation complete — awaiting operator approval (${records.length} record(s), ${verifiedCount} verified now)`,
      event: "ocr:awaiting-approval",
      category: "ocr",
      occasion: "waiting",
      step: "awaiting-approval",
      count: records.length,
    });
    emitSnapshot(records, "awaiting-approval", "running", {
      failedPages,
      emptyPages,
      pageStatusSummary,
    });
    markOcrAwaitingApproval(openControlDb({ trackerDir }), {
      sessionId: input.sessionId,
      runId,
    });
    return { status: "awaiting-approval" };
  } catch (err) {
    if (isOperatorDiscardAbortError(err)) {
      if (opts.signal?.aborted) throw err;
      log.step(`[ocr] preparation stopped (${input.sessionId}) — operator discarded while prep was running`);
      return { status: "discarded" };
    }
    try {
      writeTracker(
        "failed",
        { ...(lastReviewData ?? {}), formType: input.formType, sessionId: input.sessionId },
        undefined,
        errorMessage(err),
      );
    } catch (innerE) {
      if (isOperatorDiscardAbortError(innerE)) {
        return { status: "discarded" };
      }
      throw innerE;
    }
    throw err;
  } finally {
    clearOcrPrepareAbort(id, runId);
  }
}

const ROSTER_LOAD_MAX_ATTEMPTS = 3;
const ROSTER_LOAD_TIMEOUT_MS = 60_000;
const ROSTER_LOAD_RETRY_BACKOFF_MS = 500;

async function loadRosterWithRetry(
  loadRosterFn: (path: string) => Promise<MatchRosterRow[]>,
  rosterPath: string,
): Promise<MatchRosterRow[]> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= ROSTER_LOAD_MAX_ATTEMPTS; attempt++) {
    try {
      return await withTimeout(
        loadRosterFn(rosterPath),
        ROSTER_LOAD_TIMEOUT_MS,
        `ocr roster load (${rosterPath})`,
      );
    } catch (err) {
      lastErr = err;
      log.warn(
        `[ocr] roster load attempt ${attempt}/${ROSTER_LOAD_MAX_ATTEMPTS} failed for ${rosterPath}: ${errorMessage(err)}`,
      );
      if (attempt < ROSTER_LOAD_MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, ROSTER_LOAD_RETRY_BACKOFF_MS * attempt));
      }
    }
  }
  throw new Error(
    `[ocr] failed to load roster from ${rosterPath} after ${ROSTER_LOAD_MAX_ATTEMPTS} attempts — refusing to run matching against a missing/partial roster: ${errorMessage(lastErr)}`,
    { cause: lastErr },
  );
}

function pushRecordWarning(rec: unknown, warning: string): void {
  const r = rec as { warnings?: string[] };
  r.warnings = [...(r.warnings ?? []), warning];
}


export function operationTraceCode(operationWorkflow: string | undefined): string | undefined {
  switch (operationWorkflow) {
    case "oath-signature": return "os";
    case "oath-upload": return "ou";
    case "emergency-contact": return "ec";
    case "onbase": return "ob";
    case "i9-check": return "ic";
    default: return undefined;
  }
}

export function buildEidLookupItemIdResolver(
  logicalInputs: readonly unknown[],
  itemIds: readonly string[],
): (input: unknown) => string {
  const queueByInputJson = new Map<string, string[]>();
  logicalInputs.forEach((inp, idx) => {
    const key = JSON.stringify(inp);
    const queue = queueByInputJson.get(key);
    if (queue) queue.push(itemIds[idx]);
    else queueByInputJson.set(key, [itemIds[idx]]);
  });
  return (input: unknown): string => {
    const itemId = queueByInputJson.get(JSON.stringify(input))?.shift();
    if (!itemId) {
      throw new Error(
        `ocr eid-lookup fan-out: deriveItemId lookup missed for a person-lookup input — ` +
          `${logicalInputs.length} inputs were keyed`,
      );
    }
    return itemId;
  };
}

interface FanOutChildSpec {
  workflow: "person-lookup";
  itemId: string;
  runId: string;
  recordIndex: number;
  lookupKind: OcrLookupKind;
  formType: string;
}

interface FanOutItem {
  itemId: string;
  index: number;
  kind: OcrLookupKind;
  record: unknown;
  name?: string;
  eid?: string;
}

interface FanOutOpts {
  kind: "person-lookup";
  enqueueItems: FanOutItem[];
  createDependencyBatch: (children: FanOutChildSpec[]) => Promise<void>;
  buildChild: (itemId: string, runId: string, item: FanOutItem) => FanOutChildSpec;
  hasDependencyBatchOverride: boolean;
  enqueueOverrideFn?: () => Promise<void>;
  preEmitPendingForOverride?: () => Promise<void>;
  realEnqueue: (onPreparedItems?: (prepared: Array<{ itemId: string; runId: string }>) => Promise<void>) => Promise<void>;
  patchRecord: (records: unknown[], index: number, outcome: ChildOutcome, kind: OcrLookupKind) => void;
  scheduleDependencyTickOverride?: () => Promise<{ ok: true } | { ok: false; error: string }>;
  records: unknown[];
  spec: AnyOcrFormSpec;
  watchChildren: (opts: WatchChildRunsOpts) => Promise<ChildOutcome[]>;
  trackerDir: string | undefined;
  date: string;
  eidLookupTimeoutMs: number | undefined;
  emitSnapshot: (records: unknown[], step: string, status: TrackerEntry["status"], extras?: Record<string, unknown>) => void;
  failedPages: unknown[];
  emptyPages: number[];
  pageStatusSummary: unknown;
  sqliteDependenciesEnabled: boolean;
  id: string;
  runId: string;
}

async function runFanOutPhase(fanOpts: FanOutOpts): Promise<void> {
  const {
    kind,
    enqueueItems,
    createDependencyBatch,
    buildChild,
    hasDependencyBatchOverride,
    enqueueOverrideFn,
    preEmitPendingForOverride,
    realEnqueue,
    patchRecord,
    scheduleDependencyTickOverride,
    records,
    watchChildren,
    trackerDir,
    date,
    eidLookupTimeoutMs,
    emitSnapshot,
    failedPages,
    emptyPages,
    pageStatusSummary,
    sqliteDependenciesEnabled,
    id,
    runId,
  } = fanOpts;

  let sqliteDependencyMode = false;

  const createAndRecordDependencyBatch = async (children: FanOutChildSpec[]): Promise<void> => {
    await createDependencyBatch(children);
    sqliteDependencyMode = true;
  };

  const wakeDependencyScheduler = async (): Promise<void> => {
    if (scheduleDependencyTickOverride) {
      const outcome = await scheduleDependencyTickOverride();
      if (!outcome.ok) throw new Error(outcome.error);
      return;
    }
    await runDependencySchedulerTickForTrackerDir(trackerDir);
  };

  let progressDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  const waitForChildRuns = async (): Promise<void> => {
    const progressed = new Set<string>();
    const outcomes = await watchChildren({
      workflow: "person-lookup",
      expectedItemIds: enqueueItems.map((e) => e.itemId),
      trackerDir,
      date,
      timeoutMs: eidLookupTimeoutMs ?? 60 * 60_000,
      shouldAbort: () => isOcrPrepareAbortRequested(id, runId),
      onProgress: (outcome, remaining) => {
        const enq = enqueueItems.find((e) => e.itemId === outcome.itemId);
        if (!enq) return;
        progressed.add(outcome.itemId);
        patchRecord(records, enq.index, outcome, enq.kind);
        log.step(`[ocr] ${kind} outcome for rec ${enq.index + 1}: kind=${enq.kind} status=${outcome.status} → record patched (${remaining} remaining)`);
        if (progressDebounceTimer !== null) clearTimeout(progressDebounceTimer);
        progressDebounceTimer = setTimeout(() => {
          progressDebounceTimer = null;
          if (isOcrPrepareAbortRequested(id, runId)) return;
          try {
            emitSnapshot(records, kind, "running", { failedPages, emptyPages, pageStatusSummary });
          } catch (err) {
            log.warn(
              `[ocr] debounced progress snapshot failed (non-fatal; authoritative emit follows on the awaited path): ${errorMessage(err)}`,
            );
          }
        }, 250);
      },
    });
    for (const outcome of outcomes) {
      if (progressed.has(outcome.itemId)) continue;
      const enq = enqueueItems.find((e) => e.itemId === outcome.itemId);
      if (!enq) continue;
      patchRecord(records, enq.index, outcome, enq.kind);
    }
    const seen = new Set(outcomes.map((o) => o.itemId));
    for (const enq of enqueueItems) {
      if (!seen.has(enq.itemId)) {
        patchOcrRecordUnresolved(records, enq.index, `${kind} did not return within timeout`);
      }
    }
    const verifiedCount = countVerified(records);
    log.success(`[ocr] ${kind} complete — ${outcomes.length}/${enqueueItems.length} records resolved, ${verifiedCount} verified`);
    if (progressDebounceTimer !== null) { clearTimeout(progressDebounceTimer); progressDebounceTimer = null; }
    emitSnapshot(records, kind, "running", {
      failedPages,
      emptyPages,
      pageStatusSummary,
    });
  };

  if (enqueueOverrideFn) {
    if (sqliteDependenciesEnabled && hasDependencyBatchOverride) {
      try {
        await createAndRecordDependencyBatch(enqueueItems.map((child) => buildChild(child.itemId, "", child)));
      } catch (err) {
        sqliteDependencyMode = false;
        log.warn(`[ocr] SQLite dependency setup failed; falling back to watchChildRuns: ${errorMessage(err)}`);
      }
    }
    await preEmitPendingForOverride?.();
    await enqueueOverrideFn();
  } else {
    let dependencySetupError: unknown;
    const enqueueWithDependencies = async (withDependencies: boolean): Promise<void> => {
      await realEnqueue(
        withDependencies
          ? async (prepared) => {
              if (!sqliteDependenciesEnabled) return;
              try {
                await createAndRecordDependencyBatch(prepared.map((preparedItem) => {
                  const enqueued = enqueueItems.find((item) => item.itemId === preparedItem.itemId);
                  if (!enqueued) {
                    throw new Error(`No OCR ${kind} metadata for prepared item ${preparedItem.itemId}`);
                  }
                  return buildChild(preparedItem.itemId, preparedItem.runId, enqueued);
                }));
              } catch (err) {
                dependencySetupError = err;
                throw err;
              }
            }
          : undefined,
      );
    };
    try {
      await enqueueWithDependencies(true);
    } catch (err) {
      if (!dependencySetupError) throw err;
      sqliteDependencyMode = false;
      log.warn(`[ocr] SQLite dependency setup failed; falling back to watchChildRuns: ${errorMessage(dependencySetupError)}`);
      await enqueueWithDependencies(false);
    }
  }

  const dispatchSuffix = "waiting for results before approval";
  log.success(`[ocr] ${kind} dispatched to daemon — ${dispatchSuffix}`);
  emitSnapshot(records, kind, "running", {
    failedPages,
    emptyPages,
    pageStatusSummary,
  });

  if (sqliteDependencyMode) {
    log.success(`[ocr] ${kind} dependencies recorded in SQLite; waiting for child tasks to finish`);
    try {
      await wakeDependencyScheduler();
    } catch (err) {
      log.warn(`[ocr] dependency scheduler wake failed for sessionId=${id} runId=${runId} childCount=${enqueueItems.length}; continuing with direct child watch: ${errorMessage(err)}`);
    }
  }
  await waitForChildRuns();
}

const OCR_READER_LOOKBACK_DAYS = 7;

function readPreviousRecords(
  sessionId: string,
  previousRunId: string,
  trackerDir: string | undefined,
  date: string,
): unknown[] {
  const [yStr, mStr, dStr] = date.split("-");
  const anchor = new Date(Number(yStr), Number(mStr) - 1, Number(dStr));
  const latest = findLatestEntryForPredicate({
    workflow: WORKFLOW,
    trackerDir,
    lookbackDays: OCR_READER_LOOKBACK_DAYS,
    ...(Number.isNaN(anchor.getTime()) ? {} : { now: anchor }),
    predicate: (e) => e.id === sessionId && e.runId === previousRunId,
  });
  if (!latest?.data?.records) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(latest.data.records);
  } catch (err) {
    throw new Error(
      `[ocr] carry-forward: previous run (sessionId=${sessionId} previousRunId=${previousRunId}) has unparseable data.records — refusing to silently drop prior human corrections: ${errorMessage(err)}`,
      { cause: err },
    );
  }
  if (!Array.isArray(parsed)) {
    throw new Error(
      `[ocr] carry-forward: previous run (sessionId=${sessionId} previousRunId=${previousRunId}) data.records is not an array (got ${typeof parsed}) — refusing to silently drop prior human corrections`,
    );
  }
  return parsed;
}

function lookupEnqueueEmplId(target: { record: unknown; eid?: string }): string {
  return target.eid ?? extractOcrRecordEid(target.record);
}

function targetName(target: { record?: unknown; rec?: unknown; name?: string }, spec: AnyOcrFormSpec): string {
  return target.name ?? extractOcrRecordName(target.record ?? target.rec, spec);
}

function formatLookupName(raw: string): string {
  return toLastFirstSearchName(raw) || raw.trim();
}

function selectLookupName(rawPrimary: string, suggestions: LookupSuggestion[]): string {
  const primary = rawPrimary.trim();
  const suggestedNames = suggestions
    .map((suggestion) => suggestion.name?.trim() ?? "")
    .filter((name) => name.length > 0);
  const options = uniqueStrings([primary, ...suggestedNames].filter((name) => name.length > 0));
  if (options.length > 1 && areLookupNameVariants(options)) {
    return formatLookupName(
      [...options].sort((a, b) => {
        const tokenDelta = nameTokens(b).length - nameTokens(a).length;
        if (tokenDelta !== 0) return tokenDelta;
        return b.length - a.length;
      })[0],
    );
  }
  return formatLookupName(primary);
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = nameTokens(value).join(" ");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function areLookupNameVariants(names: string[]): boolean {
  const tokenSets = names.map((name) => new Set(nameTokens(name))).filter((tokens) => tokens.size > 0);
  if (tokenSets.length < 2) return false;
  const common = [...tokenSets[0]].filter((token) => tokenSets.every((tokens) => tokens.has(token)));
  const shortest = Math.min(...tokenSets.map((tokens) => tokens.size));
  if (common.length < Math.min(2, shortest)) return false;
  return tokenSets.every((tokens) => common.length / tokens.size >= 0.5);
}

function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export function namesShareIdentityToken(a: string, b: string): boolean {
  const tokensA = new Set(nameTokens(a).filter((t) => t.length >= 2));
  if (tokensA.size === 0) return false;
  return nameTokens(b).some((t) => t.length >= 2 && tokensA.has(t));
}

function countTargetsByRecord(targets: Array<{ index: number }>): Map<number, number> {
  const counts = new Map<number, number>();
  for (const target of targets) {
    counts.set(target.index, (counts.get(target.index) ?? 0) + 1);
  }
  return counts;
}

function countTargetRecords(targets: Array<{ index: number }>): number {
  return new Set(targets.map((target) => target.index)).size;
}

function disambigQueryFromRecord(record: unknown): string {
  const r = record as Record<string, unknown>;
  if (typeof r.printedName === "string" && r.printedName.trim()) return r.printedName.trim();
  const employee = r.employee as Record<string, unknown> | undefined;
  if (employee && typeof employee.name === "string") return employee.name.trim();
  return "";
}
