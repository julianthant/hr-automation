import { createRequire } from "module";
import { readFile, stat, unlink } from "fs/promises";
import { log } from "@hr-automation/tracker/log";

const require = createRequire(import.meta.url);

interface PdfParseTextResult {
  pages?: Array<{ text?: string }>;
}
interface PdfParseInstance {
  load(): Promise<void>;
  getText(): Promise<PdfParseTextResult>;
}
const { PDFParse } = require("pdf-parse") as {
  PDFParse: new (opts: { url: string }) => PdfParseInstance;
};

export async function validatePdf(filepath: string): Promise<boolean> {
  const fileStat = await stat(filepath);
  if (fileStat.size === 0) return false;

  const buffer = await readFile(filepath);
  const text = buffer.toString("utf-8");

  if (text.includes("No Data Returned")) {
    return false;
  }

  return true;
}

export async function extractPdfIdentity(
  filepath: string,
): Promise<{ pdfName: string; pdfId: string }> {
  try {
    const parser = new PDFParse({ url: filepath });
    await parser.load();
    const result = await parser.getText();
    const text: string = result.pages?.[0]?.text ?? "";

    const match = text.match(/^(.+?)\s+ID:\s*(\d+)/);
    if (match) {
      return { pdfName: match[1].trim(), pdfId: match[2] };
    }
    return { pdfName: "", pdfId: "" };
  } catch {
    return { pdfName: "", pdfId: "" };
  }
}

export async function verifyPdfMatch(
  filepath: string,
  expectedName: string,
  expectedId: string,
): Promise<string> {
  const { pdfName, pdfId } = await extractPdfIdentity(filepath);

  if (!pdfName && !pdfId) return "Could not read PDF";

  const nameMatch = pdfName !== "" && expectedName !== "" && pdfName === expectedName;
  const idMatch = pdfId === expectedId;

  if (nameMatch && idMatch) return "x";

  const mismatches: string[] = [];
  if (!nameMatch) mismatches.push(`name: '${pdfName}' vs '${expectedName}'`);
  if (!idMatch) mismatches.push(`id: '${pdfId}' vs '${expectedId}'`);
  return mismatches.join("; ");
}

export async function validateAndClean(
  filepath: string,
  employeeId: string,
): Promise<{ valid: boolean }> {
  let valid: boolean;
  try {
    valid = await validatePdf(filepath);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    log.warn(`[${employeeId}] Failed to read PDF for validation (${filepath}): ${reason} — not deleting`);
    throw err;
  }

  if (!valid) {
    log.step(`[${employeeId}] PDF contains no data — deleting`);
    try {
      await unlink(filepath);
    } catch (ignored) { void ignored; }
  }

  return { valid };
}
