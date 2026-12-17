import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { dateLocal } from "../jsonl.js";
import { logsDir, parseWorkflowDateFilename } from "../paths.js";
import type { Database } from "@hr-automation/platform/sqlite";

export interface SelectorWarningRow {
  label: string;
  count: number;
  firstTs: string;
  lastTs: string;
  workflows: string[];
}

const SELECTOR_FALLBACK_RE = /selector fallback triggered:\s*([^(]+?)\s*(?:\(.*)?$/;

function projectedWarnings(db: Database, cutoff: string) {
  const aggregated = new Map<
    string,
    { count: number; firstTs: string; lastTs: string; workflows: Set<string> }
  >();
  const rows = db.prepare(`
    SELECT workflow, level, message, ts
    FROM logs
    WHERE tracker_date >= @cutoff
      AND level IN ('warn', 'error')
      AND message LIKE '%selector fallback triggered%'
  `).all({ cutoff }) as Array<{
    workflow: string | null;
    level: string | null;
    message: string | null;
    ts: string | null;
  }>;
  for (const entry of rows) {
    addSelectorWarningRow(aggregated, {
      workflow: entry.workflow ?? "",
      level: entry.level ?? "",
      message: entry.message ?? "",
      ts: entry.ts ?? "",
    });
  }
  return sortSelectorWarningRows(aggregated);
}

export function buildSelectorWarningsHandler(
  dir: string = ".tracker",
  opts: { projectionReady?: boolean; stateDb?: Database } = {},
): (days: number) => SelectorWarningRow[] {
  return (days: number) => {
    const daysNormalized = Math.max(1, Math.floor(days));
    const today = new Date();

    const dates: string[] = [];
    for (let i = 0; i < daysNormalized; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      dates.push(dateLocal(d));
    }
    const cutoff = dates.at(-1) ?? dateLocal(today);

    const db = opts.projectionReady && opts.stateDb;
    if (db) return projectedWarnings(db, cutoff);
    const aggregated = new Map<
      string,
      { count: number; firstTs: string; lastTs: string; workflows: Set<string> }
    >();

    const logs = logsDir(dir);
    if (!existsSync(logs)) return [];

    for (const f of readdirSync(logs)) {

      const parsed = parseWorkflowDateFilename(f);
      if (!parsed) continue;
      const date = parsed.date;
      if (!dates.includes(date)) continue;

      let raw: string;
      try {
        raw = readFileSync(join(logs, f), "utf-8");
      } catch {
        continue;
      }
      for (const line of raw.split("\n")) {
        if (!line) continue;
        let entry: { workflow?: string; level?: string; message?: string; ts?: string };
        try {
          entry = JSON.parse(line) as { workflow?: string; level?: string; message?: string; ts?: string };
        } catch {
          continue;
        }
        addSelectorWarningRow(aggregated, entry);
      }
    }

    return sortSelectorWarningRows(aggregated);
  };
}

function addSelectorWarningRow(
  aggregated: Map<string, { count: number; firstTs: string; lastTs: string; workflows: Set<string> }>,
  entry: { workflow?: string; level?: string; message?: string; ts?: string },
): void {

  if (
    (entry.level !== "warn" && entry.level !== "error") ||
    typeof entry.message !== "string"
  )
    return;
  const match = entry.message.match(SELECTOR_FALLBACK_RE);
  if (!match) return;
  const label = match[1].trim();
  if (!label) return;
  const ts = typeof entry.ts === "string" ? entry.ts : "";
  const workflow = typeof entry.workflow === "string" ? entry.workflow : "";
  const prev = aggregated.get(label);
  if (prev) {
    prev.count += 1;
    if (ts && (!prev.firstTs || ts < prev.firstTs)) prev.firstTs = ts;
    if (ts && (!prev.lastTs || ts > prev.lastTs)) prev.lastTs = ts;
    if (workflow) prev.workflows.add(workflow);
  } else {
    aggregated.set(label, {
      count: 1,
      firstTs: ts,
      lastTs: ts,
      workflows: new Set(workflow ? [workflow] : []),
    });
  }
}

function sortSelectorWarningRows(
  aggregated: Map<string, { count: number; firstTs: string; lastTs: string; workflows: Set<string> }>,
): SelectorWarningRow[] {

  return [...aggregated.entries()]
    .map(([label, agg]) => ({
      label,
      count: agg.count,
      firstTs: agg.firstTs,
      lastTs: agg.lastTs,
      workflows: [...agg.workflows].sort(),
    }))
    .sort((a, b) =>
      b.count - a.count || (a.lastTs < b.lastTs ? 1 : a.lastTs > b.lastTs ? -1 : 0),
    );
}
