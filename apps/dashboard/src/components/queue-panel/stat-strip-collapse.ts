import type { TrackerEntry } from "@/components/shared/types";
import { collapseMergedPrimariesForQueueStrip } from "@hr-automation/domain/queue-row-count";

export function collapseEntriesForStatStrip(entries: readonly TrackerEntry[]): TrackerEntry[] {
  return collapseMergedPrimariesForQueueStrip(entries);
}
