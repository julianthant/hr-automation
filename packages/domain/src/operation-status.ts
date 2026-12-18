import type { TrackerEntry } from "./tracker-entry.js";

export function isTerminalMemberStatus(status: TrackerEntry["status"]): boolean {
  return status === "done" || status === "failed" || status === "skipped";
}

export function rollupOperationStatus(
  parentStatus: TrackerEntry["status"],
  memberStatuses: readonly TrackerEntry["status"][],
): TrackerEntry["status"] {
  if (parentStatus === "failed" || parentStatus === "done") return parentStatus;
  if (memberStatuses.length > 0 && memberStatuses.every(isTerminalMemberStatus)) return "done";
  return parentStatus;
}
