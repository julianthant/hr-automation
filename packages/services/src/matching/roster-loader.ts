import { columnLookup } from "../workbooks/columns.js";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type ExcelJS from "exceljs";
import { rostersDir, sharepointDir } from "@hr-automation/tracker/paths";
import { workspaceRosters } from "@hr-automation/tracker/desktop/workspace";
import { parseCsv } from "../csv.js";
import type { RosterRow } from "@hr-automation/domain/matching/match";

const ROSTER_EXTENSIONS = new Set([".xlsx", ".csv"]);

export interface RosterFileRef {
  path: string;
  mtimeMs: number;
  sizeBytes: number;
  filename: string;
}

const DEFAULT_TRACKER_DIR = ".tracker";

export function resolveRosterDirs(
  trackerDir = process.env.HRAUTO_DESKTOP_DATA ? process.env.HRAUTO_TRACKER_DIR ?? DEFAULT_TRACKER_DIR : DEFAULT_TRACKER_DIR,
): string[] {
  const dirs = [
    resolve(process.cwd(), rostersDir(trackerDir)),
    resolve(process.cwd(), sharepointDir(trackerDir)),
  ];
  if (resolve(process.cwd(), trackerDir) === resolve(process.cwd(), DEFAULT_TRACKER_DIR)) {
    dirs.unshift(resolve(process.cwd(), "data", "rosters"));
  }
  const workspace = workspaceRosters(trackerDir);
  if (workspace) dirs.unshift(workspace);
  return dirs;
}

export function findLatestRoster(dir: string): RosterFileRef | null {
  const all = listRosters(dir);
  return all[0] ?? null;
}

export function listRosters(dir: string): RosterFileRef[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries
    .filter((f) => ROSTER_EXTENSIONS.has(extname(f).toLowerCase()))
    .map((f): RosterFileRef | null => {
      const p = join(dir, f);
      try {
        const s = statSync(p);
        return { path: p, mtimeMs: s.mtimeMs, sizeBytes: s.size, filename: f };
      } catch {
        return null;
      }
    })
    .filter((x): x is RosterFileRef => x !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

const rosterCache = new Map<string, Promise<RosterRow[]>>();

export function __resetRosterCacheForTests(): void {
  rosterCache.clear();
}

export function loadRoster(path: string): Promise<RosterRow[]> {
  const abs = resolve(path);
  const mtimeMs = statSync(abs).mtimeMs;
  const key = `${abs}:${mtimeMs}`;
  const cached = rosterCache.get(key);
  if (cached !== undefined) return cached;
  const parse = extname(abs).toLowerCase() === ".csv"
    ? async () => parseCsvRosterFile(abs)
    : () => parseRosterFile(abs);
  const promise = parse().catch((err: unknown) => {
    rosterCache.delete(key);
    throw err;
  });
  rosterCache.set(key, promise);
  return promise;
}

const COLUMN_PATTERNS = {
  eid:    /^ucpath\s*id$|^empl(oyee)?\s*id$/i,
  first:  /first\s*name/i,
  last:   /last\s*name/i,
  name:   /^legal\s*name$|^lived\s*name$|^employee\s*name(\s*current)?$|^name$/i,
  street: /^street$|^address$/i,
  city:   /^city$/i,
  state:  /^state$/i,
  zip:    /^zip$|^postal$/i,
} as const;

async function parseRosterFile(path: string): Promise<RosterRow[]> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);

  const out: RosterRow[] = [];
  let sawAnyHeader = false;

  for (const ws of wb.worksheets) {
    const headerRowNum = findHeaderRow(ws);
    if (headerRowNum === null) continue;

    const idx = columnLookup(ws.getRow(headerRowNum), cellToString);
    const eidCol    = idx(COLUMN_PATTERNS.eid);
    const firstCol  = idx(COLUMN_PATTERNS.first);
    const lastCol   = idx(COLUMN_PATTERNS.last);
    const nameCol   = idx(COLUMN_PATTERNS.name);
    const streetCol = idx(COLUMN_PATTERNS.street);
    const cityCol   = idx(COLUMN_PATTERNS.city);
    const stateCol  = idx(COLUMN_PATTERNS.state);
    const zipCol    = idx(COLUMN_PATTERNS.zip);

    if (nameCol === 0 && (firstCol === 0 || lastCol === 0)) continue;
    sawAnyHeader = true;

    for (let n = headerRowNum + 1; n <= ws.rowCount; n++) {
      const row = ws.getRow(n);
      let name = nameCol > 0 ? cellToString(row.getCell(nameCol).value).trim() : "";
      if (!name && firstCol > 0 && lastCol > 0) {
        const f = cellToString(row.getCell(firstCol).value).trim();
        const l = cellToString(row.getCell(lastCol).value).trim();
        name = `${f} ${l}`.trim();
      }
      if (!name) continue;

      const eid = eidCol > 0 ? cellToString(row.getCell(eidCol).value).trim() : "";
      const street = streetCol > 0 ? cellToString(row.getCell(streetCol).value).trim() : "";
      const city = cityCol > 0 ? cellToString(row.getCell(cityCol).value).trim() : "";
      const state = stateCol > 0 ? cellToString(row.getCell(stateCol).value).trim() : "";
      const zip = zipCol > 0 ? cellToString(row.getCell(zipCol).value).trim() : "";

      out.push({
        eid,
        name,
        street: street || undefined,
        city: city || undefined,
        state: state || undefined,
        zip: zip || undefined,
      });
    }
  }

  if (!sawAnyHeader) {
    throw new Error(
      `loadRoster: no recognizable header row found in any worksheet of ${path}`,
    );
  }
  return out;
}

function parseCsvRosterFile(path: string): RosterRow[] {
  const rows = parseCsv(readFileSync(path, "utf-8"));

  let headerIdx = -1;
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    if (rows[i].some((cell) => HEADER_KEYWORD.test(cell.trim()))) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) {
    throw new Error(`loadRoster: no recognizable header row found in ${path}`);
  }

  const headers = rows[headerIdx].map((h) => h.trim());
  const idx = (pat: RegExp): number => headers.findIndex((h) => pat.test(h));
  const eidCol    = idx(COLUMN_PATTERNS.eid);
  const firstCol  = idx(COLUMN_PATTERNS.first);
  const lastCol   = idx(COLUMN_PATTERNS.last);
  const nameCol   = idx(COLUMN_PATTERNS.name);
  const streetCol = idx(COLUMN_PATTERNS.street);
  const cityCol   = idx(COLUMN_PATTERNS.city);
  const stateCol  = idx(COLUMN_PATTERNS.state);
  const zipCol    = idx(COLUMN_PATTERNS.zip);

  if (nameCol === -1 && (firstCol === -1 || lastCol === -1)) {
    throw new Error(
      `loadRoster: header row in ${path} has no name-bearing column (Name / Employee Name / First+Last Name)`,
    );
  }

  const cellAt = (cells: string[], col: number): string =>
    col >= 0 ? (cells[col] ?? "").trim() : "";

  const out: RosterRow[] = [];
  for (const cells of rows.slice(headerIdx + 1)) {
    let name = cellAt(cells, nameCol);
    if (!name && firstCol >= 0 && lastCol >= 0) {
      name = `${cellAt(cells, firstCol)} ${cellAt(cells, lastCol)}`.trim();
    }
    if (!name) continue;

    const street = cellAt(cells, streetCol);
    const city = cellAt(cells, cityCol);
    const state = cellAt(cells, stateCol);
    const zip = cellAt(cells, zipCol);
    out.push({
      eid: cellAt(cells, eidCol),
      name,
      street: street || undefined,
      city: city || undefined,
      state: state || undefined,
      zip: zip || undefined,
    });
  }
  return out;
}

const HEADER_KEYWORD = /^(legal\s*name|lived\s*name|employee\s*name(\s*current)?|ucpath\s*id|empl(oyee)?\s*id|first\s*name|last\s*name|name)$/i;

function findHeaderRow(ws: ExcelJS.Worksheet): number | null {
  const recognized = HEADER_KEYWORD;
  const limit = Math.min(20, ws.rowCount);
  for (let n = 1; n <= limit; n++) {
    const row = ws.getRow(n);
    let hit = false;
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (hit) return;
      if (recognized.test(cellToString(cell.value).trim())) hit = true;
    });
    if (hit) return n;
  }
  return null;
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if (typeof v.text === "string") return v.text;
    if (typeof v.hyperlink === "string") return v.hyperlink;
    if (Array.isArray(v.richText)) {
      return v.richText
        .map((seg) => (seg && typeof (seg as { text?: unknown }).text === "string" ? (seg as { text: string }).text : ""))
        .join("");
    }
    if (typeof v.result === "string" || typeof v.result === "number") {
      return String(v.result);
    }
    try {
      return JSON.stringify(value) ?? "";
    } catch {
      return "[unserializable cell]";
    }
  }
  return "";
}
