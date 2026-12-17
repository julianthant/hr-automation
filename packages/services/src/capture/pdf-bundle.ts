import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname } from "node:path";

export async function bundlePhotosToPdf(
  imagePaths: string[],
  outPath: string,
): Promise<void> {
  if (imagePaths.length === 0) {
    throw new Error(
      `bundlePhotosToPdf: no photos to bundle (0 image paths) for output "${outPath}" — refusing to synthesize a blank PDF`,
    );
  }
  mkdirSync(dirname(outPath), { recursive: true });
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.create();

  for (const p of imagePaths) {
    const bytes = readFileSync(p);
    const ext = extname(p).toLowerCase();
    let img;
    if (ext === ".jpg" || ext === ".jpeg") {
      img = await doc.embedJpg(bytes);
    } else if (ext === ".png") {
      img = await doc.embedPng(bytes);
    } else {
      img = await doc.embedJpg(bytes);
    }
    const page = doc.addPage([img.width, img.height]);
    page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
  }

  const pdfBytes = await doc.save();
  writeFileSync(outPath, pdfBytes);
}
