import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { getRegisteredFile, registerLocalFile } from "../files/files.js";
import { ensurePdfPageCache, getCachedPage } from "../files/pdf-cache.js";
import { getProjectionDb, type DashboardScope } from "./scope.js";
import { log } from "../../utils/log.js";
import { saveUploadedPdf } from "./oath-upload/http.js";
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
  const { stateDb, dir, screenshotsDir = SCREENSHOTS_DIR } = deps;
  return {
    screenshots: buildScreenshotsHandler({ dir, screenshotsDir }),
    screenshot: (filename: string) => resolveScreenshotPath(filename, screenshotsDir),
    registered: (id: string) => getRegisteredFile(stateDb, id),
    page: (fileId: string, page: number) => getCachedPage(stateDb, fileId, page),
    cache: (fileId: string, pdfPath: string) => ensurePdfPageCache(stateDb, { trackerDir: dir, fileId, pdfPath }),
    registerPdf: registerPdf.bind(null, deps),
    saveOath: (data: Buffer, name: string) => saveUploadedPdf(data, name, dir),
    saveOcr(data: Buffer) {
      const uploadsDir = join(dir, "uploads");
      mkdirSync(uploadsDir, { recursive: true });
      const pdfFilename = `${randomUUID()}.pdf`;
      const pdfPath = join(uploadsDir, pdfFilename);
      writeFileSync(pdfPath, data);
      return { pdfPath, pdfFilename };
    },
  };
}
