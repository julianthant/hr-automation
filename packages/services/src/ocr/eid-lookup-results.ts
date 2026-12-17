import { computeOcrVerification } from "@hr-automation/domain/ocr-verification";
export { computeOcrVerification } from "@hr-automation/domain/ocr-verification";
import type { ChildOutcome } from "@hr-automation/runtime/watch-child-runs";
import { applyPersonLookupNameToOcrRecord } from "@hr-automation/domain/identity/ocr-person-name";

export type OcrLookupKind = "name" | "verify" | "verify-only";

export function patchOcrRecordUnresolved(
  records: unknown[],
  idx: number,
  warning: string,
): void {
  const rec = records[idx] as Record<string, unknown> | undefined;
  if (!rec) return;
  if (rec.matchState === "lookup-pending" || rec.matchState === "lookup-running") {
    rec.matchState = "unresolved";
    const warnings = Array.isArray(rec.warnings) ? rec.warnings as string[] : [];
    warnings.push(warning);
    rec.warnings = warnings;
  }
}

export function patchOcrRecordFromEidLookupOutcome(
  records: unknown[],
  idx: number,
  outcome: ChildOutcome,
  kind: OcrLookupKind,
): void {
  const rec = records[idx] as Record<string, unknown> | undefined;
  if (!rec) return;
  const eid = (outcome.data?.emplId ?? "").trim();
  const looksLikeEid = /^\d{5,}$/.test(eid);
  const existingEid = getRecordEmployeeId(rec);
  const alreadyResolved = rec.matchState === "resolved" && existingEid;

  if (outcome.status === "done" && looksLikeEid) {
    if (kind === "name" || !existingEid) setEmployeeId(rec, eid);
    rec.matchState = "resolved";
    rec.matchSource = "eid-lookup";
    if (kind === "name") rec.selected = true;
  } else if (kind === "name") {
    if (alreadyResolved) return;
    rec.matchState = "unresolved";
    const warnings = Array.isArray(rec.warnings) ? rec.warnings as string[] : [];
    warnings.push(`eid-lookup ${outcome.status === "done" ? `returned "${eid || "no result"}"` : "failed"}`);
    rec.warnings = warnings;
  }

  const verification = computeOcrVerification(outcome.data ?? {});
  rec.verification = verification;

  if (outcome.status === "done") {
    applyPersonLookupNameToOcrRecord(rec, outcome.data);
  }

  if (kind === "name") {
    return;
  }

  if (verification.state === "lookup-failed") {
    rec.selected = false;
  } else if (
    verification.state === "verified" ||
    verification.state === "non-hdh" ||
    verification.state === "inactive"
  ) {
    rec.selected = true;
  }
}

export function patchOcrRecordFromActiveCheckOutcome(
  records: unknown[],
  idx: number,
  outcome: ChildOutcome,
): void {
  const rec = records[idx] as Record<string, unknown> | undefined;
  if (!rec) return;
  const eid = (outcome.data?.emplId ?? "").trim();
  if (/^\d{5,}$/.test(eid)) {
    setEmployeeId(rec, eid);
  }
  const verification = computeOcrVerification(outcome.data ?? {});
  rec.verification = verification;
  if (verification.state === "lookup-failed") {
    rec.selected = false;
  } else if (
    verification.state === "verified" ||
    verification.state === "non-hdh" ||
    verification.state === "inactive"
  ) {
    rec.selected = true;
  }
}

function getRecordEmployeeId(record: Record<string, unknown>): string {
  if (typeof record.employeeId === "string") return record.employeeId.trim();
  const employee = record.employee as Record<string, unknown> | undefined;
  if (employee && typeof employee.employeeId === "string") return employee.employeeId.trim();
  return "";
}

function setEmployeeId(rec: Record<string, unknown>, eid: string) {
  if ("employee" in rec) {
    (rec.employee as Record<string, unknown>).employeeId = eid;
  } else {
    rec.employeeId = eid;
  }
}
