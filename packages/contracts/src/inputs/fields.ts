import { NUMERIC_EID } from "@hr-automation/domain/identity/eid";
import { z } from "zod/v4";

export const EmployeeIdSchema = z.string().regex(NUMERIC_EID, "Employee ID must be numeric (5+ digits)");

export function toIsoDate(value: string): string {
  const [month, day, year] = value.split("/");
  return `${year}-${month}-${day}`;
}

const isoDate = z.iso.date();

export function isCalendarDate(value: string): boolean {
  return isoDate.safeParse(toIsoDate(value)).success;
}
