import type { ZodType } from "zod/v4";
import type { RunOptions } from "../run-options.js";

export interface RosterRow {
  eid: string;
  name: string;
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
}

export type LookupKind = "name" | "verify" | "verify-only" | null;

export interface OcrApproveRecordContext {
  sessionId: string;
  runId: string;
  parentRunId?: string;
  pdfOriginalName?: string;
  pdfFileId?: string;
  pdfPath?: string;
}

export interface OcrApproveDocument<TPreview> {
  records: TPreview[];
  sessionId: string;
  runId: string;
  perRecordItemIds: string[];
  pdfOriginalName?: string;
  pdfFileId?: string;
  pdfHash?: string;
  pdfPath?: string;
  dryRun?: boolean;
}

export interface OcrFormSpec<TOcr, TPreview, TFanOut = unknown, TDocFanOut = unknown> {
  formType: string;

  label: string;

  description: string;

  prompt: string;

  ocrRecordSchema: ZodType<TOcr>;

  ocrArraySchema: ZodType<TOcr[]>;

  schemaName: string;

  matchRecord(input: { record: TOcr; roster: RosterRow[] }): Promise<TPreview>;

  applyDisambiguation(input: {
    record: TPreview;
    result: { eid: string | null; confidence: number };
  }): TPreview;

  needsLookup(record: TPreview): LookupKind;

  carryForwardKey(record: TPreview): string;

  applyCarryForward(input: { v2: TPreview; v1: TPreview }): TPreview;

  isForceResearchFlag(record: TPreview): boolean;

  approveTo?: {
    workflow: string;
    deriveInput: (record: TPreview, ctx: OcrApproveRecordContext) => TFanOut;
    deriveItemId: (record: TPreview, parentRunId: string, index: number) => string;
    canFanOut?: (record: TPreview) => boolean;
  };

  approveDocumentTo?: {
    workflow: string;
    deriveInput: (doc: OcrApproveDocument<TPreview>) => TDocFanOut;
    deriveItemId: (doc: OcrApproveDocument<TPreview>) => string;
  };

  rosterMode: "required" | "optional";

  secondOpinion?: {
    isSuspect: (record: TPreview) => boolean;
    reason: (record: TPreview) => string;
    readName: (record: TPreview) => string;
    rank: (record: TPreview) => number;
  };

  completeDelegatedRun?: boolean;

  placeholderFields?(): Record<string, unknown>;

  traceCode?: string;

  enrichRecords?(input: {
    records: TPreview[];
    runId: string;
    sessionId: string;
    trackerDir: string | undefined;
    date: string;
    parentSubject: string | undefined;
    rootTracePrefix: string;
    runOptions: RunOptions | undefined;
    emitProgress: (records: TPreview[]) => void;
  }): Promise<TPreview[]>;
}

export type AnyOcrFormSpec = OcrFormSpec<unknown, unknown, unknown, unknown>;
