import { normalizeRunOptions } from "@hr-automation/contracts/run-options";
import { randomUUID } from "node:crypto";
import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { readMultipartRequest } from "../multipart.js";
import {
  ocrApproveBatchBody,
  ocrDiscardBody,
  ocrForceResearchBody,
  ocrRetryPageBody,
  ocrSessionBody,
  ocrVerifyRelookupBody,
  readValidatedJson,
} from "../request-schemas.js";
import { jsonResponse } from "../responses.js";

export function registerOcrRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const { ocr: handlers } = deps.services;

  app.get("/api/ocr/forms", () => jsonResponse(handlers.forms()));

  app.post("/api/ocr/prepare", (c) => handlePrepare(c.req.raw, deps, false));
  app.post("/api/ocr/reupload", (c) => handlePrepare(c.req.raw, deps, true));

  app.post("/api/ocr/approve-batch", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, ocrApproveBatchBody, 1024 * 1024);
    if (!parsed.ok) return parsed.response;
    const result = await handlers.approve(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/ocr/discard-prepare", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, ocrDiscardBody);
    if (!parsed.ok) return parsed.response;
    const result = await deps.services.control.discard(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/ocr/force-research", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, ocrForceResearchBody);
    if (!parsed.ok) return parsed.response;
    const result = await handlers.forceResearch(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/ocr/verify-relookup", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, ocrVerifyRelookupBody);
    if (!parsed.ok) return parsed.response;
    const result = await handlers.verifyRelookup(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/ocr/retry-page", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, ocrRetryPageBody);
    if (!parsed.ok) return parsed.response;
    const result = await handlers.retryPage(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/ocr/reocr-whole-pdf", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, ocrSessionBody);
    if (!parsed.ok) return parsed.response;
    const result = await handlers.reocrWholePdf(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.get("/api/ocr/key-status", () => jsonResponse(handlers.keyStatus()));
}

async function handlePrepare(
  request: Request,
  deps: DashboardHonoDeps,
  isReupload: boolean,
): Promise<Response> {
  const multipart = await readMultipartRequest(request, 50 * 1024 * 1024);
  if (!multipart.ok) return jsonResponse({ ok: false, error: multipart.error }, 400);
  const file = multipart.parsed.files.pdf;
  if (!file) return jsonResponse({ ok: false, error: "missing 'pdf' file part" }, 400);

  const fields = multipart.parsed.fields;
  const requestedSessionId = fields.sessionId?.trim() || undefined;
  if (isReupload && !requestedSessionId) {
    return jsonResponse({ ok: false, error: "sessionId required for reupload" }, 400);
  }

  const formType = fields.formType?.trim() ?? "";
  const targetWorkflow = fields.targetWorkflow?.trim() || undefined;
  const problem = deps.services.setupProblem(formType === "i9" ? "i9-check" : targetWorkflow ?? "")
    ?? (fields.rosterMode?.trim() === "download" ? deps.services.setupProblem("sharepoint-download") : undefined);
  if (problem) return jsonResponse({ ok: false, error: problem }, 400);
  const { pdfPath, pdfFilename } = deps.services.files.saveOcr(file.data);

  const parsed = parseUploadOptions(fields);
  if (parsed instanceof Response) return parsed;
  const { rosterMode, runOptions } = parsed;
  const rosterPath = fields.rosterPath?.trim() || undefined;
  const sessionId = requestedSessionId ?? (isReupload ? undefined : randomUUID());
  const previousRunId = fields.previousRunId?.trim() || undefined;
  const dryRun = fields.dryRun === "true" || fields.dryRun === "1";
  const pdfOriginalName = file.filename ?? pdfFilename;
  const pdfFileId = sessionId
    ? deps.services.files.registerPdf(pdfPath, pdfOriginalName, sessionId, isReupload ? "ocr-reupload" : "ocr-upload")
    : undefined;

  const result = await deps.services.ocr.prepare({
    pdfPath,
    pdfOriginalName,
    pdfFileId,
    formType,
    ...(targetWorkflow ? { targetWorkflow } : {}),
    ...(runOptions.parallelWorkers !== undefined ? { runOptions } : {}),
    rosterMode,
    rosterPath,
    sessionId,
    previousRunId,
    isReupload,
    dryRun,
  });
  return jsonResponse(result.body, result.status);
}

function parseUploadOptions(fields: Record<string, string>) {
  let runOptions;
  try {
    runOptions = normalizeRunOptions({ parallelWorkers: fields.parallelWorkers });
  } catch (err) {
    return jsonResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
  }

  const rosterModeRaw = fields.rosterMode?.trim() || "existing";
  if (
    rosterModeRaw !== "existing"
    && rosterModeRaw !== "download"
    && rosterModeRaw !== "wait"
    && rosterModeRaw !== "none"
  ) {
    return jsonResponse(
      { ok: false, error: `rosterMode: "${rosterModeRaw}" is not one of existing | download | wait | none` },
      400,
    );
  }
  const rosterMode = rosterModeRaw;
  return { runOptions, rosterMode } as const;
}
