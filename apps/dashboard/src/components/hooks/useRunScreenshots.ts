import { useMemo } from "react";
import { useLastSuccess, useRead } from "./read-resource.js";

export interface ScreenshotEntry {
  ts: number;
  kind: "form" | "error" | "manual" | "step";
  label: string;
  step: string | null;
  files: Array<{ system: string; path: string; url: string }>;
}

const empty: ScreenshotEntry[] = [];

export async function readScreenshots({ url }: { url: string }, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error("Screenshots unavailable");
  const entries = await response.json() as ScreenshotEntry[];
  return entries.map(entry => ({
    ...entry,
    files: [...entry.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  }));
}

export function useRunScreenshots(
  workflow: string | null,
  itemId: string | null,
  screenshotEventCount: number,
  runId?: string | null,
): { entries: ScreenshotEntry[] } {
  const query = runId ? `&runId=${encodeURIComponent(runId)}` : "";
  const url = workflow && itemId
    ? `/api/screenshots?workflow=${encodeURIComponent(workflow)}&itemId=${encodeURIComponent(itemId)}${query}`
    : null;
  const key = useMemo(() => url ? { url, screenshotEventCount } : null, [url, screenshotEventCount]);
  const { data } = useRead(key, readScreenshots);
  const entries = useLastSuccess(url, data) ?? empty;
  return { entries };
}
