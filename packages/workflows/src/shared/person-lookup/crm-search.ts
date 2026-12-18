import type { Page } from "playwright";
import {
  searchCrmOnboardingResultRows,
  extractCrmOnboardingRecord,
  type CrmOnboardingRecord,
  type CrmOnboardingSearchRow,
} from "@hr-automation/systems/crm";
import { log } from "@hr-automation/tracker/log";

export type CrmRecord = CrmOnboardingRecord;

export function buildCrmNameSearchQueries(lastName: string, firstName: string): string[] {
  const queries: string[] = [];
  const seen = new Set<string>();
  const add = (query: string): void => {
    const normalized = query.trim().replace(/\s+/g, " ");
    if (!normalized) return;
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    queries.push(normalized);
  };
  add(lastName);
  add(firstName);
  for (const token of `${lastName} ${firstName}`.split(/\s+/)) {
    const letters = token.replace(/[^A-Za-z]/g, "");
    if (letters.length < 2) continue;
    add(token);
  }
  return queries;
}

export async function searchCrmByName(
  page: Page,
  lastName: string,
  firstName: string,
  options: {
    onAfterSearch?: (query: string, rows: CrmOnboardingSearchRow[]) => Promise<void>;
  } = {},
): Promise<CrmRecord[]> {
  const records: CrmRecord[] = [];
  const requiredTokens = `${lastName} ${firstName}`
    .split(/\s+/)
    .map((token) => token.replace(/[^A-Za-z]/g, "").toLowerCase())
    .filter((token) => token.length >= 2);
  const selected = new Map<string, CrmOnboardingSearchRow>();

  for (const query of buildCrmNameSearchQueries(lastName, firstName)) {
    const rows = await searchCrmOnboardingResultRows(page, query);
    await options.onAfterSearch?.(query, rows);
    const matchingRows = rows.filter((r) => {
      const nameLower = r.name.toLowerCase();
      return requiredTokens.every((token) => nameLower.includes(token));
    });
    if (matchingRows.length > 0) {
      log.step(`CRM: ${matchingRows.length} name match(es) found via query "${query}"`);
      for (const row of matchingRows) {
        const key = row.recordUrl || row.name;
        if (!selected.has(key)) selected.set(key, row);
      }
    }
    if (selected.size > 0) break;
  }

  for (const row of selected.values()) {
    if (!row.recordUrl) continue;
    records.push(await extractCrmOnboardingRecord(page, row.recordUrl));
  }
  if (records.length > 0) return records;

  log.step(`CRM: No matching records found for "${lastName}, ${firstName}"`);
  return records;
}

async function searchCrmByEid(
  page: Page,
  emplId: string,
  options: {
    onAfterSearch?: (query: string, rows: CrmOnboardingSearchRow[]) => Promise<void>;
  } = {},
): Promise<CrmRecord[]> {
  const rows = await searchCrmOnboardingResultRows(page, emplId);
  await options.onAfterSearch?.(emplId, rows);

  const records: CrmRecord[] = [];
  for (const row of rows) {
    if (!row.recordUrl) continue;
    const record = await extractCrmOnboardingRecord(page, row.recordUrl);
    if (record.ucpathEmployeeId.trim() === emplId) records.push(record);
  }
  if (records.length > 0) {
    log.step(`CRM: ${records.length} record(s) matched EID ${emplId}`);
    return records;
  }
  log.step(`CRM: no record matched EID ${emplId}`);
  return [];
}

export async function searchCrmByEidOrName(
  page: Page,
  params: { emplId?: string; lastName: string; firstName: string },
  options: {
    onAfterSearch?: (query: string, rows: CrmOnboardingSearchRow[]) => Promise<void>;
  } = {},
): Promise<CrmRecord[]> {
  const emplId = params.emplId?.trim();
  if (emplId) {
    const byEid = await searchCrmByEid(page, emplId, options);
    if (byEid.length > 0) return byEid;
    log.step(`CRM: falling back to name search for "${params.lastName}, ${params.firstName}"`);
  }
  return searchCrmByName(page, params.lastName, params.firstName, options);
}

export function pickCrmRecord(records: CrmRecord[], emplId?: string): CrmRecord | undefined {
  if (records.length === 0) return undefined;
  const eid = emplId?.trim();
  if (eid) return records.find((r) => r.ucpathEmployeeId.trim() === eid);
  return records.length === 1 ? records[0] : undefined;
}

export function pickCrmStartDate(records: CrmRecord[], emplId?: string): string {
  return pickCrmRecord(records, emplId)?.firstDayOfService?.trim() ?? "";
}

export function payrollTitleFromTitleCode(titleCode: string): string {
  return titleCode.replace(/^\s*\d+\s*-\s*/, "").trim();
}

export function pickCrmPayrollTitle(records: CrmRecord[], emplId?: string): string {
  return payrollTitleFromTitleCode(pickCrmRecord(records, emplId)?.titleCode ?? "");
}

export function datesWithinDays(date1: string, date2: string, days: number): boolean {
  const d1 = new Date(date1);
  const d2 = new Date(date2);
  if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return false;
  const diffMs = Math.abs(d1.getTime() - d2.getTime());
  const diffDays = diffMs / (1000 * 60 * 60 * 24);
  return diffDays <= days;
}
