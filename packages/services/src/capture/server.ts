import { rmSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { CaptureSession, CaptureSessionStore } from "./sessions.js";
import { qrSvgFor } from "./qr.js";
import { bundlePhotosToPdf } from "./pdf-bundle.js";
import { validWebUrl } from "@hr-automation/platform/web-url";
import { log } from "@hr-automation/tracker/log";

export interface RouteResult {
  status: number;
  body: unknown;
}

export {
  handleUpload, handleReplacePhoto, handleDeletePhoto, handleReorder,
  type HandleUploadInput, type HandleUploadContext, type HandleDeletePhotoInput,
  type HandleReplacePhotoInput, type HandleReorderInput,
} from "./photos.js";

const SHORTCODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
function genShortcode(): string {
  const bytes = randomBytes(4);
  let out = "";
  for (const b of bytes) out += SHORTCODE_ALPHABET[b % SHORTCODE_ALPHABET.length];
  return `${out.slice(0, 2)}-${out.slice(2, 4)}`;
}

export interface HandleStartInput {
  workflow: string;
  contextHint?: string;
}

export interface HandleStartContext {
  store: CaptureSessionStore;
  publicUrl?: string;
  onFinalize: CaptureSession["onFinalize"];
}

export async function handleStart(
  input: HandleStartInput,
  ctx: HandleStartContext,
): Promise<RouteResult> {
  if (!input.workflow || typeof input.workflow !== "string") {
    return { status: 400, body: { ok: false, error: "workflow is required" } };
  }
  if (ctx.publicUrl && (!validWebUrl(ctx.publicUrl) || /[?#]/.test(ctx.publicUrl))) {
    return {
      status: 503,
      body: { ok: false, error: "CAPTURE_PUBLIC_URL must be an HTTP(S) base URL without credentials, query or fragment." },
    };
  }
  if (!ctx.publicUrl) {
    return {
      status: 503,
      body: {
        ok: false,
        error:
          "Capture requires ngrok or CAPTURE_PUBLIC_URL. There is no LAN fallback. Configure a trusted Capture endpoint before restarting.",
      },
    };
  }
  const baseUrl = ctx.publicUrl.replace(/\/+$/, "");

  const session = ctx.store.create({
    workflow: input.workflow,
    contextHint: input.contextHint,
    onFinalize: ctx.onFinalize,
  });

  const captureUrl = `${baseUrl}/capture/${session.token}`;
  const qrSvg = await qrSvgFor(captureUrl);
  const shortcode = genShortcode();

  return {
    status: 200,
    body: {
      ok: true,
      sessionId: session.sessionId,
      token: session.token,
      captureUrl,
      qrSvg,
      shortcode,
      expiresAt: session.expiresAt,
    },
  };
}

export interface HandleManifestContext {
  store: CaptureSessionStore;
  phoneInfo?: { userAgent?: string; ip?: string };
}

export function handleManifest(
  token: string,
  ctx: HandleManifestContext,
): RouteResult {
  const session = ctx.store.getByToken(token);
  if (!session) {
    return { status: 404, body: { ok: false, error: "session not found" } };
  }
  ctx.store.markPhoneConnected(session.sessionId, ctx.phoneInfo);
  return {
    status: 200,
    body: {
      ok: true,
      state: session.state,
      photos: session.photos,
      workflow: session.workflow,
      contextHint: session.contextHint,
      expiresAt: session.expiresAt,
    },
  };
}

export interface HandleValidateInput {
  sessionId: string;
}

export function handleValidate(
  input: HandleValidateInput,
  ctx: { store: CaptureSessionStore },
): RouteResult {
  const session = ctx.store.getById(input.sessionId);
  if (!session) {
    return { status: 404, body: { ok: false, error: "session not found" } };
  }
  const photoCount = session.photos.length;
  const totalBytes = session.photos.reduce((n, p) => n + p.sizeBytes, 0);
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (photoCount === 0) blockers.push("No photos captured.");
  if (photoCount > 50) {
    warnings.push(`${photoCount} photos — bundle may be large.`);
  }
  if (totalBytes > 80 * 1024 * 1024) {
    warnings.push(
      `Bundle size ${(totalBytes / 1024 / 1024).toFixed(1)} MB — server PDF build may be slow.`,
    );
  }
  return {
    status: 200,
    body: {
      ok: blockers.length === 0,
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(blockers.length > 0 ? { blockers } : {}),
    },
  };
}

export interface HandleFinalizeInput {
  token: string;
}

export interface HandleFinalizeContext {
  store: CaptureSessionStore;
  photosDir: string;
  uploadsDir: string;
}

export async function handleFinalize(
  input: HandleFinalizeInput,
  ctx: HandleFinalizeContext,
): Promise<RouteResult> {
  const session = ctx.store.getByToken(input.token);
  if (!session) {
    return { status: 404, body: { ok: false, error: "session not found" } };
  }
  if (session.state !== "open") {
    return {
      status: 409,
      body: { ok: false, error: `session is ${session.state}` },
    };
  }
  if (session.photos.length === 0) {
    return {
      status: 400,
      body: { ok: false, error: "cannot finalize: no photos captured" },
    };
  }

  ctx.store.setState(session.sessionId, "finalizing");

  void (async () => {
    try {
      const photoPaths = session.photos.map((p) =>
        join(ctx.photosDir, session.sessionId, p.filename),
      );
      const pdfPath = join(ctx.uploadsDir, `${session.sessionId}.pdf`);
      await bundlePhotosToPdf(photoPaths, pdfPath);
      ctx.store.setPdfPath(session.sessionId, pdfPath);
      ctx.store.setState(session.sessionId, "finalized");
      const updated = ctx.store.getById(session.sessionId);
      if (updated) {
        try {
          await updated.onFinalize(updated);
        } catch (err) {
          log.warn(
            `capture onFinalize failed (session ${session.sessionId}): ${String(err)}`,
          );
        }
      }
    } catch (err) {
      log.warn(`capture finalize bundle failed (session ${session.sessionId}): ${String(err)}`);
      ctx.store.setState(session.sessionId, "discarded");
    }
  })();

  return { status: 200, body: { ok: true, sessionId: session.sessionId } };
}

export interface HandleDiscardInput {
  sessionId: string;
  reason?: string;
}

export interface HandleDiscardContext {
  store: CaptureSessionStore;
  photosDir: string;
}

export function handleDiscard(
  input: HandleDiscardInput,
  ctx: HandleDiscardContext,
): RouteResult {
  const session = ctx.store.getById(input.sessionId);
  if (!session) {
    return { status: 404, body: { ok: false, error: "session not found" } };
  }
  ctx.store.setState(session.sessionId, "discarded");
  try {
    rmSync(join(ctx.photosDir, session.sessionId), {
      recursive: true,
      force: true,
    });
  } catch { log.debug("Capture photo cleanup unavailable") }
  return { status: 200, body: { ok: true } };
}
