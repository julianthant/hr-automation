import type { PriorRunSummary } from "@/components/shared/types";
import { useRead } from "../hooks/read-resource.js";

export async function countPages(file: File, signal: AbortSignal) {
  const buf = await file.arrayBuffer();
  signal.throwIfAborted();
  const { PDFDocument } = await import("pdf-lib");
  signal.throwIfAborted();
  const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
  return doc.getPageCount();
}

async function checkFile(file: File, signal: AbortSignal) {
  const buf = await file.arrayBuffer();
  signal.throwIfAborted();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  signal.throwIfAborted();
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  const response = await fetch(`/api/oath-upload/check-duplicate?hash=${hash}`, { signal });
  const result = await response.json() as
    | { ok: true; priorRuns: PriorRunSummary[] }
    | { ok: false; error: string };
  if (!result.ok) throw new Error(result.error || `Duplicate check failed for ${file.name}`);
  if (!response.ok || !Array.isArray(result.priorRuns)) throw new Error("Invalid duplicate check response.");
  return { fileName: file.name, priorRuns: result.priorRuns };
}

export async function checkDuplicates(files: File[], signal: AbortSignal) {
  const results = await Promise.all(files.map(file => checkFile(file, signal)));
  return results.filter(group => group.priorRuns.length > 0);
}

export function useFileValidation(files: File[], open: boolean, check: boolean) {
  const pages = useRead(open && files.length === 1 ? files[0] ?? null : null, countPages);
  const selection = open && check && files.length ? files : null;
  const duplicates = useRead(selection, checkDuplicates);
  return {
    pageCount: pages.data ?? null,
    duplicateGroups: duplicates.data ?? [],
    checking: !!selection && !duplicates.data,
    duplicateError: duplicates.error ? `Duplicate check failed: ${duplicates.error.message}` : null,
    retry: duplicates.refresh,
  };
}
