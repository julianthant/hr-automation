import type { Page } from "playwright";
import { onboardingHistory } from "./selectors.js";

export const WITNESS_OATH_NEW_HIRE_SIGNED = "Witness Ceremony Oath New Hire Signed";

export interface OnboardingOathHistory {
  oathSigned: boolean;
  signedDate: string | null;
  signedTime: string | null;
}

export function parseCrmHistoryTimestamp(raw: string): {
  date: string | null;
  time: string | null;
} {
  const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(.+))?$/);
  if (!m) return { date: null, time: null };
  const [, mm, dd, yyyy, time] = m;
  return {
    date: `${mm.padStart(2, "0")}/${dd.padStart(2, "0")}/${yyyy}`,
    time: time?.trim() || null,
  };
}

export function findOathSignedTransition(rows: string[][]): OnboardingOathHistory {
  for (const cells of rows) {
    if (cells.length !== 5) continue;
    if (cells[4].trim() !== WITNESS_OATH_NEW_HIRE_SIGNED) continue;
    const { date, time } = parseCrmHistoryTimestamp(cells[0]);
    return { oathSigned: true, signedDate: date, signedTime: time };
  }
  return { oathSigned: false, signedDate: null, signedTime: null };
}

async function scrapeHistoryRows(page: Page): Promise<string[][]> {
  const rows = onboardingHistory.historyRows(page);
  const rowCount = await rows.count();
  const out: string[][] = [];
  for (let i = 0; i < rowCount; i++) {
    const cells = rows.nth(i).locator(":scope > td, :scope > th");
    const cellCount = await cells.count();
    if (cellCount !== 5) continue;
    const texts: string[] = [];
    for (let j = 0; j < cellCount; j++) {
      texts.push(((await cells.nth(j).textContent()) ?? "").trim());
    }
    out.push(texts);
  }
  return out;
}

export async function readOnboardingOathHistory(
  page: Page,
): Promise<OnboardingOathHistory> {
  return findOathSignedTransition(await scrapeHistoryRows(page));
}
