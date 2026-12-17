import { columnLookup } from "../workbooks/columns.js";
import { actionHistoryFile, readActionHistoryWorkbook } from "./action-history-file.js";
import type ExcelJS from "exceljs";
import { normalizePersonNameForCompare } from "@hr-automation/domain/identity/person-name";

export interface ActionHistoryRow {
  name: string;
  ucpathEmplId: string;
  ppsEid: string;
  jobStartDate: string;
  jobEndDate: string;
  jobActionCode: string;
  jobAction: string;
}

export interface ActionHistoryIndex {
  byEmplId: Map<string, ActionHistoryRow[]>;
  byNormalizedName: Map<string, ActionHistoryRow[]>;
  byLastFirst: Map<string, ActionHistoryRow[]>;
  byPpsId: Map<string, ActionHistoryRow[]>;
  sourcePath: string;
}

interface NameParts {
  last: string;
  first: string;
  middle: string;
}

export function splitPersonNameParts(raw: string | null | undefined): NameParts | null {
  const norm = normalizePersonNameForCompare(raw);
  if (!norm) return null;
  const comma = norm.indexOf(",");
  const last = (comma >= 0 ? norm.slice(0, comma) : norm.split(" ")[0] ?? "").trim();
  const rest = (comma >= 0 ? norm.slice(comma + 1) : norm.split(" ").slice(1).join(" ")).trim();
  const tokens = rest.split(" ").filter(Boolean);
  const first = tokens[0] ?? "";
  const middle = tokens.slice(1).join(" ");
  if (!last || !first) return null;
  return { last, first, middle };
}

function lastFirstKey(parts: NameParts): string {
  return `${parts.last}|${parts.first}`;
}

export function middleNamesCompatible(a: string, b: string): boolean {
  if (!a || !b) return true;
  if (a === b) return true;
  if (a.length === 1 || b.length === 1) return a[0] === b[0];
  return false;
}

export interface I9ActionHistoryCrossRef {
  ppsEid?: string;
  ppsEidPadded?: string;
  rosterEmplId?: string;
  i9SeparationDate?: string;
}

const HEADER = {
  name: /^employee\s*name(\s*current)?$/i,
  emplId: /^employee\s*id$/i,
  pps: /^employee\s*pps\s*id(\s*current)?$/i,
  jobStart: /^job\s*start\s*date$/i,
  jobEnd: /^job\s*end\s*date$/i,
  actionCode: /^job\s*action\s*code$/i,
  action: /^job\s*action$/i,
} as const;

const cache = new Map<string, Promise<ActionHistoryIndex>>();

export function __resetActionHistoryCacheForTests(): void {
  cache.clear();
}

export function resolveI9ActionHistoryPath(override?: string): string {
  return actionHistoryFile(override).path;
}

export function loadEmployeeActionHistory(path?: string): Promise<ActionHistoryIndex> {
  const { path: abs, mtimeMs } = actionHistoryFile(path);
  const key = `${abs}:${mtimeMs}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const promise = parseActionHistoryFile(abs).catch((err: unknown) => {
    cache.delete(key);
    throw err;
  });
  cache.set(key, promise);
  return promise;
}

async function parseActionHistoryFile(path: string): Promise<ActionHistoryIndex> {
  const wb = await readActionHistoryWorkbook(path);

  const byEmplId = new Map<string, ActionHistoryRow[]>();
  const byNormalizedName = new Map<string, ActionHistoryRow[]>();
  const byLastFirst = new Map<string, ActionHistoryRow[]>();
  const byPpsId = new Map<string, ActionHistoryRow[]>();
  let sawHeader = false;

  for (const ws of wb.worksheets) {
    const headerRowNum = findHeaderRow(ws);
    if (headerRowNum === null) continue;

    const idx = columnLookup(ws.getRow(headerRowNum), cellToString);
    const nameCol = idx(HEADER.name);
    const emplCol = idx(HEADER.emplId);
    const ppsCol = idx(HEADER.pps);
    const startCol = idx(HEADER.jobStart);
    const endCol = idx(HEADER.jobEnd);
    const codeCol = idx(HEADER.actionCode);
    const actionCol = idx(HEADER.action);

    if (nameCol === 0 || emplCol === 0) continue;
    sawHeader = true;

    for (let n = headerRowNum + 1; n <= ws.rowCount; n++) {
      const row = ws.getRow(n);
      const name = cellToString(row.getCell(nameCol).value).trim();
      const ucpathEmplId = cellToString(row.getCell(emplCol).value).trim();
      if (!name || !ucpathEmplId) continue;

      const entry: ActionHistoryRow = {
        name,
        ucpathEmplId,
        ppsEid: ppsCol > 0 ? cellToString(row.getCell(ppsCol).value).trim() : "",
        jobStartDate: startCol > 0 ? formatDateCell(row.getCell(startCol).value) : "",
        jobEndDate: endCol > 0 ? formatDateCell(row.getCell(endCol).value) : "",
        jobActionCode: codeCol > 0 ? cellToString(row.getCell(codeCol).value).trim() : "",
        jobAction: actionCol > 0 ? cellToString(row.getCell(actionCol).value).trim() : "",
      };

      push(byEmplId, ucpathEmplId, entry);
      const ppsKey = normalizePpsIdKey(entry.ppsEid);
      if (ppsKey) push(byPpsId, ppsKey, entry);
      const norm = normalizePersonNameForCompare(name);
      if (norm) push(byNormalizedName, norm, entry);
      const parts = splitPersonNameParts(name);
      if (parts) push(byLastFirst, lastFirstKey(parts), entry);
    }
  }

  if (!sawHeader) {
    throw new Error(
      "I-9 Action History workbook has no recognizable header row in any worksheet",
    );
  }
  return { byEmplId, byNormalizedName, byLastFirst, byPpsId, sourcePath: path };
}

function push(map: Map<string, ActionHistoryRow[]>, key: string, row: ActionHistoryRow): void {
  const list = map.get(key);
  if (list) list.push(row);
  else map.set(key, [row]);
}

function findHeaderRow(ws: ExcelJS.Worksheet): number | null {
  const recognized = /^(employee\s*name(\s*current)?|employee\s*id|employee\s*pps\s*id)/i;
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

export function pickActionHistoryRow(rows: ActionHistoryRow[]): ActionHistoryRow | undefined {
  if (rows.length === 0) return undefined;
  const terminations = rows.filter(
    (r) =>
      /^ter$/i.test(r.jobActionCode) || /^termination$/i.test(r.jobAction),
  );
  const pool = terminations.length > 0 ? terminations : rows;
  return [...pool].sort((a, b) => compareMmDdYyyyDesc(a.jobEndDate, b.jobEndDate))[0];
}

export function crossRefI9Record(
  rec: {
    name?: string;
    matchedEmplId?: string;
    lastName?: string | null;
    firstName?: string | null;
    middleInitial?: string | null;
  },
  index: ActionHistoryIndex,
): I9ActionHistoryCrossRef {
  const byId = rec.matchedEmplId
    ? index.byEmplId.get(rec.matchedEmplId.trim())
    : undefined;
  let rows = byId;

  if (!rows || rows.length === 0) {
    const display =
      (rec.name ?? "").trim()
      || [
        (rec.lastName ?? "").trim(),
        [(rec.firstName ?? "").trim(), (rec.middleInitial ?? "").trim()]
          .filter(Boolean)
          .join(" "),
      ]
        .filter(Boolean)
        .join(", ");

    const norm = normalizePersonNameForCompare(display);
    if (norm) rows = index.byNormalizedName.get(norm);

    if (!rows || rows.length === 0) {
      const parts = splitPersonNameParts(display);
      const candidates = parts ? index.byLastFirst.get(lastFirstKey(parts)) : undefined;
      if (parts && candidates && candidates.length > 0) {
        const compatible = candidates.filter((row) => {
          const rowParts = splitPersonNameParts(row.name);
          return rowParts ? middleNamesCompatible(parts.middle, rowParts.middle) : false;
        });
        const distinctIds = new Set(compatible.map((row) => row.ucpathEmplId));
        if (distinctIds.size === 1) rows = compatible;
      }
    }
  }
  if (!rows || rows.length === 0) return {};

  const picked = pickActionHistoryRow(rows);
  if (!picked) return {};

  return crossRefFromRow(picked);
}

export function lookupActionHistoryRowByEmplId(
  emplId: string,
  index: ActionHistoryIndex,
): ActionHistoryRow | undefined {
  const trimmed = emplId.trim();
  if (!trimmed) return undefined;
  const rows = index.byEmplId.get(trimmed);
  if (!rows || rows.length === 0) return undefined;
  return pickActionHistoryRow(rows);
}

export function lookupActionHistoryRowByPpsId(
  ppsId: string,
  index: ActionHistoryIndex,
): ActionHistoryRow | undefined {
  const key = normalizePpsIdKey(ppsId);
  if (!key) return undefined;
  const rows = index.byPpsId.get(key);
  if (!rows || rows.length === 0) return undefined;
  return pickActionHistoryRow(rows);
}

export function normalizePpsIdKey(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const digits = String(raw).replace(/\D/g, "");
  if (!digits) return null;
  return stripLeadingZerosKeep(digits);
}

export function crossRefFromRow(row: ActionHistoryRow): I9ActionHistoryCrossRef {
  const out: I9ActionHistoryCrossRef = {};
  if (row.ppsEid) {
    out.ppsEid = stripLeadingZerosKeep(row.ppsEid);
    out.ppsEidPadded = row.ppsEid.trim();
  }
  if (row.ucpathEmplId) out.rosterEmplId = row.ucpathEmplId;
  if (row.jobEndDate) out.i9SeparationDate = row.jobEndDate;
  return out;
}

export function applyActionHistoryToI9Record<T extends Record<string, unknown>>(
  rec: T & {
    ppsEid?: string;
    ppsEidPadded?: string;
    rosterEmplId?: string;
    i9SeparationDate?: string;
  },
  xref: I9ActionHistoryCrossRef,
): T {
  if (xref.ppsEid) rec.ppsEid = xref.ppsEid;
  if (xref.ppsEidPadded) rec.ppsEidPadded = xref.ppsEidPadded;
  if (xref.rosterEmplId) rec.rosterEmplId = xref.rosterEmplId;
  if (xref.i9SeparationDate) rec.i9SeparationDate = xref.i9SeparationDate;
  return rec;
}

function stripLeadingZerosKeep(raw: string): string {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return trimmed;
  const stripped = trimmed.replace(/^0+/, "");
  return stripped || "0";
}

function compareMmDdYyyyDesc(a: string, b: string): number {
  const ta = parseMmDdYyyy(a);
  const tb = parseMmDdYyyy(b);
  if (ta === null && tb === null) return 0;
  if (ta === null) return 1;
  if (tb === null) return -1;
  return tb - ta;
}

function parseMmDdYyyy(s: string): number | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return Date.UTC(year, month - 1, day);
}

function formatDateCell(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const month = value.getMonth() + 1;
    const day = value.getDate();
    const year = value.getFullYear();
    return `${month}/${day}/${year}`;
  }
  const raw = cellToString(value).trim();
  if (!raw) return "";
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
  }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(raw);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${Number(m[1])}/${Number(m[2])}/${year}`;
  }
  return raw;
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
        .map((seg) =>
          seg && typeof (seg as { text?: unknown }).text === "string"
            ? (seg as { text: string }).text
            : "",
        )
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
