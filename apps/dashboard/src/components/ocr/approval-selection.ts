import type { AnyOcrPreviewRecord } from "@/lib/ocr-downstream-registry";

type AnyPreviewRecord = AnyOcrPreviewRecord;

export function isApprovalSelectionBlocked(record: AnyPreviewRecord): boolean {
  return record.documentType === "unknown";
}

export function readRecordEid(record: AnyPreviewRecord | undefined): string {
  if (!record) return "";
  return String(
    (record as { employeeId?: string }).employeeId
      ?? (record as { employee?: { employeeId?: string } }).employee?.employeeId
      ?? "",
  ).trim();
}

export const MANUAL_EID_WARNING =
  "Employee ID entered by the operator — not confirmed by a UCPath lookup.";

export function promoteManualEidMatch<T extends AnyPreviewRecord>(
  base: AnyPreviewRecord | undefined,
  next: T,
): T {
  const nextEid = readRecordEid(next);
  if (!/^\d{5,}$/.test(nextEid)) return next;
  if (nextEid === readRecordEid(base)) return next;

  const warnings = next.warnings ?? [];
  return {
    ...next,
    matchState: "resolved",
    matchSource: "manual",
    matchConfidence: undefined,
    verification: undefined,
    warnings: warnings.includes(MANUAL_EID_WARNING)
      ? warnings
      : [...warnings, MANUAL_EID_WARNING],
  };
}

export function isApprovable(record: AnyPreviewRecord): boolean {
  const matchOk = record.matchState === "matched" || record.matchState === "resolved";
  if (isApprovalSelectionBlocked(record)) return false;
  const eidOk = !record.selected || /^\d{5,}$/.test(readRecordEid(record));
  return matchOk && eidOk;
}

export function scrubHardBlockedSelection<T extends AnyPreviewRecord>(record: T): T {
  if (!record.selected || !isApprovalSelectionBlocked(record)) return record;
  return { ...record, selected: false };
}
