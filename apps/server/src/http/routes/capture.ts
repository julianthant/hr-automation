import { createReadStream } from "node:fs";
import { stat as statAsync } from "node:fs/promises";
import type { Hono } from "hono";

import type { DashboardHonoDeps } from "../context.js";
import { readMultipartRequest } from "../multipart.js";
import {
  captureDeletePhotoBody,
  captureDiscardBody,
  captureReorderBody,
  captureStartBody,
  captureTokenBody,
  captureValidateBody,
  readValidatedJson,
} from "../request-schemas.js";
import { jsonResponse } from "../responses.js";

export function registerCaptureRoutes(app: Hono, deps: DashboardHonoDeps): void {
  registerPhoneRoutes(app, deps);
  registerPhotoRoutes(app, deps);
  registerReplacementRoutes(app, deps);
  registerCaptureAssets(app, deps);
}

function registerPhoneRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const { capture } = deps.services;
  app.post("/api/capture/start", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, captureStartBody);
    if (!parsed.ok) return parsed.response;
    const result = await capture.start(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.get("/capture/:token", () => {
    return new Response(capture.mobileHtml(), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  });

  app.get("/api/capture/manifest/:token", (c) => {
    const ua = c.req.header("user-agent");
    const forwarded = c.req.header("x-forwarded-for");
    const remoteIp = forwarded?.split(",")[0]?.trim();
    const result = capture.manifest(c.req.param("token"), { userAgent: ua, ip: remoteIp });
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/capture/upload", async (c) => {
    const token = c.req.query("token") ?? "";
    const multipart = await readMultipartRequest(c.req.raw, 11 * 1024 * 1024);
    if (!multipart.ok) return jsonResponse({ ok: false, error: multipart.error }, 400);
    const file = multipart.parsed.files.file;
    if (!file) return jsonResponse({ ok: false, error: "missing 'file' part" }, 400);
    const result = await capture.upload({ token, bytes: file.data, originalName: file.filename ?? "upload" });
    return jsonResponse(result.body, result.status);
  });
}

function registerPhotoRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const { capture } = deps.services;
  app.post("/api/capture/delete-photo", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, captureDeletePhotoBody);
    if (!parsed.ok) return parsed.response;
    const result = await capture.deletePhoto(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/capture/finalize", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, captureTokenBody);
    if (!parsed.ok) return parsed.response;
    const result = await capture.finalize(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/capture/discard", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, captureDiscardBody);
    if (!parsed.ok) return parsed.response;
    const result = capture.discard(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.get("/api/capture/sessions", () => {
    return jsonResponse(capture.sessions());
  });

  app.get("/api/capture/photos/:sessionId/:index", async (c) => {
    const sessionId = c.req.param("sessionId");
    const index = Number(c.req.param("index"));
    if (!/^[a-f0-9-]{8,80}$/i.test(sessionId) || !Number.isInteger(index) || index < 0) {
      return new Response(null, { status: 404 });
    }
    const photo = capture.photo(sessionId, index);
    if (!photo) return new Response(null, { status: 404 });
    const filePath = photo.path;
    let photoStat;
    try {
      photoStat = await statAsync(filePath);
    } catch {
      return new Response(null, { status: 404 });
    }
    return new Response(createReadStream(filePath) as unknown as BodyInit, {
      headers: {
        "Content-Type": photo.mime,
        "Cache-Control": "no-cache, must-revalidate",
        "Content-Length": String(photoStat.size),
      },
    });
  });
}

function registerReplacementRoutes(app: Hono, deps: DashboardHonoDeps): void {
  const { capture } = deps.services;
  app.post("/api/capture/replace-photo", async (c) => {
    const multipart = await readMultipartRequest(c.req.raw, 11 * 1024 * 1024);
    if (!multipart.ok) return jsonResponse({ ok: false, error: multipart.error }, 400);
    const file = multipart.parsed.files.file;
    if (!file) return jsonResponse({ ok: false, error: "missing 'file' part" }, 400);
    const token = multipart.parsed.fields.token ?? "";
    const indexRaw = multipart.parsed.fields.index;
    if (!token) return jsonResponse({ ok: false, error: "missing 'token' field" }, 400);
    if (indexRaw === undefined) return jsonResponse({ ok: false, error: "missing 'index' field" }, 400);
    const index = Number(indexRaw);
    if (!Number.isInteger(index) || index < 0) {
      return jsonResponse({ ok: false, error: "'index' must be a non-negative integer" }, 400);
    }
    const blurField = multipart.parsed.fields.blurScore;
    const blurScore = blurField !== undefined && blurField !== "" ? Number(blurField) : undefined;
    const result = await capture.replacePhoto({
      token,
      index,
      bytes: file.data,
      originalName: file.filename ?? "upload",
      ...(typeof blurScore === "number" && Number.isFinite(blurScore) ? { blurScore } : {}),
    });
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/capture/reorder", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, captureReorderBody);
    if (!parsed.ok) return parsed.response;
    const result = capture.reorder(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.post("/api/capture/validate", async (c) => {
    const parsed = await readValidatedJson(c.req.raw, captureValidateBody);
    if (!parsed.ok) return parsed.response;
    const result = capture.validate(parsed.body);
    return jsonResponse(result.body, result.status);
  });

  app.get("/api/capture/registry", () => jsonResponse(capture.registry));

}

function registerCaptureAssets(app: Hono, deps: DashboardHonoDeps) {
  const { capture } = deps.services;
  app.get("/capture-assets/heic2any.min.js", () => {
    const asset = capture.heicAsset();
    if (!asset) {
      return new Response("heic2any not installed on dashboard host - run `npm install heic2any`", {
        status: 502,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    return new Response(asset as unknown as BodyInit, {
      headers: {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
        "Content-Length": String(asset.length),
      },
    });
  });
}
