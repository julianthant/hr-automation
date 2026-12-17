import type { TrackerEntry } from "./tracker-entry.js";
import { resolveRowArchetype } from "./row-archetype.js";

export function isPrepEntry(e: TrackerEntry): boolean {
  return resolveRowArchetype(e) === "operation" && e.data?.mode === "prepare";
}

interface AwaitingApprovalEntry {
  workflow: string;
  status: string;
  step?: string;
  parentRunId?: string;
}

export function isOcrAwaitingApprovalEntry(e: AwaitingApprovalEntry): boolean {
  return e.workflow === "ocr" && e.status === "running" && e.step === "awaiting-approval";
}

export function isDelegatedOcrAwaitingApprovalEntry(e: AwaitingApprovalEntry): boolean {
  return isOcrAwaitingApprovalEntry(e) && Boolean(e.parentRunId);
}

export function isResolvedPrepEntry(e: TrackerEntry): boolean {
  if (e.workflow === "ocr") {

    if (e.status === "done") return true;
    return e.status === "failed" && e.step === "discarded";
  }
  if (!isPrepEntry(e)) return false;
  if (e.status === "done" && e.step === "approved") return true;
  if (e.status === "failed" && e.step === "discarded") return true;
  return false;
}

export function isReadyForReview(latest: TrackerEntry): boolean {
  if (latest.workflow === "ocr") {
    return isOcrAwaitingApprovalEntry(latest);
  }
  if (latest.status !== "done") return false;
  if (latest.step === "approved" || latest.step === "discarded") return false;
  return true;
}

export function previewSummary(e: TrackerEntry): string {
  return e.data?.pdfOriginalName || e.id;
}

export function countRecords(e: TrackerEntry): number | undefined {
  const raw = e.data?.records;
  if (!raw) return undefined;
  try {
    const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.length : undefined;
  } catch {
    return undefined;
  }
}
