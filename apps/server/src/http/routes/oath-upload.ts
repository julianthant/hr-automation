import { createHash, randomUUID } from "node:crypto";
import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { readMultipartRequest } from "../multipart.js";
import { oathUploadCancelBody, readValidatedJson } from "../request-schemas.js";
import { jsonResponse } from "../responses.js";

export function registerOathUploadRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const { oath: handlers, files } = deps.services;

  app.get("/api/oath-upload/check-duplicate", async (c) => {
    const hash = c.req.query("hash") ?? "";
    const lookbackDays = c.req.query("lookbackDays")
      ? Number(c.req.query("lookbackDays"))
      : undefined;
    const result = await handlers.duplicateCheck({ hash, lookbackDays });
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/oath-upload/cancel", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, oathUploadCancelBody);
    if (!parsed.ok) return parsed.response;
    const result = await handlers.cancel(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/oath-upload/start", async (c) => {
    const multipart = await readMultipartRequest(c.req.raw, 50 * 1024 * 1024);
    if (!multipart.ok) return jsonResponse({ ok: false, error: multipart.error }, 400);
    const file = multipart.parsed.files.pdf;
    if (!file) return jsonResponse({ ok: false, error: "missing 'pdf' file part" }, 400);

    const pdfOriginalName = file.filename ?? "upload.pdf";
    const pdfPath = await files.saveOath(file.data, pdfOriginalName);
    const pdfHash = createHash("sha256").update(file.data).digest("hex");
    const sessionId = multipart.parsed.fields.sessionId?.trim() || randomUUID();

    const pdfFileId = files.registerPdf(pdfPath, pdfOriginalName, sessionId, "oath-upload");
    const mode = (multipart.parsed.fields.mode?.trim() ?? "full") as "full" | "upload-only";
    const dryRun = multipart.parsed.fields.dryRun === "true" || multipart.parsed.fields.dryRun === "1";

    const result = await handlers.start({
      pdfPath,
      pdfOriginalName,
      pdfFileId,
      pdfHash,
      sessionId,
      mode,
      dryRun,
    });
    return jsonResponse(result.body, result.status);
  });
}
