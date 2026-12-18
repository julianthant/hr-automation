import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { defineWorkflow } from "@hr-automation/workflows/registration";
import { openStateDb } from "@hr-automation/tracker/state/db";
import { registerLocalFile } from "@hr-automation/tracker/files/files";
import { ensurePdfPageCache } from "@hr-automation/tracker/files/pdf-cache";
import { runOcrOrchestrator } from "@hr-automation/workflows/ocr/orchestrator";
import { ocrWorkflow } from "@hr-automation/workflows/ocr";
import { findFrozenTraceId } from "@hr-automation/tracker/find-latest-entry";
import { OcrInputSchema, type OcrInput } from "@hr-automation/workflows/ocr/schema";
import {
  subscribeToApproval,
  emitApproved,
  type ApprovedPayload,
} from "@hr-automation/services/ocr/approval-signal";
import { writeOnePagePdf } from "../../_utils/one-page-pdf.js";
import type { RegisteredWorkflow } from "@hr-automation/runtime/kernel/types";

export interface StubOcrRecord {
  sourcePage: number;
  rowIndex: number;
  printedName: string;
  employeeId: string;
  employeeSigned: boolean;
  officerSigned?: boolean | null;
  dateSigned: string;
  notes?: string[];
  documentType?: string;
  originallyMissing?: string[];
}

export interface StubEcOcrRecord {
  sourcePage: number;
  employee: {
    name: string;
    employeeId: string;
  };
  emergencyContact: {
    name: string;
    relationship: string;
    primary?: boolean;
    sameAddressAsEmployee: boolean;
    address?: { street: string; city?: string; state?: string; zip?: string } | null;
    cellPhone?: string | null;
    homePhone?: string | null;
    workPhone?: string | null;
  };
  notes?: string[];
  documentType?: string;
  originallyMissing?: string[];
}

export interface StubVerifyOcrRecord {
  formKind: "oath" | "emergency-contact" | "unknown";
  sourcePage: number;
  printedName: string;
  employeeId?: string | null;
  officerSigned?: boolean | null;
  paperEmploymentDate?: string | null;
  paperDateSigned?: string | null;
  employeeSigned?: boolean | null;
  paperOfficialName?: string | null;
  documentType?: "expected" | "unknown";
  originallyMissing?: string[];
  notes?: string[];
}

export interface StubRosterRow {
  eid: string;
  name: string;
}

export interface StubOcrState {
  rawRecords: Array<Record<string, unknown>>;
  roster: StubRosterRow[];
}

export interface StubOcrConfig {
  formType?: string;
}

export function makeStubOcrWorkflow(
  state: StubOcrState,
  config: StubOcrConfig = {},
): RegisteredWorkflow<OcrInput, readonly string[]> {
  const formType = config.formType ?? "oath";
  return defineWorkflow({
    name: "ocr",
    label: "OCR",
    archetype: "preview",
    inputSubject: "pdf",
    systems: [],
    authSteps: false,
    steps: ocrWorkflow.config.steps,
    schema: OcrInputSchema,
    getName: (d) => d.pdfOriginalName ?? "",
    getId: (d) => d.sessionId ?? "",
    handler: async (ctx, input: OcrInput) => {
      const orchestratorInput: OcrInput = {
        ...input,
        formType,
        ...(input.parentRunId ?? ctx.parentRunId
          ? { parentRunId: input.parentRunId ?? ctx.parentRunId }
          : {}),
      };
      let lastReviewData: Record<string, unknown> | undefined;
      const result = await runOcrOrchestrator(orchestratorInput, {
        runId: ctx.runId,
        ...(ctx.trackerDir ? { trackerDir: ctx.trackerDir } : {}),
        signal: ctx.signal,
        onPhase: (step) => ctx.reportPhase(step),
        onReviewData: (data) => {
          lastReviewData = data;
        },
        _ocrPipelineOverride: async () => ({
          data: state.rawRecords.map((r) => ({ ...r })),
          provider: "stub",
          attempts: 1,
          cached: false,
        }),
        _loadRosterOverride: async () => state.roster.map((r) => ({ eid: r.eid, name: r.name })),
        _enqueueEidLookupOverride: async () => {
        },
        _disableSqliteDependencies: true,
        _watchChildRunsOverride: async (watchOpts) =>
          watchOpts.expectedItemIds.map((itemId, i) => ({
            workflow: "person-lookup",
            itemId,
            runId: `stub-verify-${i}`,
            status: "done" as const,
            data: {
              emplId: rawRecordEid(state.rawRecords[i]),
              hrStatus: "Active",
              department: "HDH",
              personOrgScreenshot: "x.png",
            },
          })),
      });
      if (result.status === "complete") {
        const reviewData: Record<string, unknown> = { ...(lastReviewData ?? {}) };
        delete reviewData.parentRunId;
        const frozenTraceId = findFrozenTraceId({
          workflow: "ocr",
          runId: ctx.runId,
          ...(ctx.trackerDir ? { trackerDir: ctx.trackerDir } : {}),
        });
        ctx.updateData({
          ...reviewData,
          ...(frozenTraceId ? { __traceId: frozenTraceId } : {}),
          mode: "prepare",
        } as Partial<OcrInput & Record<string, unknown>>);
        return;
      }
      if (result.status !== "awaiting-approval") return;

      const payload: ApprovedPayload = await subscribeToApproval(
        { workflow: "ocr", sessionId: input.sessionId },
        { signal: ctx.signal, ...(ctx.trackerDir ? { trackerDir: ctx.trackerDir } : {}) },
      );
      const reviewData: Record<string, unknown> = { ...(lastReviewData ?? {}) };
      delete reviewData.parentRunId;
      const frozenTraceId = findFrozenTraceId({
        workflow: "ocr",
        runId: ctx.runId,
        ...(ctx.trackerDir ? { trackerDir: ctx.trackerDir } : {}),
      });
      ctx.updateData({
        ...reviewData,
        ...(frozenTraceId ? { __traceId: frozenTraceId } : {}),
        mode: "prepare",
        records: JSON.stringify(payload.records),
        recordCount: String(payload.records.length),
      } as Partial<OcrInput & Record<string, unknown>>);
    },
  }) as unknown as RegisteredWorkflow<OcrInput, readonly string[]>;
}

export async function registerOcrPdf(opts: {
  trackerDir: string;
  fixturePath: string;
  originalName: string;
}): Promise<{ pdfFileId: string; pdfPath: string; usedFixture: boolean }> {
  const db = openStateDb(opts.trackerDir);

  const tryRegister = async (path: string, originalName: string): Promise<string> => {
    const { fileId } = registerLocalFile(db, {
      trackerDir: opts.trackerDir,
      kind: "pdf",
      mimeType: "application/pdf",
      path,
      originalName,
      source: "delegation-ocr-test",
    });
    const pages = await ensurePdfPageCache(db, {
      trackerDir: opts.trackerDir,
      fileId,
      pdfPath: path,
    });
    if (!pages.some((p) => p.status === "ready" && p.imagePath)) {
      throw new Error(`PDF ${path} rendered zero ready pages`);
    }
    return fileId;
  };

  try {
    const fileId = await tryRegister(opts.fixturePath, opts.originalName);
    return { pdfFileId: fileId, pdfPath: opts.fixturePath, usedFixture: true };
  } catch {
    const uploadsDir = join(opts.trackerDir, "uploads");
    mkdirSync(uploadsDir, { recursive: true });
    const synthPath = join(uploadsDir, "synthetic-oath.pdf");
    await writeOnePagePdf(synthPath);
    const fileId = await tryRegister(synthPath, opts.originalName);
    return { pdfFileId: fileId, pdfPath: synthPath, usedFixture: false };
  }
}

export function rawRecordEid(record: Record<string, unknown> | undefined): string {
  if (!record) return "";
  if (typeof record.employeeId === "string") return record.employeeId;
  const employee = record.employee as Record<string, unknown> | undefined;
  if (employee && typeof employee.employeeId === "string") return employee.employeeId;
  return "";
}

export function rawRecordName(record: Record<string, unknown> | undefined): string {
  if (!record) return "";
  if (typeof record.printedName === "string") return record.printedName;
  const employee = record.employee as Record<string, unknown> | undefined;
  if (employee && typeof employee.name === "string") return employee.name;
  return "";
}

export function deriveRosterFromRawRecords(
  rawRecords: ReadonlyArray<Record<string, unknown>>,
): StubRosterRow[] {
  return rawRecords.map((r) => ({ eid: rawRecordEid(r), name: rawRecordName(r) }));
}

export function rawOathRecordFromStub(r: StubOcrRecord): Record<string, unknown> {
  return {
    sourcePage: r.sourcePage,
    rowIndex: r.rowIndex,
    printedName: r.printedName,
    employeeId: r.employeeId,
    employeeSigned: r.employeeSigned,
    officerSigned: r.officerSigned ?? true,
    dateSigned: r.dateSigned,
    notes: r.notes ?? [],
    documentType: r.documentType ?? "expected",
    originallyMissing: r.originallyMissing ?? [],
  };
}

export function rawEcRecordFromStub(r: StubEcOcrRecord): Record<string, unknown> {
  return {
    formKind: "emergency-contact",
    sourcePage: r.sourcePage,
    employee: { ...r.employee },
    emergencyContact: { primary: true, ...r.emergencyContact },
    notes: r.notes ?? [],
    documentType: r.documentType ?? "expected",
    originallyMissing: r.originallyMissing ?? [],
  };
}

export function rawVerifyRecordFromStub(r: StubVerifyOcrRecord): Record<string, unknown> {
  return {
    formKind: r.formKind,
    sourcePage: r.sourcePage,
    printedName: r.printedName,
    employeeId: r.employeeId ?? null,
    ...(r.officerSigned !== undefined ? { officerSigned: r.officerSigned } : {}),
    ...(r.paperEmploymentDate !== undefined ? { paperEmploymentDate: r.paperEmploymentDate } : {}),
    ...(r.paperDateSigned !== undefined ? { paperDateSigned: r.paperDateSigned } : {}),
    ...(r.employeeSigned !== undefined ? { employeeSigned: r.employeeSigned } : {}),
    ...(r.paperOfficialName !== undefined ? { paperOfficialName: r.paperOfficialName } : {}),
    documentType: r.documentType ?? "expected",
    originallyMissing: r.originallyMissing ?? [],
    notes: r.notes ?? [],
  };
}

export function approvedOathRecordsFromStub(records: StubOcrRecord[]): Array<Record<string, unknown>> {
  return records.map((r) => ({
    formKind: "oath",
    sourcePage: r.sourcePage,
    rowIndex: r.rowIndex,
    printedName: r.printedName,
    employeeId: r.employeeId,
    employeeSigned: r.employeeSigned,
    dateSigned: r.dateSigned,
    documentType: r.documentType ?? "expected",
    originallyMissing: r.originallyMissing ?? [],
    notes: r.notes ?? [],
    matchState: "matched",
    matchSource: "form-eid",
    selected: true,
    warnings: [],
  }));
}

export function approvedEcRecordsFromStub(records: StubEcOcrRecord[]): Array<Record<string, unknown>> {
  return records.map((r) => ({
    formKind: "emergency-contact",
    sourcePage: r.sourcePage,
    employee: { ...r.employee },
    emergencyContact: { primary: true, ...r.emergencyContact },
    notes: r.notes ?? [],
    documentType: r.documentType ?? "expected",
    originallyMissing: r.originallyMissing ?? [],
    matchState: "matched",
    matchSource: "form",
    matchConfidence: 1.0,
    selected: true,
    warnings: [],
  }));
}

export { emitApproved };
