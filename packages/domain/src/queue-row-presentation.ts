import { resolveQueueRowKind } from "./queue-row-kind.js";
import { readQueueTitle } from "./queue-title.js";
import { formatTraceIdRunLabel } from "./queue-trace-id.js";
import { resolveNaming } from "./workflow-presentation/resolve.js";
import type { NamingConfig } from "./workflow-presentation/types.js";

export interface QueueRowPresentation {
  title: string;
  subtitle?: string;
}

interface PresentationEntry {
  id: string;
  data?: Record<string, string> | null;
  runOrdinal?: number;
}

export interface QueueRowPresentationOptions {

  preferTraceIdSubtitle?: boolean;

  naming?: NamingConfig;
}

function firstNonBlank(...values: Array<string | undefined>): string {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function resolveEid(data: Record<string, string>): string {

  const candidate = firstNonBlank(data.emplId, data.eid, data.employeeId, data.ucpathId);
  return /^\d+$/.test(candidate) ? candidate : "";
}

function parseEmployeeBlobName(raw: string | undefined): string {
  if (!raw?.trim()) return "";
  try {
    const parsed = JSON.parse(raw) as { name?: unknown };
    if (typeof parsed?.name === "string" && parsed.name.trim()) return parsed.name.trim();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return "";
}

export function resolvePersonNameFromData(data: Record<string, string>): string {
  const direct = firstNonBlank(data.name, data.employeeName, data.resolvedName, data.searchName);
  if (direct) return direct;
  const nested = parseEmployeeBlobName(data.employee);
  if (nested) return nested;
  const subjectKind = data.__subjectKind;
  if (subjectKind === "person" || subjectKind === "eid" || subjectKind === "email") {
    return firstNonBlank(data.__name, data.__subject);
  }
  return "";
}

function resolvePersonName(data: Record<string, string>): string {
  return resolvePersonNameFromData(data);
}

function displayTraceId(data: Record<string, string>, runOrdinal?: number): string | undefined {
  const raw = firstNonBlank(data.__traceId);
  if (!raw) return undefined;
  return formatTraceIdRunLabel(raw, runOrdinal) || undefined;
}

export function resolveQueueRowPresentation(
  entry: PresentationEntry,
  options: QueueRowPresentationOptions = {},
): QueueRowPresentation | undefined {
  const kind = resolveQueueRowKind(entry);
  if (!kind) return undefined;
  const data = entry.data ?? {};

  if (options.naming) {
    const vars: Record<string, string> = {
      ...data,
      traceId: data.__traceId ?? "",
      ...(entry.runOrdinal !== undefined ? { runOrdinal: String(entry.runOrdinal) } : {}),
    };
    const { title, subtitle } = resolveNaming(vars, options.naming, {
      preferTraceIdSubtitle: options.preferTraceIdSubtitle,
    });
    return { title: title || firstNonBlank(data.searchName, data.__subject, data.__name) || entry.id, subtitle };
  }

  const traceId = displayTraceId(data, entry.runOrdinal);

  if (kind === "person") {
    const name = resolvePersonName(data);

    const subtitle = options.preferTraceIdSubtitle
      ? traceId || resolveEid(data) || undefined
      : resolveEid(data) || traceId;
    return {
      title: name || firstNonBlank(data.searchName, data.__subject, data.__name) || entry.id,
      subtitle,
    };
  }

  if (kind === "file") {
    return {
      title: firstNonBlank(data.pdfOriginalName, data.__name, readQueueTitle(data) ?? "") || entry.id,
      subtitle: traceId,
    };
  }

  return {
    title: firstNonBlank(readQueueTitle(data) ?? "", data.__name, data.label) || entry.id,
    subtitle: traceId,
  };
}
