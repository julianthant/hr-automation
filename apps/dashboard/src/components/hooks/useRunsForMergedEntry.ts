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
  return members.map(([id], index) => {
    const result = results[index];
    return { id, runs: result?.status === "fulfilled" ? result.value : undefined };
  });
}

type Batch = Awaited<ReturnType<typeof readMergedRuns>>;

function sameRuns(a: RunInfo[], b: RunInfo[]) {
  return a.length === b.length && a.every((run, i) => {
    const other = b[i];
    return other && run.runId === other.runId && run.status === other.status && run.step === other.step &&
      run.lastLogTs === other.lastLogTs && run.itemId === other.itemId && run.runOrdinal === other.runOrdinal;
  });
}

export function combineRuns(batch: Batch, prior: RunInfo[], active: string | null, primary?: string) {
  const fallback = Map.groupBy(prior, run => run.itemId);
  const pooled = batch.flatMap(member => member.runs ?? fallback.get(member.id) ?? []);
  const runs = sameRuns(prior, pooled) ? prior : pooled;
  const latest = runs.at(-1)?.runId;
  const preferred = primary !== undefined && runs.some(run => run.runId === primary) ? primary : latest ?? primary ?? null;
  const advance = latest !== undefined && active !== null && prior.length && !prior.some(run => run.runId === latest);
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
  const [active, setActiveRunId] = useScopedState<string | null>(scope, primary ?? null);

  if (batch && batch !== history.batch) {
    const { runs, runsError, activeRunId } = combineRuns(batch, history.runs, active, primary);
    setHistory({ batch, runs, runsError });
    setActiveRunId(activeRunId);
  } else if (active === null && primary !== undefined && !batch) {
    setActiveRunId(primary);
  }

  return {
    runs: history.runs,
    setRuns: runs => setHistory(previous => ({ ...previous, runs })),
    activeRunId: active, setActiveRunId, runsError: history.runsError,
  };
}
