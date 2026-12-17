import { queueStatusDisplayLabel } from "@hr-automation/domain/tracker-terminal-display";
import { dateLocal, getRunIdOr, type TrackerEntry } from "../jsonl.js";
import { isResolvedPrepEntry } from "@hr-automation/domain/prep-rows";

export interface SearchResultRow {
  workflow: string;
  id: string;
  runId: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";

  lastTs: string;

  date: string;

  summary: string;

  displayStatus: string;
}

export interface SearchDeps {

  listWorkflows: () => string[];

  listDates: (wf: string) => string[];

  readEntriesForDate: (wf: string, date: string) => TrackerEntry[];
}

const SEARCH_FIELDS = [
  "emplId",
  "docId",
  "email",
  "firstName",
  "lastName",
  "name",
] as const;

export function buildSearchSummary(entry: TrackerEntry): string {
  const d = entry.data ?? {};
  const name = (d.__name || d.name || "").trim()
    || `${(d.firstName || "").trim()} ${(d.lastName || "").trim()}`.trim();
  if (name) return name;
  if (d.docId) return d.docId;
  if (d.email) return d.email;
  if (d.emplId) return d.emplId;
  return entry.id;
}

function matches(entry: TrackerEntry, query: string): boolean {
  if (entry.id.toLowerCase().includes(query)) return true;
  if (entry.runId && entry.runId.toLowerCase().includes(query)) return true;
  const d = entry.data ?? {};
  for (const field of SEARCH_FIELDS) {
    const v = d[field];
    if (v && v.toLowerCase().includes(query)) return true;
  }

  if (d.__name && d.__name.toLowerCase().includes(query)) return true;
  return false;
}

function searchRow(wf: string, date: string, e: TrackerEntry): SearchResultRow {
  return {
  workflow: wf,
  id: e.id,
  runId: getRunIdOr(e),
  status: e.status,
  lastTs: e.timestamp,
  date,
  summary: buildSearchSummary(e),
  displayStatus: queueStatusDisplayLabel({
    workflow: wf,
    status: e.status,
    data: e.data,
  }),
  };
}

export function buildSearchHandler(deps: SearchDeps) {
  return (
    q: string,
    opts: { workflow?: string; limit?: number; days?: number } = {},
  ): SearchResultRow[] => {
    const query = q.trim().toLowerCase();
    if (!query) return [];
    const limit = opts.limit && opts.limit > 0 ? Math.floor(opts.limit) : 50;
    const days = opts.days && opts.days > 0 ? Math.floor(opts.days) : 30;

    const targetWorkflows = opts.workflow
      ? [opts.workflow]
      : deps.listWorkflows();

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - (days - 1));
    const cutoffStr = dateLocal(cutoff);

    const byId = new Map<
      string,
      { row: SearchResultRow; ts: string; entry: TrackerEntry }
    >();

    for (const wf of targetWorkflows) {
      const dates = deps.listDates(wf);
      for (const date of dates) {
        if (date < cutoffStr) continue;
        const entries = deps.readEntriesForDate(wf, date);
        for (const e of entries) {
          if (!matches(e, query)) continue;
          const key = `${wf}::${e.id}`;
          const prev = byId.get(key);

          if (!prev || e.timestamp >= prev.ts) {
            byId.set(key, {
              ts: e.timestamp,
              entry: e,
              row: searchRow(wf, date, e),
            });
          }
        }
      }
    }

    return [...byId.values()]
      .filter((x) => !isResolvedPrepEntry(x.entry))
      .sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
      .slice(0, limit)
      .map((x) => x.row);
  };
}
