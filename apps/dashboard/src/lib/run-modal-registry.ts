import { DASHBOARD_UPLOAD_RUN_WORKFLOWS } from "@hr-automation/domain/dashboard-run-surfaces";

type DashboardUploadRunWorkflow = (typeof DASHBOARD_UPLOAD_RUN_WORKFLOWS)[number];

export const OCR_PREPARE_SUBMIT_URL = "/api/ocr/prepare";

export interface RunModalContext {
  reuploadFor?: { sessionId: string; previousRunId: string };
  lockedFormType?: string;
  oathUploadMode?: "full" | "upload-only";
}

export interface RunModalSubmitResponse {
  ok: boolean;
  parentRunId?: string;
  sessionId?: string;
  runId?: string;
  error?: string;
  duplicate?: boolean;
  priorTicket?: string;
}

export interface RunModalToast {
  title: string;
  description?: string;
}

export interface RunModalSections {
  formType?: boolean;
  roster?: boolean;
  duplicateCheck?: boolean;
  dryRun?: boolean;
  oathUploadMode?: boolean;
  workers?: boolean;
  onbaseDocType?: boolean;
}

export interface RunModalConfig {
  title: (ctx: RunModalContext) => string;
  srDescription: (ctx: RunModalContext) => string;
  submitUrl: (ctx: RunModalContext) => string;
  targetWorkflow?: (ctx: RunModalContext) => string | undefined;
  sections: RunModalSections;
  buildSuccessToast: (resp: RunModalSubmitResponse, file: File) => RunModalToast;
  allowMultipleFiles?: boolean;
  mergeMultipleFiles?: boolean;
  lockedFormType?: string;
}

export const RUN_MODAL_REGISTRY: Record<DashboardUploadRunWorkflow, RunModalConfig> = {
  "emergency-contact": {
    title: () => "Run Emergency Contact",
    srDescription: () =>
      "Upload a PDF of the emergency contact form, choose roster source, optionally enable dry run, then submit to start OCR preparation.",
    submitUrl: ({ reuploadFor }) =>
      reuploadFor ? "/api/ocr/reupload" : "/api/ocr/prepare",
    targetWorkflow: () => "emergency-contact",
    sections: { roster: true, dryRun: true, workers: true },
    lockedFormType: "emergency-contact",
    allowMultipleFiles: true,
    buildSuccessToast: (_resp, file) => ({
      title: "Preparation started",
      description: file.name,
    }),
  },
  "oath-signature": {
    title: () => "Run Oath Signature",
    srDescription: () =>
      "Upload a PDF of the paper oath roster, choose roster source, optionally enable dry run, then submit to start OCR preparation. On approve, OCR fans out one signer per approved record into the Oath Signature queue.",
    submitUrl: ({ reuploadFor }) =>
      reuploadFor ? "/api/ocr/reupload" : "/api/ocr/prepare",
    targetWorkflow: () => "oath-signature",
    sections: { roster: true, dryRun: true, workers: true },
    lockedFormType: "oath",
    allowMultipleFiles: true,
    buildSuccessToast: (_resp, file) => ({
      title: "Preparation started",
      description: file.name,
    }),
  },
  ocr: {
    title: () => "OCR — Prepare",
    srDescription: () =>
      "Upload a PDF to run OCR preparation; choose roster source and form type, then submit.",
    submitUrl: ({ reuploadFor }) =>
      reuploadFor ? "/api/ocr/reupload" : "/api/ocr/prepare",
    sections: { roster: true, formType: true, workers: true },
    allowMultipleFiles: true,
    buildSuccessToast: (_resp, file) => ({
      title: "Preparation started",
      description: file.name,
    }),
  },
  "oath-upload": {
    title: () => "Upload Oath PDF",
    srDescription: ({ oathUploadMode }) =>
      oathUploadMode === "upload-only"
        ? "Upload a paper oath PDF for ServiceNow filing only — OCR and signatures are skipped. The workflow files an HR ticket with the PDF attached and nothing else."
        : "Upload a paper oath PDF. Full process starts OCR prep (approve the extracted rows in the OCR queue); on approve, OCR fans out one signer per approved record into the Oath Signature tab AND one ServiceNow ticket row that waits for every signer to finish before filing. Pick roster source, duplicate check, and dry run.",
    submitUrl: ({ reuploadFor, oathUploadMode }) =>
      reuploadFor
        ? "/api/ocr/reupload"
        : oathUploadMode === "upload-only"
          ? "/api/oath-upload/start"
          : "/api/ocr/prepare",
    targetWorkflow: ({ oathUploadMode }) =>
      oathUploadMode === "upload-only" ? undefined : "oath-upload",
    lockedFormType: "oath",
    sections: { roster: true, duplicateCheck: true, dryRun: true, oathUploadMode: true, workers: true },
    allowMultipleFiles: true,
    buildSuccessToast: (resp, file) => ({
      title: resp.sessionId
        ? `Oath upload queued — session ${resp.sessionId.slice(0, 8)}`
        : "Oath upload queued",
      description: file.name,
    }),
  },
  "i9-check": {
    title: () => "Run I-9 Check",
    srDescription: () =>
      "Upload a scanned I-9 PDF. OCR reads each person's Section 1 + Section 2 pages and matches the Action History roster by name; when it completes, one I-9 Check task per person searches UCPath (one browser per daemon — expect Duo) and appends a row to the master I-9 retention tracker. Re-running the same packet appends again — dedupe the sheet manually. Read-only against UCPath.",
    submitUrl: ({ reuploadFor }) =>
      reuploadFor ? "/api/ocr/reupload" : "/api/ocr/prepare",
    targetWorkflow: () => "i9-check",
    sections: { workers: true },
    lockedFormType: "i9",
    allowMultipleFiles: true,
    buildSuccessToast: (_resp, file) => ({
      title: "I-9 check started",
      description: `${file.name} — UCPath check tasks will queue in I-9 Check and fill the retention tracker`,
    }),
  },
  onbase: {
    title: () => "Run Import",
    srDescription: () =>
      "Pick the OnBase document type, upload one or more PDFs (combined into one document, one page per person), choose roster source, optionally enable dry run, then submit to start OCR preparation. On approve, OCR fans out one OnBase import per person.",
    submitUrl: ({ reuploadFor }) =>
      reuploadFor ? "/api/ocr/reupload" : "/api/ocr/prepare",
    targetWorkflow: () => "onbase",
    sections: { onbaseDocType: true, roster: true, dryRun: true, workers: true },
    allowMultipleFiles: true,
    mergeMultipleFiles: true,
    buildSuccessToast: (_resp, file) => ({
      title: "OnBase preparation started",
      description: file.name,
    }),
  },
};

export function getRunModalConfig(workflow: string): RunModalConfig | undefined {
  return RUN_MODAL_REGISTRY[workflow as DashboardUploadRunWorkflow];
}

export function resolveTargetWorkflow(
  config: RunModalConfig,
  ctx: RunModalContext,
): string | undefined {
  if (config.submitUrl(ctx) !== OCR_PREPARE_SUBMIT_URL) return undefined;
  return config.targetWorkflow?.(ctx);
}

export function isRunModalEnabled(workflow: string): boolean {
  return workflow in RUN_MODAL_REGISTRY;
}
