import { formatMmDdYyyy } from "@hr-automation/domain/dates";
import type { WorkforceJobHistoryRow } from "@hr-automation/systems/ucpath/job-summary";
import { STDT_3_JOB_CODE, STDT_4_JOB_CODE } from "./config.js";

function parseDate(value: string): Date {
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (!parts) throw new Error(`Invalid Workforce Job Summary date: ${value}`);
  const [, month, day, year] = parts.map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new Error(`Invalid Workforce Job Summary date: ${value}`);
  }
  return date;
}

export function evaluateCompUpdateHistory(rows: WorkforceJobHistoryRow[]) {
  if (rows.length === 0) throw new Error("Workforce Job Summary has no rows for the verified job");
  const history = rows.map((row) => ({ ...row, action: row.action.toLowerCase(), reasonCode: row.actionReason.toUpperCase(), date: parseDate(row.effectiveDate) }))
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.sequence - b.sequence);
  for (const [index, row] of history.entries()) {
    const previous = history[index - 1];
    if (previous?.date.getTime() === row.date.getTime() && previous.sequence === row.sequence) {
      throw new Error(`Workforce Job Summary has duplicate rows for ${row.effectiveDate} sequence ${row.sequence}`);
    }
  }
  const startIndex = history.findIndex((row, index) =>
    row.jobCode === STDT_3_JOB_CODE &&
    (row.action === "hire" || row.action === "rehire" ||
      ((row.action === "promotion" || row.reasonCode === "PRO") && history[index - 1]?.jobCode !== STDT_3_JOB_CODE)));
  if (startIndex < 0) throw new Error("Workforce Job Summary has no STDT 3 hire or promotion date");

  const start = history[startIndex];
  if (start.hourlyRate === null) throw new Error(`Could not verify the STDT 3 starting hourly rate on ${start.effectiveDate}`);
  const effectiveDate = new Date(start.date);
  // The increase starts the day after ten full weeks in STDT 3.
  effectiveDate.setDate(effectiveDate.getDate() + 70 + 1);
  const dates = { stdt3StartDate: formatMmDdYyyy(start.date), effectiveDate: formatMmDdYyyy(effectiveDate) };
  for (const row of history.slice(startIndex + 1)) {
    if (row.jobCode === STDT_4_JOB_CODE && (row.action === "promotion" || row.reasonCode === "PRO")) {
      return { ...dates, reason: `Promotion to STDT 4 on ${row.effectiveDate}` };
    }
    if (row.reasonCode === "LAT" || row.action === "lat" || row.action === "lateral transfer") {
      return { ...dates, reason: `LAT action on ${row.effectiveDate}` };
    }
    if (row.positionNumber !== start.positionNumber) {
      return { ...dates, reason: `Position change on ${row.effectiveDate}` };
    }
    if (row.hourlyRate === null) throw new Error(`Could not verify the hourly rate on ${row.effectiveDate} sequence ${row.sequence}`);
    if (row.hourlyRate !== start.hourlyRate) {
      return { ...dates, reason: `Hourly rate change on ${row.effectiveDate}` };
    }
  }
  return { ...dates, reason: null };
}
