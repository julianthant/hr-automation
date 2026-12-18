import type { ScreenshotEntry } from "@/components/hooks/useRunScreenshots";

export interface ScreenshotGroup {
  key: string;
  entry: ScreenshotEntry;
  cover: ScreenshotEntry["files"][number];
  fileCount: number;
  isFolder: boolean;
  ts: number;
  kind: ScreenshotEntry["kind"];
  step: string | null;
  label: string;
  system: string;
}

export const ALL_FILTER = "all";
export const ERRORS_FILTER = "errors";
export const STEPS_FILTER = "steps";
const SYSTEM_PREFIX = "system:";

export function systemFilterId(system: string): string {
  return `${SYSTEM_PREFIX}${system}`;
}

export function buildScreenshotGroups(
  entries: ScreenshotEntry[],
): ScreenshotGroup[] {
  const groups: ScreenshotGroup[] = [];
  for (const entry of entries) {
    const cover = entry.files[0];
    if (!cover) continue;
    groups.push({
      key: `${entry.ts}-${entry.label}-${cover.path}`,
      entry,
      cover,
      fileCount: entry.files.length,
      isFolder: entry.files.length > 1,
      ts: entry.ts,
      kind: entry.kind,
      step: entry.step,
      label: entry.label,
      system: cover.system,
    });
  }
  return groups.sort((a, b) => b.ts - a.ts);
}

export interface ScreenshotFilterChip {
  id: string;
  label: string;
  count: number;
  tone: "default" | "error";
}

export function buildScreenshotFilters(
  groups: ScreenshotGroup[],
): ScreenshotFilterChip[] {
  const chips: ScreenshotFilterChip[] = [
    { id: ALL_FILTER, label: "All", count: groups.length, tone: "default" },
  ];

  const errorCount = groups.reduce(
    (sum, group) => (group.kind === "error" ? sum + 1 : sum),
    0,
  );
  if (errorCount > 0) {
    chips.push({
      id: ERRORS_FILTER,
      label: "Errors",
      count: errorCount,
      tone: "error",
    });
  }

  const stepCount = groups.reduce(
    (sum, group) => (group.kind === "step" ? sum + 1 : sum),
    0,
  );
  if (stepCount > 0) {
    chips.push({
      id: STEPS_FILTER,
      label: "Steps",
      count: stepCount,
      tone: "default",
    });
  }

  const bySystem = new Map<string, number>();
  for (const group of groups) {
    bySystem.set(group.system, (bySystem.get(group.system) ?? 0) + 1);
  }
  const systemChips = [...bySystem.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([system, count]): ScreenshotFilterChip => ({
      id: systemFilterId(system),
      label: system,
      count,
      tone: "default",
    }));

  return [...chips, ...systemChips];
}

export function filterScreenshotGroups(
  groups: ScreenshotGroup[],
  filterId: string,
): ScreenshotGroup[] {
  if (filterId === ERRORS_FILTER) {
    return groups.filter((group) => group.kind === "error");
  }
  if (filterId === STEPS_FILTER) {
    return groups.filter((group) => group.kind === "step");
  }
  if (filterId.startsWith(SYSTEM_PREFIX)) {
    const system = filterId.slice(SYSTEM_PREFIX.length);
    return groups.filter((group) => group.system === system);
  }
  return groups;
}
