import type { TrackerEntry } from "@/components/shared/types";
import { isTerminalNotFoundEntry } from "@hr-automation/domain/tracker-terminal-display";
import { resolveEntryName } from "../shared/entry-display.js";
import { resolveDaemonOperationQueueTitle } from "./operation-queue-view.js";

export type QueueSortMode = "start-newest" | "start-oldest" | "label-asc" | "label-desc";

export const DEFAULT_QUEUE_SORT_MODE: QueueSortMode = "start-newest";

export const QUEUE_SORT_STORAGE_KEY = "hr-dashboard-queue-sort-v1";

export const QUEUE_SORT_OPTIONS: { value: QueueSortMode; label: string }[] = [
  { value: "start-newest", label: "Start · newest first" },
  { value: "start-oldest", label: "Start · oldest first" },
  { value: "label-asc", label: "Name · A–Z" },
  { value: "label-desc", label: "Name · Z–A" },
];

export function isQueueSortMode(value: string): value is QueueSortMode {
  return (
    value === "start-newest" ||
    value === "start-oldest" ||
    value === "label-asc" ||
    value === "label-desc"
  );
}

function deferTerminalNotFoundToEnd(mode: QueueSortMode): boolean {
  return mode === "label-asc" || mode === "label-desc";
}

export function queueSortStartTs(entry: TrackerEntry): string {
  const start = entry.firstLogTs || entry.startTimestamp || entry.timestamp || "";
  return start;
}

function compareStartNewest(a: TrackerEntry, b: TrackerEntry): number {
  const aStart = queueSortStartTs(a);
  const bStart = queueSortStartTs(b);
  if (!aStart && bStart) return 1;
  if (aStart && !bStart) return -1;
  if (!aStart && !bStart) return b.timestamp.localeCompare(a.timestamp);
  return bStart.localeCompare(aStart);
}

function compareStartOldest(a: TrackerEntry, b: TrackerEntry): number {
  const aStart = queueSortStartTs(a);
  const bStart = queueSortStartTs(b);
  if (!aStart && bStart) return 1;
  if (aStart && !bStart) return -1;
  if (!aStart && !bStart) return a.timestamp.localeCompare(b.timestamp);
  return aStart.localeCompare(bStart);
}

function labelSortKey(entry: TrackerEntry, displayNames?: Map<string, string>): string {
  const name = resolveEntryName(entry, displayNames).trim();
  return name || entry.id;
}

function compareLabelAsc(
  a: TrackerEntry,
  b: TrackerEntry,
  displayNames?: Map<string, string>,
): number {
  const cmp = labelSortKey(a, displayNames).localeCompare(labelSortKey(b, displayNames), undefined, {
    sensitivity: "base",
    numeric: true,
  });
  if (cmp !== 0) return cmp;
  return a.id.localeCompare(b.id);
}

function compareLabelDesc(
  a: TrackerEntry,
  b: TrackerEntry,
  displayNames?: Map<string, string>,
): number {
  return -compareLabelAsc(a, b, displayNames);
}

function compareByMode(
  a: TrackerEntry,
  b: TrackerEntry,
  mode: QueueSortMode,
  displayNames?: Map<string, string>,
): number {
  switch (mode) {
    case "start-newest":
      return compareStartNewest(a, b);
    case "start-oldest":
      return compareStartOldest(a, b);
    case "label-asc":
      return compareLabelAsc(a, b, displayNames);
    case "label-desc":
      return compareLabelDesc(a, b, displayNames);
    default:
      return 0;
  }
}

export function compareTrackerEntriesForQueueSort(
  a: TrackerEntry,
  b: TrackerEntry,
  mode: QueueSortMode,
  displayNames?: Map<string, string>,
): number {
  return compareByMode(a, b, mode, displayNames);
}

export function buildDaemonOperationSortRepresentative(
  operationParentRunId: string,
  members: TrackerEntry[],
  workflowLabel: string,
): TrackerEntry {
  const title = resolveDaemonOperationQueueTitle(workflowLabel, members, operationParentRunId);
  if (members.length === 0) {
    return {
      workflow: "",
      id: operationParentRunId,
      timestamp: "",
      status: "pending",
      runId: operationParentRunId,
      data: { __subject: title },
    };
  }
  const wf = members[0].workflow;
  const tsSorted = [...members].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const earliestTs = tsSorted[0].timestamp;
  const logs = members.map((m) => m.firstLogTs).filter(Boolean) as string[];
  const earliestLog = logs.length > 0 ? [...logs].sort()[0] : "";
  return {
    workflow: wf,
    id: operationParentRunId,
    timestamp: earliestTs,
    runId: operationParentRunId,
    status: "pending",
    ...(earliestLog ? { firstLogTs: earliestLog } : {}),
    data: { __subject: title },
  };
}

export function operationMembersAreAllTerminalNotFound(members: TrackerEntry[]): boolean {
  if (members.length === 0) return false;
  return members.every((m) => isTerminalNotFoundEntry(m));
}

export function sortDaemonOperationParentIds(
  parentIds: readonly string[],
  membersByParent: Map<string, TrackerEntry[]>,
  mode: QueueSortMode,
  workflowLabel: string,
  displayNames?: Map<string, string>,
): string[] {
  const wrapped = parentIds.map((pid) => {
    const members = membersByParent.get(pid) ?? [];
    const rep = buildDaemonOperationSortRepresentative(pid, members, workflowLabel);
    const allNf = operationMembersAreAllTerminalNotFound(members);
    return { pid, rep, deferNotFoundBucket: allNf };
  });
  return sortQueueRenderItems(wrapped, mode, displayNames).map((w) => w.pid);
}

export interface QueueSortRenderItem {
  rep: TrackerEntry;
  deferNotFoundBucket?: boolean;
}

function sortRenderItemsByMode(
  items: QueueSortRenderItem[],
  mode: QueueSortMode,
  displayNames?: Map<string, string>,
): QueueSortRenderItem[] {
  const compare = (a: QueueSortRenderItem, b: QueueSortRenderItem) =>
    compareByMode(a.rep, b.rep, mode, displayNames);

  if (!deferTerminalNotFoundToEnd(mode)) {
    return [...items].sort(compare);
  }

  const deferred: QueueSortRenderItem[] = [];
  const rest: QueueSortRenderItem[] = [];
  for (const item of items) {
    if (item.deferNotFoundBucket || isTerminalNotFoundEntry(item.rep)) {
      deferred.push(item);
    } else {
      rest.push(item);
    }
  }
  const sortBucket = (bucket: QueueSortRenderItem[]) => [...bucket].sort(compare);
  return [...sortBucket(rest), ...sortBucket(deferred)];
}

export function sortQueueRenderItems<T extends QueueSortRenderItem>(
  items: T[],
  mode: QueueSortMode,
  displayNames?: Map<string, string>,
): T[] {
  return sortRenderItemsByMode(items, mode, displayNames) as T[];
}

export function sortQueueEntriesForDisplay(
  entries: TrackerEntry[],
  mode: QueueSortMode,
  displayNames?: Map<string, string>,
): TrackerEntry[] {
  return sortQueueRenderItems(
    entries.map((entry) => ({ rep: entry })),
    mode,
    displayNames,
  ).map((item) => item.rep);
}

export function readStoredQueueSortMode(): QueueSortMode {
  try {
    const raw = localStorage.getItem(QUEUE_SORT_STORAGE_KEY);
    if (raw && isQueueSortMode(raw)) return raw;
  } catch (ignored) { void ignored; }
  return DEFAULT_QUEUE_SORT_MODE;
}
