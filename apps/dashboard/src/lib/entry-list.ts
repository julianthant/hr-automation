import type { TrackerEntry } from "../components/shared/types.js";
import { stableKey } from "./utils.js";
import { dedupeLatestByIdWithCarriedEmplId } from "@hr-automation/domain/queue-row-count";

export function buildEntriesHash(raw: TrackerEntry[]): string {
  let hash = "";
  for (const r of raw) {
    hash += stableKey([
      r.id,
      r.status,
      r.step,
      r.timestamp,
      r.firstLogTs,
      r.lastLogTs,
      r.runId,
      r.error,
    ]);
    hash += ";";
  }
  return hash;
}

export function entryRenderHash(entry: TrackerEntry): string {
  const d = entry.data ?? {};
  return stableKey([
    entry.id,
    entry.workflow,
    entry.status,
    entry.step,
    entry.timestamp,
    entry.startTimestamp,
    entry.runId,
    entry.runOrdinal,
    entry.parentRunId,
    entry.error,
    entry.lastLogMessage,
    entry.firstLogTs,
    entry.lastLogTs,
    d.__queueRootTitle,
    d.__queueTitle,
    d.__queueTitleKind,
    d.__subject,
    d.__subjectKind,
    d.__name,
    d.__id,
    d.name,
    d.employeeName,
    d.searchName,
    d.emplId,
    d.parentSubject,
    d.formType,
    d.activeStatus,
    d.isActive,
    d.mode,
  ]);
}

function entrySortKey(entry: TrackerEntry): number {
  const start = entry.firstLogTs ? Date.parse(entry.firstLogTs) : Number.NaN;
  if (Number.isFinite(start)) return -start;
  const fallback = Date.parse(entry.timestamp);
  return Number.isFinite(fallback) ? -fallback : 0;
}

type CachedRow = { entry: TrackerEntry; order: number };

export function createEntryList() {
  let hash: string | undefined;
  let cache = new Map<string, CachedRow>();
  let entries: TrackerEntry[] = [];

  function update(raw: TrackerEntry[]) {
    const nextHash = buildEntriesHash(raw);
    if (nextHash === hash) return entries;
    const next = new Map<string, CachedRow>();
    const sorted = dedupeLatestByIdWithCarriedEmplId(raw).map(row => {
      const fingerprint = entryRenderHash(row);
      const cached = cache.get(row.id);
      const item = cached && cached.entry._hash === fingerprint
        ? cached
        : { entry: { ...row, _hash: fingerprint }, order: entrySortKey(row) };
      next.set(row.id, item);
      return item;
    });
    sorted.sort((a, b) => a.order - b.order);
    if (sorted.length !== entries.length || sorted.some((item, i) => item.entry !== entries[i])) {
      entries = sorted.map(item => item.entry);
    }
    hash = nextHash;
    cache = next;
    return entries;
  }

  return { update };
}
