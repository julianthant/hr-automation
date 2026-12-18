import { type Dispatch, type SetStateAction } from "react";
import { useRead } from "./read-resource.js";
import { useScopedState } from "./useScopedState.js";
import type { TrackerEntry, RunInfo } from "@/components/shared/types";

interface UseRunsForMergedEntryInput {
  entry: TrackerEntry | null;
  siblings?: TrackerEntry[];
  workflow: string;
  date: string;
}

interface UseRunsForMergedEntryResult {
  runs: RunInfo[];
  setRuns: (runs: RunInfo[]) => void;
  activeRunId: string | null;
  setActiveRunId: Dispatch<SetStateAction<string | null>>;
  /**
   * True when the MOST RECENT `/api/runs` fetch failed for at least one
   * member. `runs` is never silently truncated by a failure — a failed
   * member's PRIOR entries are preserved rather than dropped — but this flag
   * lets a consumer (e.g. `RunSelector`) show that the run history may be
   * stale instead of reading identically to "confirmed, no other runs."
   */
  runsError: boolean;
}

interface RunQuery {
  scope: string;
  workflow: string;
  date: string;
  members: [string, string | undefined][];
}

function firstSeen(entry: TrackerEntry) {
  return entry.startTimestamp || entry.firstLogTs || entry.timestamp || "";
}

export function runQuery({ workflow, entry, siblings, date }: UseRunsForMergedEntryInput) {
  const scope = JSON.stringify([workflow, entry?.workflow, entry?.id, date]);
  if (!entry) return { scope, key: null };
  const ordered = [entry, ...(siblings ?? [])].sort((a, b) => firstSeen(a).localeCompare(firstSeen(b)));
  const query: RunQuery = {
    scope, workflow: entry.workflow ?? workflow, date,
    members: ordered.map(member => [member.id, member.runId]),
  };
  return { scope, key: JSON.stringify(query) };
}

export async function readMergedRuns(key: string, signal: AbortSignal) {
  const { workflow, date, members } = JSON.parse(key) as RunQuery;
  const results = await Promise.allSettled(members.map(async ([id]) => {
    const response = await fetch(
      `/api/runs?workflow=${encodeURIComponent(workflow)}&id=${encodeURIComponent(id)}&date=${encodeURIComponent(date)}`,
      { signal },
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as RunInfo[];
    return data.map(run => ({ ...run, itemId: id }));
  }));
  return results.map((result, index) => ({
    id: members[index][0], runs: result.status === "fulfilled" ? result.value : undefined,
  }));
}

type Batch = Awaited<ReturnType<typeof readMergedRuns>>;

function sameRuns(a: RunInfo[], b: RunInfo[]) {
  return a.length === b.length && a.every((run, i) =>
    run.runId === b[i].runId && run.status === b[i].status && run.step === b[i].step &&
    run.lastLogTs === b[i].lastLogTs && run.itemId === b[i].itemId && run.runOrdinal === b[i].runOrdinal);
}

export function combineRuns(batch: Batch, prior: RunInfo[], active: string | null, primary?: string) {
  const fallback = Map.groupBy(prior, run => run.itemId);
  const pooled = batch.flatMap(member => member.runs ?? fallback.get(member.id) ?? []);
  const runs = sameRuns(prior, pooled) ? prior : pooled;
  const latest = runs.at(-1)?.runId;
  const preferred = primary && runs.some(run => run.runId === primary) ? primary : latest ?? primary ?? null;
  const advance = latest && active && prior.length && !prior.some(run => run.runId === latest);
  const activeRunId = advance ? latest : runs.some(run => run.runId === active) ? active : preferred;
  return { runs, activeRunId, runsError: batch.some(member => !member.runs) };
}

export function useRunsForMergedEntry(input: UseRunsForMergedEntryInput): UseRunsForMergedEntryResult {
  const { scope, key } = runQuery(input);
  const { data: batch } = useRead(key, readMergedRuns);
  const primary = input.entry?.runId;
  const [history, setHistory] = useScopedState(scope, {
    batch: undefined as Batch | undefined, runs: [] as RunInfo[], runsError: false,
  });
  const [active, setActiveRunId] = useScopedState<string | null>(scope, primary || null);

  if (batch && batch !== history.batch) {
    const { runs, runsError, activeRunId } = combineRuns(batch, history.runs, active, primary);
    setHistory({ batch, runs, runsError });
    setActiveRunId(activeRunId);
  } else if (!active && primary && !batch) {
    setActiveRunId(primary);
  }

  return {
    runs: history.runs,
    setRuns: runs => setHistory(previous => ({ ...previous, runs })),
    activeRunId: active, setActiveRunId, runsError: history.runsError,
  };
}
