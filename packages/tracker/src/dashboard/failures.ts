import { getRunIdOr, type TrackerEntry } from "../jsonl.js";
import { isResolvedPrepEntry } from "@hr-automation/domain/prep-rows";
import { buildSearchSummary } from "./search.js";
import { resolveQueueRowPresentation } from "@hr-automation/domain/queue-row-presentation";

export interface FailureRow {
  workflow: string;
  id: string;
  runId: string;

  title: string;

  traceId?: string;
  error: string;
  ts: string;
  date: string;
}

function failureRowTitle(e: TrackerEntry): string {
  const presTitle = resolveQueueRowPresentation(e)?.title;
  const candidate = presTitle && presTitle !== e.id ? presTitle : buildSearchSummary(e);
  return candidate && candidate !== e.id ? candidate : "";
}

export interface FailuresDeps {
  listWorkflows: () => string[];
  readEntriesForDate: (workflow: string, date: string) => TrackerEntry[];
}

const FAILURES_LIMIT = 50;

export function buildFailuresHandler(deps: FailuresDeps) {
  return (opts: { date: string; limit?: number }): FailureRow[] => {
    const limit = opts.limit && opts.limit > 0 ? Math.floor(opts.limit) : FAILURES_LIMIT;
    const failures: FailureRow[] = [];
    for (const wf of deps.listWorkflows()) {
      const all = deps.readEntriesForDate(wf, opts.date);

      const latestPerRun = new Map<string, TrackerEntry>();
      for (const e of all) {
        const runId = getRunIdOr(e);
        const key = `${e.id}::${runId}`;
        const prev = latestPerRun.get(key);
        if (!prev || e.timestamp >= prev.timestamp) latestPerRun.set(key, e);
      }

      const latestRunPerId = new Map<string, TrackerEntry>();
      for (const e of latestPerRun.values()) {
        const prev = latestRunPerId.get(e.id);
        if (!prev || e.timestamp >= prev.timestamp) latestRunPerId.set(e.id, e);
      }
      for (const e of latestRunPerId.values()) {
        if (e.status !== "failed") continue;

        if (isResolvedPrepEntry(e)) continue;
        if (isOperatorResolvedFailure(e)) continue;
        failures.push({
          workflow: wf,
          id: e.id,
          runId: getRunIdOr(e),
          title: failureRowTitle(e),
          traceId: (e.data?.__traceId ?? "").trim() || undefined,
          error: e.error || "Unknown error",
          ts: e.timestamp,
          date: opts.date,
        });
      }
    }
    failures.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));
    return failures.slice(0, limit);
  };
}

function isOperatorResolvedFailure(e: TrackerEntry): boolean {
  return e.step === "cancelled" || e.step === "discarded";
}

export function computeFailureCounts(entries: TrackerEntry[]): number {

  const latestPerRun = new Map<string, TrackerEntry>();
  for (const e of entries) {
    const runId = getRunIdOr(e);
    const key = `${e.id}::${runId}`;
    const prev = latestPerRun.get(key);
    if (!prev || e.timestamp >= prev.timestamp) latestPerRun.set(key, e);
  }

  const latestRunPerId = new Map<string, TrackerEntry>();
  for (const e of latestPerRun.values()) {
    const prev = latestRunPerId.get(e.id);
    if (!prev || e.timestamp >= prev.timestamp) latestRunPerId.set(e.id, e);
  }
  let count = 0;
  for (const e of latestRunPerId.values()) {
    if (e.status !== "failed") continue;

    if (isResolvedPrepEntry(e)) continue;
    if (isOperatorResolvedFailure(e)) continue;
    count++;
  }
  return count;
}
