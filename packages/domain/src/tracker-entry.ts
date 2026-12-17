export type TypedValue =
  | { type: "string"; value: string }
  | { type: "number"; value: string }
  | { type: "boolean"; value: string }
  | { type: "date"; value: string }
  | { type: "null"; value: "" };

export function toTypedValue(v: unknown): TypedValue {
  if (v === null || v === undefined) return { type: "null", value: "" };
  if (v instanceof Date) return { type: "date", value: v.toISOString() };
  if (typeof v === "number") return { type: "number", value: String(v) };
  if (typeof v === "boolean") return { type: "boolean", value: String(v) };
  if (typeof v === "string") return { type: "string", value: v };

  try {
    return { type: "string", value: JSON.stringify(v) };
  } catch {
    return { type: "string", value: "[unserializable value]" };
  }
}

export interface TrackerEntry {
  workflow: string;
  timestamp: string;
  id: string;
  runId?: string;
  parentRunId?: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  step?: string;
  data?: Record<string, string>;

  runOrdinal?: number;

  typedData?: Record<string, TypedValue>;

  input?: Record<string, unknown>;
  error?: string;
}
