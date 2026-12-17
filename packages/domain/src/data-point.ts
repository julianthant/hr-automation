import type { LogOccasion, StructuredLogEvent } from "./log-events.js";

export const DATA_POINT_EVENT = "data:point" as const;

export type DataDirection = "read" | "write";

export interface DataPoint {
  direction: DataDirection;
  field: string;
  label?: string;
  value: unknown;
  system?: string;
  note?: string;
}

export interface DataPointView {
  direction: DataDirection;
  field: string;
  label: string;
  value: string;
  step: string;
  system?: string;
  note?: string;
  ts: string;
}

export interface DataStepGroup {
  step: string;
  reads: DataPointView[];
  writes: DataPointView[];
}

export interface DataPointLogLike {
  event?: string;
  message?: string;
  step?: string;
  system?: string;
  ts?: string;
  dataDirection?: string;
  dataField?: string;
  dataLabel?: string;
  dataValue?: string;
  dataNote?: string;
}

const FALLBACK_STEP = "—";

function humanizeField(field: string): string {
  const spaced = field
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
  if (!spaced) return field;
  return spaced
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function coerceDataValue(value: unknown): string {
  if (value === null || value === undefined) return "<none>";
  if (typeof value === "string") return value === "" ? "<empty>" : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.length ? value.map((v) => coerceDataValue(v)).join(", ") : "<none>";
  }
  try {
    return JSON.stringify(value) ?? "[unserializable value]";
  } catch {
    return "[unserializable value]";
  }
}

export function buildDataPointLog(
  point: DataPoint,
  step: string | null,
): Omit<StructuredLogEvent, "level"> {
  const label = point.label?.trim() || humanizeField(point.field);
  const value = coerceDataValue(point.value);
  const verb = point.direction === "read" ? "Read" : "Wrote";
  const systemSuffix = point.system ? ` (${point.system})` : "";
  const noteSuffix = point.note ? ` — ${point.note}` : "";
  const occasion: LogOccasion = "recorded";
  return {
    message: `${verb} · ${label} = ${value}${systemSuffix}${noteSuffix}`,
    event: DATA_POINT_EVENT,
    occasion,
    dataDirection: point.direction,
    dataField: point.field,
    dataLabel: label,
    dataValue: value,
    ...(point.note ? { dataNote: point.note } : {}),
    ...(point.system ? { system: point.system } : {}),
    ...(step ? { step } : {}),
  };
}

export function isDataPointLog(line: DataPointLogLike): boolean {
  return (
    line.event === DATA_POINT_EVENT &&
    (line.dataDirection === "read" || line.dataDirection === "write") &&
    typeof line.dataField === "string" &&
    line.dataField.length > 0
  );
}

export function readDataPointFromLog(line: DataPointLogLike): DataPointView | null {
  if (!isDataPointLog(line)) return null;
  const direction = line.dataDirection as DataDirection;
  const field = line.dataField as string;
  return {
    direction,
    field,
    label: line.dataLabel?.trim() || humanizeField(field),
    value: line.dataValue ?? "<none>",
    step: line.step?.trim() || FALLBACK_STEP,
    ...(line.system ? { system: line.system } : {}),
    ...(line.dataNote ? { note: line.dataNote } : {}),
    ts: line.ts ?? "",
  };
}

export function groupDataPointsByStep(lines: DataPointLogLike[]): DataStepGroup[] {
  const order: string[] = [];
  const byStep = new Map<string, DataStepGroup>();
  for (const line of lines) {
    const point = readDataPointFromLog(line);
    if (!point) continue;
    let group = byStep.get(point.step);
    if (!group) {
      group = { step: point.step, reads: [], writes: [] };
      byStep.set(point.step, group);
      order.push(point.step);
    }
    if (point.direction === "read") group.reads.push(point);
    else group.writes.push(point);
  }
  return order.map((step) => byStep.get(step) as DataStepGroup);
}
