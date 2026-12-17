import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { defaultScreenshotsDir } from "../paths.js";
import { readSessionEvents } from "../session-events.js";
import { isStateDbReady, openStateDb } from "../state/db.js";
import { queryScreenshotsForItem, type FileRow } from "../state/file-queries.js";
import { querySessionEventsForRun } from "../state/queries.js";
import type { ScreenshotSessionEvent } from "../session-events.js";
import {
  isDeletedRun,
  isDeletedRunAnyDate,
  isRunTombstonedInDb,
} from "../deletions/visible.js";

export const SCREENSHOTS_DIR = defaultScreenshotsDir;

export interface ScreenshotListEntry {
  filename: string;
  ts: string;
  sizeBytes: number;
  step: string;
}

export interface ScreenshotGroupedEntry {
  ts: number;
  kind: "form" | "error" | "manual" | "step";
  label: string;
  step: string | null;
  files: Array<{ system: string; path: string; url: string }>;
}

export function buildScreenshotsHandler(
  rootDir?: string,
): (workflow: string, itemId: string) => ScreenshotListEntry[];
export function buildScreenshotsHandler(deps: {
  dir: string;
  screenshotsDir: string;
}): (query: {
  workflow: string;
  itemId: string;

  runId?: string | null;
  trackerDate?: string | null;
}) => Promise<ScreenshotGroupedEntry[]>;
export function buildScreenshotsHandler(
  arg: string | { dir: string; screenshotsDir: string } | undefined = SCREENSHOTS_DIR,
): unknown {

  if (arg !== null && typeof arg === "object") {
    return groupedScreenshots(arg);
  }
  const rootDir: string = typeof arg === "string" ? arg : SCREENSHOTS_DIR;

  return (workflow: string, itemId: string): ScreenshotListEntry[] => {
    if (!existsSync(rootDir)) return [];
    const prefix = `${workflow}-${itemId}-`;
    const out: ScreenshotListEntry[] = [];
    for (const f of readdirSync(rootDir)) {
      if (!f.endsWith(".png")) continue;
      if (!f.startsWith(prefix)) continue;
      const full = join(rootDir, f);
      let sizeBytes: number;
      try {
        sizeBytes = statSync(full).size;
      } catch {
        continue;
      }

      const stripped = f.slice(prefix.length, -".png".length);
      const segs = stripped.split("-");
      let step = "";
      let tsRaw = "";
      if (segs.length >= 3) {
        tsRaw = segs[segs.length - 1];

        step = segs.slice(0, segs.length - 2).join("-");
      } else if (segs.length === 2) {

        tsRaw = segs[1];
      }
      const tsNum = Number(tsRaw);
      const iso = Number.isFinite(tsNum) && tsNum > 0 ? new Date(tsNum).toISOString() : "";
      out.push({ filename: f, ts: iso, sizeBytes, step });
    }

    out.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));
    return out;
  };
}

function groupedScreenshots({ dir, screenshotsDir }: { dir: string; screenshotsDir: string }) {
  return async function groupedHandler(
    query: { workflow: string; itemId: string; runId?: string | null; trackerDate?: string | null },
  ): Promise<ScreenshotGroupedEntry[]> {
    const { workflow, itemId } = query;
    const runId = query.runId?.trim() || undefined;
    const trackerDate = query.trackerDate?.trim() || undefined;

    if (isStateDbReady(dir)) {
      const db = openStateDb(dir);
      if (runId && isRunTombstonedInDb(db, {
        workflow,
        itemId,
        runId,
        ...(trackerDate ? { trackerDate } : {}),
      })) return [];
      const rows = queryScreenshotsForItem(db, { workflow, itemId, runId });
      if (rows.length > 0) {
        const screenshotEvents: ScreenshotSessionEvent[] = [];
        if (runId) {
          for (const e of querySessionEventsForRun(db, { runId })) {
            if (e.type === "screenshot") {
              screenshotEvents.push(e as unknown as ScreenshotSessionEvent);
            }
          }
        } else {
          const runIds = [
            ...new Set(rows.map((r) => r.run_id).filter((id): id is string => Boolean(id))),
          ];
          for (const rid of runIds) {
            for (const e of querySessionEventsForRun(db, { runId: rid })) {
              if (e.type === "screenshot") {
                screenshotEvents.push(e as unknown as ScreenshotSessionEvent);
              }
            }
          }
        }
        const grouped = groupScreenshotRows(
          rows.filter((r) => existsSync(r.storage_path)),
          screenshotEvents,
        );
        if (grouped.length > 0) return grouped;
      }
    }

    if (runId && (
      trackerDate
        ? isDeletedRun(dir, { workflow, trackerDate, itemId, runId })
        : isDeletedRunAnyDate(dir, { workflow, itemId, runId })
    )) return [];
    return groupedHandlerLegacy({ dir, screenshotsDir, workflow, itemId, runId });
  };
}

async function groupedHandlerLegacy(opts: {
  dir: string;
  screenshotsDir: string;
  workflow: string;
  itemId: string;
  runId?: string;
}): Promise<ScreenshotGroupedEntry[]> {
  const { dir, workflow, itemId, runId } = opts;
  const prefix = `${workflow}-${itemId}-`;

  const events: ScreenshotSessionEvent[] = [];
  for (const ev of readSessionEvents(dir) as unknown as Array<Record<string, unknown>>) {
    if (
      ev !== null &&
      typeof ev === "object" &&
      ev["type"] === "screenshot" &&
      "files" in ev
    ) {
      const screenshotEv = ev as unknown as ScreenshotSessionEvent;
      if (runId && screenshotEv.runId !== runId) continue;
      if (
        screenshotEv.runId &&
        isDeletedRunAnyDate(dir, { workflow, itemId, runId: screenshotEv.runId })
      ) continue;
      const matches = screenshotEv.files.some((f) => {
        const base = f.path.split(/[/\\]/).pop() ?? "";
        return base.startsWith(prefix);
      });
      if (matches) events.push(screenshotEv);
    }
  }

  const grouped: ScreenshotGroupedEntry[] = [];
  for (const ev of events) {
    const files: ScreenshotGroupedEntry["files"] = [];
    for (const f of ev.files) {
      if (!existsSync(f.path)) continue;
      files.push({
        system: f.system,
        path: f.path,
        url: `/screenshots/${encodeURIComponent(f.path.split(/[/\\]/).pop() ?? "")}`,
      });
    }

    if (files.length === 0) continue;
    grouped.push({
      ts: ev.ts,
      kind: ev.kind,
      label: ev.label,
      step: ev.step,
      files,
    });
  }

  grouped.sort((a, b) => b.ts - a.ts);
  return grouped;
}

function groupScreenshotRows(
  rows: FileRow[],
  events: ScreenshotSessionEvent[],
): ScreenshotGroupedEntry[] {
  const eventByPath = new Map<
    string,
    {
      ts: number;
      kind: "form" | "error" | "manual" | "step";
      label: string;
      step: string | null;
      system: string;
    }
  >();
  for (const ev of events) {
    for (const f of ev.files) {
      eventByPath.set(f.path, {
        ts: ev.ts,
        kind: ev.kind,
        label: ev.label,
        step: ev.step,
        system: f.system,
      });
    }
  }
  const groupedByTs = new Map<number, ScreenshotGroupedEntry>();

  for (const row of rows) {
    const ev = eventByPath.get(row.storage_path);
    if (!ev) continue;

    const fileEntry = {
      system: ev.system,
      path: row.storage_path,
      url: `/screenshots/${encodeURIComponent(row.storage_path.split(/[/\\]/).pop() ?? "")}`,
    };
    const existing = groupedByTs.get(ev.ts);
    if (existing) {
      existing.files.push(fileEntry);
    } else {
      groupedByTs.set(ev.ts, {
        ts: ev.ts,
        kind: ev.kind,
        label: ev.label,
        step: ev.step,
        files: [fileEntry],
      });
    }
  }

  const out = [...groupedByTs.values()];
  out.sort((a, b) => b.ts - a.ts);
  return out;
}

export function resolveScreenshotPath(
  filename: string,
  rootDir: string = SCREENSHOTS_DIR,
): string | null {

  if (!filename || filename.includes("/") || filename.includes("\\") || filename.includes("..")) {
    return null;
  }
  const rootAbs = resolve(rootDir);
  const fileAbs = resolve(rootDir, filename);

  const normalized = fileAbs + (fileAbs.endsWith(sep) ? "" : "");
  if (!normalized.startsWith(rootAbs + sep) && normalized !== rootAbs) {
    return null;
  }
  if (!existsSync(fileAbs)) return null;
  return fileAbs;
}
