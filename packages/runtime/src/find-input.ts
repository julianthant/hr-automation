import type { TrackerEntry } from "@hr-automation/tracker/jsonl";
import { readVisibleEntries, readVisibleEntriesForDate } from "@hr-automation/tracker/deletions/visible";
import { createTaskStore } from "./task-store/index.js";
import { openControlDb } from "./control-db.js";

const KERNEL_DATA_KEYS = new Set(["instance", "__name", "__id"]);

export function readEntriesForRetryItem(
  workflow: string,
  id: string,
  runId: string | undefined,
  dir: string,
  date?: string,
): { allForId: TrackerEntry[]; scoped: TrackerEntry[] } {
  const source = date ? readVisibleEntriesForDate(workflow, date, dir) : readVisibleEntries(workflow, dir);
  const allForId = source.filter((e) => e.id === id);
  const scoped = runId ? allForId.filter((e) => e.runId === runId) : allForId;
  return { allForId, scoped };
}

export function selectRetryInputFromEntries(
  entries: TrackerEntry[],
): Record<string, unknown> | undefined {
  if (entries.length === 0) return undefined;
  const pendingWithInput = entries
    .filter((e) => e.status === "pending" && Boolean(e.input))
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  if (pendingWithInput.length > 0) {
    return pendingWithInput[0].input;
  }
  const anyWithInput = entries
    .filter((e) => Boolean(e.input))
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  if (anyWithInput.length > 0) {
    return anyWithInput[0].input;
  }
  const sorted = [...entries].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  const data = sorted[0].data;
  if (data && typeof data === "object") {
    const input: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) {
      if (KERNEL_DATA_KEYS.has(k)) continue;
      input[k] = v;
    }
    if (Object.keys(input).length > 0) return input;
  }
  return undefined;
}

export function findInputForRetry(
  workflow: string,
  id: string,
  runId: string | undefined,
  dir: string,
  date?: string,
): Record<string, unknown> | undefined {
  if (runId) {
    const fromTask = findTaskInput(runId, dir);
    if (fromTask) return fromTask;
  }
  const { scoped } = readEntriesForRetryItem(workflow, id, runId, dir, date);
  return selectRetryInputFromEntries(scoped);
}

export function findRetryInputFromTaskStore(
  runId: string,
  dir: string,
): Record<string, unknown> | null {
  return findTaskInput(runId, dir);
}

function findTaskInput(runId: string, dir: string): Record<string, unknown> | null {
  const store = createTaskStore(openControlDb({ trackerDir: dir }));
  const input = store.findInputForRunId(runId);
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null;
}
