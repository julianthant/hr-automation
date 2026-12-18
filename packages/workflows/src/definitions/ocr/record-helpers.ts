import { normalizeUcpathEmployeeId } from "@hr-automation/domain/identity/eid";
import type { AnyOcrFormSpec } from "@hr-automation/contracts/ocr/form";

export function extractOcrRecordEid(record: unknown): string {
  const r = record as Record<string, unknown>;
  if (typeof r.employeeId === "string") return normalizeUcpathEmployeeId(r.employeeId);
  const employee = r.employee as Record<string, unknown> | undefined;
  if (employee && typeof employee.employeeId === "string") return normalizeUcpathEmployeeId(employee.employeeId);
  return "";
}

export function extractOcrRecordName(record: unknown, spec: AnyOcrFormSpec): string {
  return spec.carryForwardKey(record);
}
