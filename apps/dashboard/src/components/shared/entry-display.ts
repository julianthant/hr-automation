import { formatStepName, type TrackerEntry } from "./types";
import type { MergedEntryGroup } from "@hr-automation/domain/queue-row-count";
import { readQueueTitle } from "@hr-automation/domain/queue-title";
import { resolveQueueRowPresentation } from "@hr-automation/domain/queue-row-presentation";
import { hasDelegationRole, resolveRowArchetype } from "@hr-automation/domain/row-archetype";
export {
  groupMergedTrackerEntries as groupMergedEntries,
  type MergedEntryGroup,
} from "@hr-automation/domain/queue-row-count";

function firstNonBlank(...values: Array<string | undefined>): string {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

export function resolveQueueRowLiveMessage(entry: TrackerEntry): string | null {
  const fromLog = entry.lastLogMessage?.trim();
  if (fromLog) return fromLog;
  if (entry.status === "failed" && entry.error?.trim()) return entry.error.trim();
  const step = entry.step?.trim();
  if (step === "awaiting-approval") return "Awaiting operator review…";
  if (step) return `${formatStepName(step)}…`;
  if (entry.status === "running") return "Running…";
  if (entry.status === "pending") return "Queued…";
  return null;
}

function ocrQueueDisplayBase(entry: TrackerEntry): string | null {
  if (entry.workflow !== "ocr") return null;
  const ft = (entry.data?.formType ?? "").trim();
  if (ft === "oath") return "OATH";
  if (ft === "emergency-contact") return "EMPL";
  return null;
}

function resolveEmployeeLabel(data: Record<string, string>): string {
  const directName = firstNonBlank(data.name, data.employeeName, data.searchName);
  if (directName) return directName;

  const subjectKind = data.__subjectKind;
  if (subjectKind === "person" || subjectKind === "eid" || subjectKind === "email") {
    return firstNonBlank(data.__name);
  }

  return "";
}

export function resolveEntryName(
  entry: TrackerEntry,
  displayNames?: Map<string, string>,
): string {
  const presentation = resolveQueueRowPresentation(entry);
  if (presentation) return presentation.title;
  const fromMap = displayNames?.get(entry.id);
  if (fromMap) return fromMap;
  const d = entry.data ?? {};
  if ((d.mode === "prepare" || resolveRowArchetype(entry) === "operation") && d.pdfOriginalName) {
    return d.pdfOriginalName;
  }
  if (entry.parentRunId) {
    const personName = resolveEmployeeLabel(d);
    if (personName) return personName;
  }
  const queueTitle = readQueueTitle(d);
  if (queueTitle) return queueTitle;
  return resolveEmployeeLabel(d) || d.__name || d.__subject || "";
}

export function deduplicateByResolvedId(entries: TrackerEntry[]): TrackerEntry[] {
  const coveredIds = new Set<string>();
  for (const e of entries) {
    if (e.status !== "done" && e.status !== "running") continue;
    const d = e.data ?? {};
    coveredIds.add(e.id);
    if (d.emplId) coveredIds.add(d.emplId);
    if (d.name) coveredIds.add(d.name);
    if (d.searchName) coveredIds.add(d.searchName);
  }
  return entries.filter((e) => {
    const isCancelled = e.status === "failed" && e.step === "cancelled";
    if (!isCancelled) return true;
    if (coveredIds.has(e.id)) return false;
    const carriedEmplId = e.data?.emplId;
    if (carriedEmplId && coveredIds.has(carriedEmplId)) return false;
    return true;
  });
}

export function resolveEntryId(entry: TrackerEntry): string {
  const presentation = resolveQueueRowPresentation(entry);
  if (presentation) return presentation.subtitle ?? "";
  const d = entry.data ?? {};
  if (hasDelegationRole(entry, "dispatch")) {
    if (d.__queueSubtitle) return d.__queueSubtitle;
    return d.__queueRootTitle || d.parentSubject || d.__id || entry.id;
  }
  if (d.mode === "prepare" && d.pdfOriginalName) {
    return readQueueTitle(d) || d.parentSubject || d.__name || d.__id || entry.id;
  }
  return d.__id || d.__name || entry.id;
}

export function getRunNumber(entry: TrackerEntry): number {
  if (typeof entry.runOrdinal === "number" && entry.runOrdinal > 0) {
    return entry.runOrdinal;
  }
  const parsed = Number.parseInt(entry.runId?.split("#")[1] ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export function formatEntryTime(ts: string): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return ts.slice(11, 16);
  }
}

export function buildDisplayNameMap(
  entries: TrackerEntry[],
  workflowLabel: string,
): Map<string, string> {
  const displayFor = (
    e: TrackerEntry,
  ): { base: string; suppressWhenSingularFallback: boolean } => {
    const d = e.data ?? {};
    if ((d.mode === "prepare" || resolveRowArchetype(e) === "operation") && d.pdfOriginalName) {
      return { base: d.pdfOriginalName, suppressWhenSingularFallback: false };
    }
    const personName = resolveEmployeeLabel(d);
    if (e.parentRunId && personName) {
      return { base: personName, suppressWhenSingularFallback: false };
    }
    const queueTitle = readQueueTitle(d);
    if (queueTitle) {
      return { base: queueTitle, suppressWhenSingularFallback: false };
    }
    if (personName) return { base: personName, suppressWhenSingularFallback: false };
    const parentSubject = firstNonBlank(d.parentSubject);
    if (parentSubject) return { base: parentSubject, suppressWhenSingularFallback: false };
    const ocrBase = ocrQueueDisplayBase(e);
    if (ocrBase) return { base: ocrBase, suppressWhenSingularFallback: false };
    if (resolveRowArchetype(e) === "operation") {
      const workflowName = firstNonBlank(d.__name);
      return { base: workflowName || workflowLabel, suppressWhenSingularFallback: false };
    }
    const workflowName = firstNonBlank(d.__name);
    return {
      base: workflowName || workflowLabel,
      suppressWhenSingularFallback: !workflowName,
    };
  };
  const sortKey = (e: TrackerEntry): string => e.firstLogTs || e.timestamp || "";
  const sorted = [...entries].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

  const result = new Map<string, string>();
  for (const e of sorted) {
    if (e.parentRunId) continue;
    const { base, suppressWhenSingularFallback } = displayFor(e);
    if (suppressWhenSingularFallback) continue;
    result.set(e.id, base);
  }

  const labelByRunId = new Map<string, string>();
  const parentByRunId = new Map<string, string>();
  for (const e of sorted) {
    if (!e.runId) continue;
    if (e.parentRunId) {
      parentByRunId.set(e.runId, e.parentRunId);
    } else {
      labelByRunId.set(e.runId, result.get(e.id) ?? resolveEntryName(e, result));
    }
  }
  const MAX_CHAIN_DEPTH = 16;
  const resolveRootLabel = (startRunId: string): string | undefined => {
    const visited: string[] = [];
    let cursor: string | undefined = startRunId;
    let label: string | undefined;
    while (cursor && visited.length < MAX_CHAIN_DEPTH) {
      const cached = labelByRunId.get(cursor);
      if (cached) { label = cached; break; }
      visited.push(cursor);
      cursor = parentByRunId.get(cursor);
    }
    if (label) {
      for (const runId of visited) labelByRunId.set(runId, label);
    }
    return label;
  };
  for (const e of sorted) {
    if (!e.parentRunId) continue;
    const d = e.data;
    if (d?.mode === "prepare" && d.pdfOriginalName) {
      result.set(e.id, d.pdfOriginalName);
      continue;
    }
    const ownPersonName = d ? resolveEmployeeLabel(d) : "";
    if (ownPersonName) {
      result.set(e.id, ownPersonName);
      continue;
    }
    const parentLabel = resolveRootLabel(e.parentRunId);
    if (!parentLabel) continue;
    if (hasDelegationRole(e, "dispatch")) {
      const ownName = firstNonBlank(d?.__name);
      if (ownName) {
        result.set(e.id, ownName);
        continue;
      }
    }
    result.set(e.id, parentLabel);
  }
  return result;
}

export function buildDisplayNameEntries({
  visibleEntries,
  sourceEntries,
}: {
  visibleEntries: readonly TrackerEntry[];
  sourceEntries: readonly TrackerEntry[];
}): TrackerEntry[] {
  const delegatedParentRunIds = new Set<string>();
  for (const entry of sourceEntries) {
    if (entry.parentRunId) delegatedParentRunIds.add(entry.parentRunId);
  }

  const byKey = new Map<string, TrackerEntry>();
  const add = (entry: TrackerEntry) => {
    byKey.set(`${entry.workflow}\0${entry.id}\0${entry.runId ?? ""}`, entry);
  };

  for (const entry of visibleEntries) add(entry);
  for (const entry of sourceEntries) {
    if (entry.parentRunId) {
      add(entry);
      continue;
    }
    if (entry.runId && delegatedParentRunIds.has(entry.runId)) {
      add(entry);
    }
  }

  return [...byKey.values()];
}

export function collectEntriesForMergedScope(
  mergeGroups: MergedEntryGroup[],
  primariesInScope: TrackerEntry[],
): TrackerEntry[] {
  const scope = new Set(primariesInScope.map((e) => e.id));
  const out: TrackerEntry[] = [];
  const seen = new Set<string>();
  for (const g of mergeGroups) {
    if (!scope.has(g.primary.id)) continue;
    for (const entry of [g.primary, ...g.siblings]) {
      const key = `${entry.workflow}#${entry.id}#${entry.runId ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
  }
  return out;
}

export function mergedGroupPeersForLogPanel(
  selectedEntryId: string,
  mergeGroups: MergedEntryGroup[],
): TrackerEntry[] {
  for (const g of mergeGroups) {
    const members = [g.primary, ...g.siblings];
    if (!members.some((m) => m.id === selectedEntryId)) continue;
    return members.filter((m) => m.id !== selectedEntryId);
  }
  return [];
}
