export function formatTraceTimestamp(at: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  const HH = pad(at.getHours());
  const MM = pad(at.getMinutes());
  const SS = pad(at.getSeconds());
  return `${HH}${MM}${SS}`;
}

export function runIdFragment(runId: string): string {
  const cleaned = runId.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
  return cleaned.slice(0, 4) || "0000";
}

export function tracePrefix(traceId: string): string {
  const i = traceId.lastIndexOf("-");
  return i > 0 ? traceId.slice(0, i) : traceId;
}

export function buildTraceId(opts: { code: string; runId: string; at: Date; rootPrefix?: string }): string {
  if (opts.rootPrefix) {
    return `${opts.rootPrefix}-${runIdFragment(opts.runId)}`;
  }
  const code = opts.code.trim().toLowerCase() || "wf";
  return `${code}-${formatTraceTimestamp(opts.at)}-${runIdFragment(opts.runId)}`;
}

export function formatTraceIdRunLabel(traceId: string, runOrdinal: number | undefined): string {
  const trimmed = traceId.trim();
  if (!trimmed) return "";
  if (typeof runOrdinal !== "number" || !Number.isInteger(runOrdinal) || runOrdinal <= 0) {
    return trimmed;
  }
  const parts = trimmed.split("-");
  if (parts.length >= 4 && /^\d+$/.test(parts[parts.length - 1] ?? "")) {
    return trimmed;
  }
  return `${trimmed}-${runOrdinal}`;
}
