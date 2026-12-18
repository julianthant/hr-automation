import type { TrackerEntry } from "@/components/shared/types";
import { statusKeyForEntry } from "@/components/shared/status-styles";
import { isOcrAwaitingApprovalEntry } from "@hr-automation/domain/prep-rows";

export type QueueStatusCounts = Record<string, number>;

export function isAuthRunningEntry(entry: TrackerEntry): boolean {
  return entry.status === "running" && Boolean(entry.step?.startsWith("auth:"));
}

export function isQueueLikeEntry(entry: TrackerEntry): boolean {
  return entry.status === "pending" || entry.status === "skipped" || isAuthRunningEntry(entry);
}

export function entryMatchesStatusFilter(entry: TrackerEntry, statusFilter: string | null): boolean {
  if (!statusFilter) return true;
  if (statusFilter === "pending") return isQueueLikeEntry(entry);
  if (statusFilter === "running") {
    return entry.status === "running" || isOcrAwaitingApprovalEntry(entry);
  }
  if (statusFilter === "done") {
    return entry.status === "done" && !isOcrAwaitingApprovalEntry(entry);
  }
  if (statusFilter === "failed" || statusFilter === "cancelled") {
    return statusKeyForEntry(entry) === statusFilter;
  }
  return entry.status === statusFilter;
}

export function queueGroupMatchesStatusFilter(
  statusFilter: string | null,
  members: readonly TrackerEntry[],
  anchorEntry?: TrackerEntry,
): boolean {
  if (!statusFilter) return true;
  if (anchorEntry && entryMatchesStatusFilter(anchorEntry, statusFilter)) return true;
  return members.some((m) => entryMatchesStatusFilter(m, statusFilter));
}

export function countEntriesByQueueStatus(entries: TrackerEntry[]): QueueStatusCounts {
  const counts: QueueStatusCounts = { total: entries.length };
  for (const entry of entries) {
    if (isOcrAwaitingApprovalEntry(entry)) {
      counts.running = (counts.running || 0) + 1;
      continue;
    }
    const key = statusKeyForEntry(entry);
    counts[key] = (counts[key] || 0) + 1;
    if (entry.status !== "pending" && isQueueLikeEntry(entry)) {
      counts.pending = (counts.pending || 0) + 1;
    }
  }
  return counts;
}
