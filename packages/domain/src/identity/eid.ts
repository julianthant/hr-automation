export const NUMERIC_EID = /^\d{5,}$/;

export function normalizeEid(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\D+/g, "");
}

export function isUcpathEmployeeId(value: string | number | null | undefined): boolean {
  return /^10\d{6}$/.test(normalizeEid(value));
}

export function normalizeUcpathEmployeeId(value: string | number | null | undefined): string {
  const eid = normalizeEid(value);
  return isUcpathEmployeeId(eid) ? eid : "";
}

export function displayEid(value: string | number | null | undefined): string {
  const eid = normalizeEid(value);
  return eid ? `EID ${eid}` : "";
}

export function parseEidList(value: unknown): string[] {
  if (typeof value !== "string") return [];
  const out: string[] = [];
  for (const part of value.split(/[\s,;]+/)) {

    if (/^10\d{6}$/.test(part) && !out.includes(part)) out.push(part);
  }
  return out;
}
