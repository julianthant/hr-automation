import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { CaptureSessionStore } from "./sessions.js";
import type { RouteResult } from "./server.js";

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
function uniquePhotoFilename(ext: string): string {
  return `${Date.now()}-${randomBytes(4).toString("hex")}${ext}`;
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  heif: "image/heif",
};

function mimeFromExt(name: string): string {
  const m = name.match(/\.([a-z0-9]+)$/i);
  if (!m) return "application/octet-stream";
  return MIME_BY_EXT[m[1].toLowerCase()] ?? "application/octet-stream";
}

function extFromMime(mime: string, fallback: string): string {
  const entry = Object.entries(MIME_BY_EXT).find(([, m]) => m === mime);
  return entry ? `.${entry[0]}` : fallback;
}

type PhotoStoreMeta = {
  filename: string;
  sizeBytes: number;
  mime: string;
  blurScore?: number;
  blurFlagged?: boolean;
};

async function persistPhoto<T>(
  fullPath: string,
  bytes: Uint8Array,
  meta: { filename: string; mime: string },
  blurScore: number | undefined,
  storeOp: (m: PhotoStoreMeta) => T | null,
): Promise<T | null> {
  await writeFile(fullPath, bytes);
  const blurFlagged = typeof blurScore === "number" ? blurScore < 80 : undefined;
  const storeMeta: PhotoStoreMeta = {
    filename: meta.filename,
    sizeBytes: bytes.length,
    mime: meta.mime,
    ...(typeof blurScore === "number" ? { blurScore } : {}),
    ...(blurFlagged !== undefined ? { blurFlagged } : {}),
  };
  const result = storeOp(storeMeta);
  if (result === null) {
    await unlink(fullPath).catch(() => {});
    return null;
  }
  return result;
}

export interface HandleUploadInput {
  token: string;
  bytes: Buffer;
  originalName: string;
  blurScore?: number;
}

export interface HandleUploadContext {
  store: CaptureSessionStore;
  photosDir: string;
}

export async function handleUpload(
  input: HandleUploadInput,
  ctx: HandleUploadContext,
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
  if (input.bytes.length === 0) {
    return { status: 400, body: { ok: false, error: "photo is empty" } };
  }
  if (input.bytes.length > MAX_PHOTO_BYTES) {
    return { status: 413, body: { ok: false, error: "photo too large (>10 MB)" } };
  }

  const dir = join(ctx.photosDir, session.sessionId);
  await mkdir(dir, { recursive: true });
  const mime = mimeFromExt(input.originalName);
  const ext = extFromMime(mime, ".jpg");
  const filename = uniquePhotoFilename(ext);
  const fullPath = join(dir, filename);
  const photo = await persistPhoto(fullPath, input.bytes, { filename, mime }, input.blurScore,
    (m) => ctx.store.addPhoto(session.sessionId, m));
  if (!photo) {
    return { status: 409, body: { ok: false, error: "session no longer open" } };
  }

  return {
    status: 200,
    body: {
      ok: true,
      photoIndex: photo.index,
      totalPhotos: session.photos.length,
      ...(typeof photo.blurScore === "number" ? { blurScore: photo.blurScore } : {}),
      ...(typeof photo.blurFlagged === "boolean" ? { blurFlagged: photo.blurFlagged } : {}),
    },
  };
}

export interface HandleDeletePhotoInput {
  token: string;
  index: number;
}

export async function handleDeletePhoto(
  input: HandleDeletePhotoInput,
  ctx: HandleUploadContext,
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
  if (!Number.isInteger(input.index) || input.index < 0) {
    return { status: 400, body: { ok: false, error: "index out of range" } };
  }
  const removed = ctx.store.removePhoto(session.sessionId, input.index);
  if (!removed) {
    return { status: 400, body: { ok: false, error: "index out of range" } };
  }
  await unlink(join(ctx.photosDir, session.sessionId, removed.filename)).catch(() => {});
  return {
    status: 200,
    body: { ok: true, totalPhotos: session.photos.length },
  };
}

export interface HandleReplacePhotoInput {
  token: string;
  index: number;
  bytes: Buffer;
  originalName: string;
  blurScore?: number;
}

export async function handleReplacePhoto(
  input: HandleReplacePhotoInput,
  ctx: HandleUploadContext,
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
  if (!Number.isInteger(input.index) || input.index < 0) {
    return { status: 400, body: { ok: false, error: "index out of range" } };
  }
  if (input.bytes.length === 0) {
    return { status: 400, body: { ok: false, error: "photo is empty" } };
  }
  if (input.bytes.length > MAX_PHOTO_BYTES) {
    return { status: 413, body: { ok: false, error: "photo too large (>10 MB)" } };
  }

  const existing = session.photos.find((p) => p.index === input.index);
  if (!existing) {
    return { status: 400, body: { ok: false, error: "index out of range" } };
  }

  const dir = join(ctx.photosDir, session.sessionId);
  await mkdir(dir, { recursive: true });
  const mime = mimeFromExt(input.originalName);
  const ext = extFromMime(mime, ".jpg");
  const filename = `${String(input.index).padStart(3, "0")}-${uniquePhotoFilename(ext)}`;
  const fullPath = join(dir, filename);
  const result = await persistPhoto(fullPath, input.bytes, { filename, mime }, input.blurScore,
    (m) => ctx.store.replacePhoto(session.sessionId, input.index, m));
  if (!result) {
    return { status: 409, body: { ok: false, error: "session no longer open" } };
  }

  return {
    status: 200,
    body: {
      ok: true,
      ...(typeof result.replaced.blurScore === "number" ? { blurScore: result.replaced.blurScore } : {}),
      ...(typeof result.replaced.blurFlagged === "boolean" ? { blurFlagged: result.replaced.blurFlagged } : {}),
    },
  };
}

export interface HandleReorderInput {
  token: string;
  fromIndex: number;
  toIndex: number;
}

export function handleReorder(
  input: HandleReorderInput,
  ctx: { store: CaptureSessionStore },
): RouteResult {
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
  const ok = ctx.store.reorderPhotos(
    session.sessionId,
    input.fromIndex,
    input.toIndex,
  );
  if (!ok) {
    return { status: 400, body: { ok: false, error: "invalid reorder" } };
  }
  return {
    status: 200,
    body: { ok: true, order: session.photos.map((p) => p.index) },
  };
}
