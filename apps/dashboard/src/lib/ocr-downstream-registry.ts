import type { ReactNode } from "react";
import { resolveOcrPersonDisplayName } from "@hr-automation/domain/identity/ocr-person-name";
import type { OcrRecordLookupTracker } from "../components/ocr/lookup-status";
import {
  parseI9PrepareRowData,
  parseOathPrepareRowData,
  parsePrepareRowData,
  parseVerifyPrepareRowData,
  type FailedPage,
  type I9PreviewRecord,
  type OathPreviewRecord,
  type PageStatusSummary,
  type PreviewRecord,
  type VerifyLookupKind,
  type VerifyPreviewRecord,
} from "../components/ocr/types";

export type AnyOcrPreviewRecord =
  | PreviewRecord
  | OathPreviewRecord
  | VerifyPreviewRecord
  | I9PreviewRecord;

export function isOathPreviewRecord(record: AnyOcrPreviewRecord): record is OathPreviewRecord {
  return "rowIndex" in record;
}

export function isEcPreviewRecord(record: AnyOcrPreviewRecord): record is PreviewRecord {
  return "emergencyContact" in record;
}

export interface ParsedOcrPrepareRow {
  records: ReadonlyArray<AnyOcrPreviewRecord>;
  pdfOriginalName?: string;
  pdfFileId?: string;
  failedPages?: FailedPage[];
  emptyPages?: number[];
  pageStatusSummary?: PageStatusSummary;
}

export interface OcrDownstreamConfig {
  formKind: "oath" | "emergency-contact" | "verify" | "i9";
  parseRow: (data: Record<string, string> | undefined) => ParsedOcrPrepareRow | null;
  approveUrl: string;
  discardUrl: string;
  editsKey: (ids: { sessionId: string; runId: string }) => string;
  cursorKey: (ids: { sessionId: string; runId: string }) => string;
  hasSignature: boolean;
  supportsForceResearch: boolean;
  recordName: (record: AnyOcrPreviewRecord) => string;
  renderEditor: (args: {
    record: AnyOcrPreviewRecord;
    onChange: (next: AnyOcrPreviewRecord) => void;
    onForceResearch?: (record: AnyOcrPreviewRecord) => void;
    isResearching?: boolean;
    onRelookup?: (lookup: VerifyLookupKind) => void;
    relookupPending?: ReadonlySet<VerifyLookupKind>;
    lookupTracker?: OcrRecordLookupTracker;
  }) => ReactNode;
}

const ocrDownstreamRegistry: Record<string, OcrDownstreamConfig> = {};

export function registerOcrDownstream(
  workflow: string,
  config: OcrDownstreamConfig,
): void {
  ocrDownstreamRegistry[workflow] = config;
}

export function getOcrDownstream(workflow: string): OcrDownstreamConfig {
  const cfg = ocrDownstreamRegistry[workflow];
  if (!cfg) {
    throw new Error(
      `No OCR downstream config registered for workflow="${workflow}". ` +
        `Add an entry in apps/dashboard/src/lib/ocr-downstream-registry.ts.`,
    );
  }
  return cfg;
}

export function hasOcrDownstream(workflow: string): boolean {
  return workflow in ocrDownstreamRegistry;
}

export function resolveOcrConfigForEntry(entry: {
  workflow: string;
  data?: Record<string, string>;
}): OcrDownstreamConfig | null {
  if (entry.workflow !== "ocr") {
    return hasOcrDownstream(entry.workflow) ? getOcrDownstream(entry.workflow) : null;
  }
  const formType = entry.data?.formType;
  if (formType === "verify") {
    if (!hasOcrDownstream("verify")) return null;
    return getOcrDownstream("verify");
  }
  if (formType === "i9") {
    if (!hasOcrDownstream("i9")) return null;
    return getOcrDownstream("i9");
  }
  if (
    formType !== "oath" &&
    formType !== "emergency-contact" &&
    formType !== "onbase-emergency-contact"
  ) {
    console.warn(`resolveOcrConfigForEntry: unknown formType "${String(formType)}" — returning null`);
    return null;
  }
  const key = formType === "oath" ? "oath-signature" : "emergency-contact";
  if (!hasOcrDownstream(key)) return null;
  const base = getOcrDownstream(key);
  return { ...base, supportsForceResearch: true };
}

export function setOcrDownstreamRenderer(
  workflow: string,
  renderer: OcrDownstreamConfig["renderEditor"],
): void {
  const cfg = ocrDownstreamRegistry[workflow];
  if (!cfg) {
    throw new Error(
      `setOcrDownstreamRenderer: workflow="${workflow}" not registered`,
    );
  }
  cfg.renderEditor = renderer;
}

const noopRenderer: OcrDownstreamConfig["renderEditor"] = (_args) => null;

const employeeRecordName: OcrDownstreamConfig["recordName"] = (r) =>
  (r.formKind === "emergency-contact"
    ? resolveOcrPersonDisplayName({
        firstName: (r as PreviewRecord).employee?.firstName,
        lastName: (r as PreviewRecord).employee?.lastName,
        fullName: (r as PreviewRecord).employee?.name,
      })
    : "") || "(no name)";

const OCR_APPROVE_URL = "/api/ocr/approve-batch";
const OCR_DISCARD_URL = "/api/ocr/discard-prepare";

registerOcrDownstream("ocr", {
  formKind: "emergency-contact",
  parseRow: parsePrepareRowData,
  approveUrl: OCR_APPROVE_URL,
  discardUrl: OCR_DISCARD_URL,
  editsKey: ({ sessionId }) => `ocr-edits:${sessionId}`,
  cursorKey: ({ runId }) => `ec-prep-cursor:${runId}`,
  hasSignature: false,
  supportsForceResearch: true,
  recordName: employeeRecordName,
  renderEditor: noopRenderer,
});

registerOcrDownstream("emergency-contact", {
  formKind: "emergency-contact",
  parseRow: parsePrepareRowData,
  approveUrl: OCR_APPROVE_URL,
  discardUrl: OCR_DISCARD_URL,
  editsKey: ({ runId }) => `ec-prep-edits:${runId}`,
  cursorKey: ({ runId }) => `ec-prep-cursor:${runId}`,
  hasSignature: false,
  supportsForceResearch: false,
  recordName: employeeRecordName,
  renderEditor: noopRenderer,
});

registerOcrDownstream("oath-signature", {
  formKind: "oath",
  parseRow: parseOathPrepareRowData,
  approveUrl: OCR_APPROVE_URL,
  discardUrl: OCR_DISCARD_URL,
  editsKey: ({ runId }) => `oath-prep-edits:${runId}`,
  cursorKey: ({ runId }) => `oath-prep-cursor:${runId}`,
  hasSignature: true,
  supportsForceResearch: false,
  recordName: (r) =>
    ("printedName" in r
      ? resolveOcrPersonDisplayName({
          firstName: (r as OathPreviewRecord).firstName,
          lastName: (r as OathPreviewRecord).lastName,
          fullName: (r as OathPreviewRecord).printedName,
        })
      : "") || "(no name)",
  renderEditor: noopRenderer,
});

registerOcrDownstream("verify", {
  formKind: "verify",
  parseRow: parseVerifyPrepareRowData,
  approveUrl: OCR_APPROVE_URL,
  discardUrl: OCR_DISCARD_URL,
  editsKey: ({ runId }) => `verify-prep-edits:${runId}`,
  cursorKey: ({ runId }) => `verify-prep-cursor:${runId}`,
  hasSignature: false,
  supportsForceResearch: false,
  recordName: (r) => ("checks" in r ? (r).name || "(no name)" : "(no name)"),
  renderEditor: noopRenderer,
});

registerOcrDownstream("i9", {
  formKind: "i9",
  parseRow: parseI9PrepareRowData,
  approveUrl: OCR_APPROVE_URL,
  discardUrl: OCR_DISCARD_URL,
  editsKey: ({ runId }) => `i9-prep-edits:${runId}`,
  cursorKey: ({ runId }) => `i9-prep-cursor:${runId}`,
  hasSignature: false,
  supportsForceResearch: false,
  recordName: (r) => ("checks" in r ? (r).name || "(no name)" : "(no name)"),
  renderEditor: noopRenderer,
});
