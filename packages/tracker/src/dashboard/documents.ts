import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { getRegisteredFile, registerLocalFile } from "../files/files.js";
import { ensurePdfPageCache, getCachedPage } from "../files/pdf-cache.js";
import { getProjectionDb, type DashboardScope } from "./scope.js";
import { openStateDb } from "../state/db.js";
import { log } from "../log.js";
import { mkdir, writeFile } from "node:fs/promises";
import { uploadsDir } from "../paths.js";
import { SCREENSHOTS_DIR, buildScreenshotsHandler, resolveScreenshotPath } from "./screenshots.js";

function registerPdf(
  deps: DashboardScope, pdfPath: string, originalName: string, itemId: string, source: "ocr-upload" | "ocr-reupload" | "oath-upload",
) {
  const db = getProjectionDb(deps);
  if (!db) return;
  const trackerDir = deps.dir;
  const { fileId } = registerLocalFile(db, {
    trackerDir, kind: "pdf", mimeType: "application/pdf", path: pdfPath,
    originalName, source, workflow: source === "oath-upload" ? "oath-upload" : "ocr", itemId,
  });
  void ensurePdfPageCache(db, { trackerDir, fileId, pdfPath }).catch(err => {
    log.warn("PDF preview cache preparation failed: " + String(err));
  });
  return fileId;
}

export function documents(deps: DashboardScope) {
  const { dir, screenshotsDir = SCREENSHOTS_DIR } = deps;
  return {
    screenshots: buildScreenshotsHandler({ dir, screenshotsDir }),
    screenshot: (filename: string) => resolveScreenshotPath(filename, screenshotsDir),
    registered: (id: string) => getRegisteredFile(openStateDb(dir), id),
    page: (fileId: string, page: number) => getCachedPage(openStateDb(dir), fileId, page),
    cache: (fileId: string, pdfPath: string) => ensurePdfPageCache(openStateDb(dir), { trackerDir: dir, fileId, pdfPath }),
    registerPdf: registerPdf.bind(null, deps),
    saveOath: (data: Buffer, name: string) => saveUploadedPdf(data, name, dir),
    saveOcr(data: Buffer) {
      const folder = uploadsDir(dir);
      mkdirSync(folder, { recursive: true });
      const pdfFilename = `${randomUUID()}.pdf`;
      const pdfPath = join(folder, pdfFilename);
      writeFileSync(pdfPath, data);
      return { pdfPath, pdfFilename };
    },
  };
}

async function saveUploadedPdf(
  bytes: Buffer,
  filename: string,
  trackerDir: string,
): Promise<string> {
  const dir = uploadsDir(trackerDir);
  await mkdir(dir, { recursive: true });
  const sanitized = filename.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 64);
  const path = join(dir, `${randomUUID()}-${sanitized}`);
  await writeFile(path, bytes);
  return path;
}
