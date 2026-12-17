export const PARENT_RUN_ID_VALIDATION_HINT =
  "parentRunId must be 8–128 characters (letters, digits, . _ - only)";

export function parseOptionalParentRunId(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") return undefined;
  const s = raw.trim();
  if (s.length < 8 || s.length > 128) return undefined;
  if (!/^[A-Za-z0-9._-]+$/.test(s)) return undefined;
  return s;
}
