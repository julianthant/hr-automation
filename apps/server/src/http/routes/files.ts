import { basename } from "node:path";
import { existsSync } from "node:fs";
import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { streamFileResponse, textResponse } from "../responses.js";

function buildContentDisposition(originalName: string): string {
  const base = basename(originalName);
  const safeAscii = base.replace(/[^ -~]|["\\]/g, "_");
  const utf8Encoded = encodeURIComponent(base);
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${utf8Encoded}`;
}

function parsePdfPageParam(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const page = Number(raw);
  if (!Number.isInteger(page) || page < 1 || page > 9999) return null;
  return page;
}

export function registerFileRoutes(app: Hono, deps: DashboardHonoDeps): void {
  app.get("/api/files/:fileId/download", async (c) => {
    const file = deps.services.files.registered(c.req.param("fileId"));
    if (!file || !existsSync(file.storagePath)) return textResponse("not found", 404);
    return await streamFileResponse(file.storagePath, {
      contentType: file.mimeType,
      cacheControl: "no-store",
      disposition: buildContentDisposition(file.originalName),
    });
  });

  app.get("/api/files/:fileId/original", async (c) => {
    const file = deps.services.files.registered(c.req.param("fileId"));
    if (!file || !existsSync(file.storagePath)) return textResponse("not found", 404);
    return await streamFileResponse(file.storagePath, {
      contentType: file.mimeType,
      cacheControl: "no-store",
    });
  });

  app.get("/api/files/:fileId/pages/:page", async (c) => {
    const page = parsePdfPageParam(c.req.param("page"));
    if (page === null) return textResponse("invalid page", 400);
    const fileId = c.req.param("fileId");
    const file = deps.services.files.registered(fileId);
    if (!file || !existsSync(file.storagePath)) return textResponse("not found", 404);
    let cached = deps.services.files.page(fileId, page);
    if (!cached || cached.status !== "ready" || !cached.imagePath || !existsSync(cached.imagePath)) {
      await deps.services.files.cache(fileId, file.storagePath);
      cached = deps.services.files.page(fileId, page);
    }
    if (!cached || cached.status !== "ready" || !cached.imagePath || !existsSync(cached.imagePath)) {
      return textResponse("not found", 404);
    }
    return await streamFileResponse(cached.imagePath, {
      contentType: cached.mimeType ?? "image/png",
      cacheControl: "public, max-age=31536000, immutable",
    });
  });
}
