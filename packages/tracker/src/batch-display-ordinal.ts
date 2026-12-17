import { dateLocal, readEntriesForDate } from "./jsonl.js";

export function collectUsedBatchDisplayOrdinals(
  workflow: string,
  trackerDir: string,
  trackerDate: string,
): Set<number> {
  const used = new Set<number>();
  for (const e of readEntriesForDate(workflow, trackerDate, trackerDir)) {
    if (!e.parentRunId) continue;
    const n = parseBatchOrdinal(e.data?.batchDisplayOrdinal);
    if (n !== undefined) used.add(n);
  }
  return used;
}

export function lowestAvailableBatchOrdinal(used: ReadonlySet<number>): number {
  let n = 1;
  while (used.has(n)) n += 1;
  return n;
}

export function allocateLowestBatchDisplayOrdinal(
  workflow: string,
  trackerDir: string,
  trackerDate: string = dateLocal(),
): number {
  const used = collectUsedBatchDisplayOrdinals(workflow, trackerDir, trackerDate);
  return lowestAvailableBatchOrdinal(used);
}

function parseBatchOrdinal(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const n = Number.parseInt(String(raw), 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
