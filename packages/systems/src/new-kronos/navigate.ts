import { mkdirSync, writeFileSync } from "fs";
import type { Page, Locator } from "playwright";
import { PATHS } from "@hr-automation/services/config";
import { log } from "@hr-automation/tracker/log";
import { debugScreenshot } from "@hr-automation/browser/screenshot";
import {
  searchFrame,
  loadingOverlay,
  navbar,
  search as searchSelectors,
  goToMenu,
  timecard,
  people,
  peopleFrame,
  resolvePeopleRoot,
  type SearchRoot,
  type PeopleRoot,
} from "./selectors.js";
import { clickIfPresent, safeClick, safeFill, checkDisplayedIdentity } from "../common/index.js";
import { gotoWithRetry } from "@hr-automation/browser/launch";
import {
  formatTimecardDate,
  runTimecardCheck,
  didPeriodLabelSwitch,
  type TimecardDateRange,
  type TimecardDriver,
  type VisibleTimecardMonthDays,
} from "@hr-automation/services/timecard";

export const NEW_KRONOS_URL = "https://ucsd-sso.prd.mykronos.com/wfd/home";

const num = (env: string | undefined, fallback: number): number => {
  const n = Number(env);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const PICKER_OPEN_MS = num(process.env.KRONOS_PICKER_OPEN_MS, 3_000);
const PICKER_RANGE_MS = num(process.env.KRONOS_PICKER_RANGE_MS, 2_000);
const CALENDAR_BIND_MS = num(process.env.KRONOS_CALENDAR_BIND_MS, 800);
const CALENDAR_SETTLE_MS = num(process.env.KRONOS_CALENDAR_SETTLE_MS, 600);
const CALENDAR_POLL_MS = num(process.env.KRONOS_CALENDAR_POLL_MS, 250);
const CALENDAR_STEP_TIMEOUT_MS = num(process.env.KRONOS_CALENDAR_STEP_TIMEOUT_MS, 4_000);
const RANGE_READBACK_TIMEOUT_MS = num(process.env.KRONOS_RANGE_READBACK_TIMEOUT_MS, 5_000);
const RANGE_READBACK_POLL_MS = num(process.env.KRONOS_RANGE_READBACK_POLL_MS, 250);
const PICKER_APPLY_MS = num(process.env.KRONOS_PICKER_APPLY_MS, 3_500);

async function resolveSearchRoot(page: Page): Promise<SearchRoot> {
  const frame = searchFrame(page);
  try {
    await searchSelectors.searchInput(frame).waitFor({ state: "visible", timeout: 4_000 });
    return frame;
  } catch {
    try {
      await searchSelectors.searchInput(page).waitFor({ state: "visible", timeout: 4_000 });
    } catch (ignored) { void ignored; }
    return page;
  }
}

export function resolveSearchPresence(
  hasResult: boolean,
  noResults: boolean,
): "found" | "not-found" | "pending" {
  if (hasResult) return "found";
  if (noResults) return "not-found";
  return "pending";
}

export const NO_RESULTS_STABLE_MS = 2_000;

export function createSearchOutcomeSettler(stableMs: number = NO_RESULTS_STABLE_MS): {
  observe(hasResult: boolean, noResults: boolean, nowMs: number): "found" | "not-found" | "pending";
} {
  let noResultsSince: number | null = null;
  return {
    observe(hasResult, noResults, nowMs) {
      const outcome = resolveSearchPresence(hasResult, noResults);
      if (outcome === "found") return "found";
      if (outcome === "pending") {
        noResultsSince = null;
        return "pending";
      }
      if (noResultsSince === null) noResultsSince = nowMs;
      return nowMs - noResultsSince >= stableMs ? "not-found" : "pending";
    },
  };
}

export async function searchResultPresentInRoot(
  root: SearchRoot,
  employeeId: string,
): Promise<boolean> {
  if ((await searchSelectors.firstResultCheckbox(root).count()) > 0) return true;
  if (await searchSelectors.firstResultSlat(root).isVisible().catch(() => false)) return true;
  if (await searchSelectors.resultEmployeeId(root, employeeId).isVisible().catch(() => false)) {
    return true;
  }
  return false;
}

async function waitForEmployeeSearchOutcome(
  page: Page,
  employeeId: string,
  timeoutMs: number,
): Promise<boolean> {
  const contexts: SearchRoot[] = [searchFrame(page), page];
  const deadline = Date.now() + timeoutMs;
  const settler = createSearchOutcomeSettler();

  while (Date.now() < deadline) {
    let hasResult = false;
    for (const root of contexts) {
      if (await searchResultPresentInRoot(root, employeeId)) {
        hasResult = true;
        break;
      }
    }

    let noResults = false;
    for (const root of contexts) {
      if (await searchSelectors.noResultsText(root).isVisible().catch(() => false)) {
        noResults = true;
        break;
      }
    }

    const outcome = settler.observe(hasResult, noResults, Date.now());
    if (outcome === "found") return true;
    if (outcome === "not-found") return false;

    await page.waitForTimeout(200);
  }

  log.warn(
    `[New Kronos] No search results surfaced for ${employeeId} within the timeout — ` +
    `treating as NOT FOUND (best-effort; Kuali Last Day Worked will be used).`,
  );
  return false;
}

export async function resolveSearchResult(
  resultPresent: Promise<unknown>,
  noResultsVisible: Promise<unknown>,
  employeeId: string,
): Promise<boolean> {
  const foundP = resultPresent.then(() => true);
  const notFoundP = noResultsVisible.then(() => false);
  foundP.catch(() => {});
  notFoundP.catch(() => {});
  try {
    return await Promise.race([foundP, notFoundP]);
  } catch {
    log.warn(
      `[New Kronos] No search results surfaced for ${employeeId} within the timeout — ` +
      `treating as NOT FOUND (best-effort; Kuali Last Day Worked will be used).`,
    );
    return false;
  }
}

export async function searchEmployee(
  page: Page,
  employeeId: string,
): Promise<boolean> {
  log.step(`[New Kronos] Searching for employee ${employeeId}...`);

  await closeEmployeeSearch(page);
  await page.waitForTimeout(1_000);

  try {
    await loadingOverlay.overlay(page).waitFor({ state: "hidden", timeout: 5_000 });
  } catch (ignored) { void ignored; }

  log.step("[New Kronos] Opening Employee Search sidebar...");
  await safeClick(navbar.employeeSearchButton(page), {
    timeout: 10_000,
    label: "new kronos employee search button",
  });
  await page.waitForTimeout(2_000);

  const root = await resolveSearchRoot(page);

  log.step(`[New Kronos] Filling search: ${employeeId}`);
  await safeFill(searchSelectors.searchInput(root), employeeId, {
    timeout: 5_000,
    label: "new kronos employee search input",
  });
  await page.waitForTimeout(500);

  log.step("[New Kronos] Clicking Search...");
  await safeClick(searchSelectors.searchSubmitButton(root), {
    timeout: 5_000,
    label: "new kronos search submit button",
  });

  const searchResultTimeout = 15_000;
  const found = await waitForEmployeeSearchOutcome(page, employeeId, searchResultTimeout);

  if (found) {
    log.success(`[New Kronos] Employee ${employeeId} found`);
  } else {
    log.step(`[New Kronos] Employee ${employeeId} NOT found`);
  }

  return found;
}

async function resolveEnabledGoToButton(page: Page, timeoutMs: number): Promise<Locator | null> {
  const candidates = [
    goToMenu.goToButtonInFrame(searchFrame(page)).first(),
    goToMenu.goToButtonOnPage(page).first(),
  ];
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const loc of candidates) {
      try {
        if ((await loc.isVisible()) && (await loc.isEnabled())) return loc;
      } catch (ignored) { void ignored; }
    }
    await page.waitForTimeout(500);
  }
  return null;
}

export async function selectEmployeeResult(page: Page): Promise<boolean> {
  log.step("[New Kronos] Selecting employee from search results...");

  const contexts: SearchRoot[] = [searchFrame(page), page];
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    for (const root of contexts) {
      const checkbox = searchSelectors.firstResultCheckbox(root);
      try {
        if ((await checkbox.count()) === 0) continue;
        await checkbox.check({ timeout: 5_000 });
        if (await resolveEnabledGoToButton(page, 3_000)) {
          log.step("[New Kronos] Employee checkbox checked");
          return true;
        }
        log.warn("[New Kronos] Checkbox checked but no slat registered (Go To still disabled) — retrying");
      } catch {
        log.warn("[New Kronos] Result checkbox present but not checkable in this context — trying the next");
      }
    }
    await page.waitForTimeout(250);
  }

  for (const root of contexts) {
    const resultRow = searchSelectors.firstResultRow(root);
    if (await clickIfPresent(resultRow, { timeout: 3_000, label: "new kronos search result row" })) {
      if (await resolveEnabledGoToButton(page, 3_000)) {
        log.step("[New Kronos] Employee row clicked");
        return true;
      }
      log.warn("[New Kronos] Result row clicked but no slat registered (Go To still disabled)");
    }
  }

  log.error(
    "[New Kronos] Could not select employee from results — Go To never became enabled, "
    + "so no slat is selected and the timecard cannot be opened",
  );
  return false;
}

export function probeEidInTimecardText(
  text: string,
  searchedEid: string,
): { match: boolean; otherEid: string | null } {
  const header = text.trim();
  const r = checkDisplayedIdentity(searchedEid, header, { mode: "exact" });
  return {
    match: r.ok,
    otherEid: !r.ok && /^\d{8}$/.test(header) ? header : null,
  };
}

export interface TimecardEmployeeCheck {
  ok: boolean;
  shownEid: string | null;
}

export async function scanTimecardEmployeeHeader(
  page: Page,
  eid: string,
): Promise<TimecardEmployeeCheck> {
  const header = await timecard.loadedEmployeeId(page).innerText({ timeout: 500 });
  const probe = probeEidInTimecardText(header, eid);
  return { ok: probe.match, shownEid: probe.match ? eid : probe.otherEid };
}

async function waitForTimecardEmployee(
  page: Page,
  eid: string,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await scanTimecardEmployeeHeader(page, eid)).ok) return true;
    } catch (ignored) { void ignored; }
    await page.waitForTimeout(500);
  }
  return false;
}

export async function clickGoToTimecard(page: Page, eid: string): Promise<boolean> {
  log.step("[New Kronos] Clicking Go To → Timecard...");

  const gotoButton = await resolveEnabledGoToButton(page, 15_000);

  if (!gotoButton) {
    log.error(
      "[New Kronos] Go To button never became enabled — the employee selection " +
      "did not register (no slat selected), so the timecard cannot be opened",
    );
    return false;
  }

  const timecardItem = goToMenu.timecardItem(page);
  await gotoButton.click({ timeout: 5_000 });

  const totalDeadline = Date.now() + 15_000;
  let reopened = false;
  while (Date.now() < totalDeadline) {
    try {
      await timecardItem
        .first()
        .waitFor({ state: "visible", timeout: reopened ? 6_000 : 5_000 });
    } catch {
      if (!reopened) {
        log.warn("[New Kronos] Timecard option not visible yet — re-opening the Go To dropdown");
        reopened = true;
        try {
          await gotoButton.click({ timeout: 5_000 });
        } catch (ignored) { void ignored; }
        await page.waitForTimeout(500);
        continue;
      }
      break;
    }

    try {
      await safeClick(timecardItem.first(), {
        timeout: 5_000,
        label: "new kronos timecard menu item",
      });
    } catch {
      break;
    }

    try {
      await loadingOverlay.overlay(page).waitFor({ state: "hidden", timeout: 5_000 });
    } catch (ignored) { void ignored; }

    const switched = await waitForTimecardEmployee(page, eid, 10_000);
    if (switched) {
      log.success(`[New Kronos] Navigated to Timecard for EID ${eid}`);
      return true;
    }

    log.error(
      `[New Kronos] Go To → Timecard clicked but the open timecard did not switch to EID ${eid} within the timeout`,
    );
    return false;
  }

  log.error(
    "[New Kronos] Timecard option never rendered in the Go To menu — could not open the timecard",
  );
  return false;
}

export async function verifyTimecardEmployee(
  page: Page,
  eid: string,
): Promise<TimecardEmployeeCheck> {
  await closeEmployeeSearch(page);
  await page.waitForTimeout(500);
  const deadline = Date.now() + 8_000;
  let shownEid: string | null = null;
  while (Date.now() < deadline) {
    try {
      const probe = await scanTimecardEmployeeHeader(page, eid);
      if (probe.ok) return probe;
      shownEid = probe.shownEid;
    } catch (ignored) { void ignored; }
    await page.waitForTimeout(500);
  }
  return { ok: false, shownEid };
}

export async function switchToPreviousPayPeriod(page: Page): Promise<boolean> {
  log.step("[New Kronos] Switching to previous pay period...");

  const periodBtn = timecard.payPeriodTriggerButton(page);
  const beforeLabel = await readPeriodLabel(page);
  if (await clickIfPresent(periodBtn, { timeout: 5_000, label: "new kronos pay period trigger button" })) {
    await page.waitForTimeout(2_000);

    const prevOption = timecard.previousPayPeriodOption(page);
    if (await clickIfPresent(prevOption, { timeout: 5_000, label: "new kronos previous pay period option" })) {
      await prevOption.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});

      const afterLabel = await readPeriodLabel(page);
      if (!didPeriodLabelSwitch(beforeLabel, afterLabel, /current pay period/i)) {
        const detail = beforeLabel.trim()
          ? `the pay-period trigger button did not switch (before="${beforeLabel}", after="${afterLabel}")`
          : `the pre-switch pay-period label could not be read (before is blank, after="${afterLabel}") — ` +
            `with no baseline the switch cannot be verified`;
        throw new Error(
          `[New Kronos] Previous Pay Period option closed but ${detail} — refusing to read the grid ` +
          `as though the previous period is displayed`,
        );
      }

      log.step(`[New Kronos] Switched to Previous Pay Period (now showing "${afterLabel}")`);
      return true;
    }
  }

  log.error("[New Kronos] Could not find pay period controls");
  return false;
}

export async function getTimecardLastDate(
  page: Page,
  range: TimecardDateRange,
): Promise<string | null> {
  log.step("[New Kronos] Checking timecard for time entries...");

  const result = await page.evaluate(() => {
    const viewports = document.querySelectorAll(".ui-grid-viewport");
    if (viewports.length < 2) return null;

    const dateVp = viewports[0];
    const dataVp = viewports[viewports.length - 1];

    const dateRows: string[] = [];
    let lastSeenDate = "";
    dateVp.querySelectorAll("[role='row']").forEach((r) => {
      const t = r.textContent?.trim().replace(/[^\w\s/]/g, "").trim() ?? "";
      if (/^[A-Z][a-z]{2}\s+\d+\/\d+$/.test(t)) {
        lastSeenDate = t;
      }
      dateRows.push(lastSeenDate);
    });

    const dataRows = dataVp.querySelectorAll("[role='row']");

    let lastParsed: { month: number; day: number } | null = null;
    for (let i = 0; i < dateRows.length && i < dataRows.length; i++) {
      const cells = dataRows[i].querySelectorAll("[role='gridcell']");
      const hasInOut = Array.from(cells).some((c) =>
        /\d+:\d+\s*(AM|PM)/.test(c.textContent?.trim() ?? ""),
      );
      if (hasInOut) {
        const match = dateRows[i].match(/(\d+)\/(\d+)/);
        if (match) {
          lastParsed = { month: parseInt(match[1], 10), day: parseInt(match[2], 10) };
        }
      }
    }

    return lastParsed;
  });

  if (result) {
    const formatted = formatTimecardDate(result.month, result.day, range);
    log.step(`[New Kronos] Latest timecard date with In/Out: ${formatted}`);
    return formatted;
  } else {
    log.step("[New Kronos] No In/Out entries found in current pay period");
  }

  return null;
}

export async function getVisibleTimecardMonthDays(
  page: Page,
): Promise<VisibleTimecardMonthDays> {
  const dates = await page.evaluate(() => {
    const viewport = document.querySelectorAll(".ui-grid-viewport")[0];
    if (!viewport) return [];
    return Array.from(viewport.querySelectorAll("[role='row']"))
      .map((row) => {
        const text = row.textContent;
        return typeof text === "string" ? text.replace(/[^\w\s/]/g, "").trim() : "";
      })
      .map((text) => text.match(/^[A-Z][a-z]{2}\s+(\d+)\/(\d+)$/))
      .filter((match): match is RegExpMatchArray => match !== null)
      .map((match) => ({ month: Number(match[1]), day: Number(match[2]) }));
  });
  if (dates.length === 0) {
    throw new Error("[New Kronos] could not read any visible timecard date rows");
  }
  return { first: dates[0], last: dates[dates.length - 1] };
}

export async function scrollTimecardToDate(page: Page, targetDate: string): Promise<void> {
  const match = targetDate.match(/^(\d{2})\/(\d{2})\/\d{4}$/);
  if (!match) return;
  const md = `${parseInt(match[1], 10)}/${parseInt(match[2], 10)}`;

  const scrolled = await page.evaluate((wantMd: string) => {
    const viewports = document.querySelectorAll(".ui-grid-viewport");
    if (viewports.length === 0) return false;
    const dateVp = viewports[0];
    const rows = dateVp.querySelectorAll("[role='row']");
    for (const row of Array.from(rows)) {
      const text = (row.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text.includes(` ${wantMd}`) || text.endsWith(wantMd)) {
        (row as HTMLElement).scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
        return true;
      }
    }
    return false;
  }, md).catch(() => false);

  if (scrolled) {
    log.step(`[New Kronos] Scrolled timecard to ${targetDate} centered in view`);
  } else {
    log.warn(`[New Kronos] Could not locate ${targetDate} row in timecard — screenshot scroll unchanged`);
  }
  await page.waitForTimeout(500);
}

export async function checkTimecardDates(page: Page, eid: string): Promise<string | null> {
  await selectEmployeeResult(page);

  const driver: TimecardDriver = {
    goToTimecard: (p) => clickGoToTimecard(p, eid),
    afterGoTo: async (p) => {
      await debugScreenshot(p, "new-kronos-timecard-01-current");
    },
    switchPeriod: (p) => switchToPreviousPayPeriod(p),
    afterSwitch: async (p) => {
      await debugScreenshot(p, "new-kronos-timecard-02-previous");
    },
    readVisibleMonthDays: (p) => getVisibleTimecardMonthDays(p),
    readLastDate: (p, range) => getTimecardLastDate(p, range),
  };
  return runTimecardCheck(page, driver);
}

export interface SeparationTimecardData {
  lastPunchDate: string | null;
  sickDates: string[];
  holidayDates: string[];
}

export interface RawSeparationTimecardDates {
  lastPunch: { mon: number; day: number } | null;
  sick: { mon: number; day: number }[];
  holiday: { mon: number; day: number }[];
}

export function resolveSeparationTimecardDates(
  raw: RawSeparationTimecardDates,
  range: TimecardDateRange,
): SeparationTimecardData {
  return {
    lastPunchDate: raw.lastPunch
      ? formatTimecardDate(raw.lastPunch.mon, raw.lastPunch.day, range)
      : null,
    sickDates: raw.sick.map((d) => formatTimecardDate(d.mon, d.day, range)),
    holidayDates: raw.holiday.map((d) => formatTimecardDate(d.mon, d.day, range)),
  };
}

export function assertTimecardDateCoverage(
  observed: { mon: number; day: number }[],
  range: TimecardDateRange,
): void {
  const dates = new Set(observed.map(date => formatTimecardDate(date.mon, date.day, range)));
  for (const day = new Date(range.start); day <= range.end; day.setDate(day.getDate() + 1)) {
    const expected = `${String(day.getMonth() + 1).padStart(2, "0")}/${String(day.getDate()).padStart(2, "0")}/${day.getFullYear()}`;
    if (!dates.has(expected)) throw new Error(`[New Kronos] Full timecard scan is missing date ${expected}`);
  }
}

export function splitTimecardDateRange(start: string, end: string): { startDate: string; endDate: string }[] {
  const first = mmddyyyyToDate(start);
  const last = mmddyyyyToDate(end);
  if (first > last) throw new Error("[New Kronos] Timecard range starts after it ends");
  const format = (date: Date): string => `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
  const ranges: { startDate: string; endDate: string }[] = [];
  for (const cursor = new Date(first); cursor <= last;) {
    const next = new Date(cursor.getFullYear() + 1, cursor.getMonth(), cursor.getDate());
    const through = new Date(next); through.setDate(through.getDate() - 1);
    const stop = through < last ? through : last;
    ranges.push({ startDate: format(cursor), endDate: format(stop) });
    cursor.setTime(stop.getTime()); cursor.setDate(cursor.getDate() + 1);
  }
  return ranges;
}

async function scanTimecardPeriod(page: Page, range: TimecardDateRange) {

  const raw = await page.evaluate(async (bounds: { start: number[]; end: number[] }) => {
    const start = new Date(bounds.start[0], bounds.start[1], bounds.start[2]);
    const endDate = new Date(bounds.end[0], bounds.end[1], bounds.end[2]);
    const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const requested = new Map<string, { weekday: string; time: number }>();
    for (const day = new Date(start); day <= endDate; day.setDate(day.getDate() + 1)) {
      requested.set(`${day.getMonth() + 1}/${day.getDate()}`, { weekday: weekdayNames[day.getDay()], time: day.getTime() });
    }
    const previous = new Date(start); previous.setDate(previous.getDate() - 1);
    const following = new Date(endDate); following.setDate(following.getDate() + 1);
    const padding = [previous, following].map((day) => `${weekdayNames[day.getDay()]} ${day.getMonth() + 1}/${day.getDate()}`);
    const snapshots = new Map<string, { date: { mon: number; day: number }; cells: string[]; scrollTop: number }>();
    const observedRows = new Map<number, string>();
    const initial = [...document.querySelectorAll<HTMLElement>(".ui-grid-viewport")];
    if (initial.length !== 2) throw new Error(`[New Kronos] Expected two timecard viewports; found ${initial.length}`);
    for (const vp of initial) {
      vp.scrollTop = 0;
      vp.dispatchEvent(new Event("scroll", { bubbles: true }));
    }
    let reachedEnd = false;
    for (let pass = 0; pass < 2_000; pass++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const vps = [...document.querySelectorAll<HTMLElement>(".ui-grid-viewport")];
      if (vps.length !== 2) throw new Error(`[New Kronos] Expected two timecard viewports; found ${vps.length}`);
      const dateVp = vps[0];
      const dataVp = vps[1];
      const dRows = [...dateVp.querySelectorAll<HTMLElement>("[role=row]")];
      const xRows = [...dataVp.querySelectorAll<HTMLElement>("[role=row]")];
      if (!dRows.length || dRows.length !== xRows.length || dataVp.clientHeight <= 0) {
        throw new Error("[New Kronos] Missing or misaligned timecard rows");
      }
      let cur: { mon: number; day: number } | null = null;
      let paddingRow = false;
      const viewportTop = dataVp.getBoundingClientRect().top;
      for (let i = 0; i < dRows.length; i++) {
        if (Math.abs(dRows[i].getBoundingClientRect().top - xRows[i].getBoundingClientRect().top) > 1) {
          throw new Error("[New Kronos] Timecard date and punch rows are not aligned");
        }
        const match = dRows[i].textContent?.match(/([A-Za-z]{3})\s+(\d+)\/(\d+)/);
        if (match) {
          cur = { mon: Number(match[2]), day: Number(match[3]) };
          const key = `${cur.mon}/${cur.day}`;
          paddingRow = requested.get(key)?.weekday !== match[1] && padding.includes(`${match[1]} ${key}`);
          if (!paddingRow && requested.get(key)?.weekday !== match[1]) throw new Error(`[New Kronos] Unexpected grid date ${match[0]} outside the requested calendar`);
        }
        const cells = [...xRows[i].querySelectorAll("[role=gridcell]")].map(cell => cell.textContent?.replace(/\s+/g, " ").trim() ?? "");
        const offset = Math.round(dataVp.scrollTop + xRows[i].getBoundingClientRect().top - viewportTop);
        const content = JSON.stringify(cells);
        if (!cur) {
          if (cells.some(Boolean) && observedRows.get(offset) !== content) {
            throw new Error("[New Kronos] Timecard row has no associated date");
          }
          continue;
        }
        observedRows.set(offset, content);
        if (paddingRow) continue;
        if (cells.length < 5) throw new Error("[New Kronos] Timecard row is missing punch or pay-code columns");
        snapshots.set(JSON.stringify([cur, cells]), { date: cur, cells, scrollTop: dataVp.scrollTop });
      }
      const end = dataVp.scrollHeight - dataVp.clientHeight;
      if (dataVp.scrollTop >= end - 1) { reachedEnd = true; break; }
      const next = Math.min(end, dataVp.scrollTop + Math.max(1, dataVp.clientHeight - 40));
      for (const vp of vps) {
        vp.scrollTop = next;
        vp.dispatchEvent(new Event("scroll", { bubbles: true }));
      }
    }
    if (!reachedEnd) throw new Error("[New Kronos] Full timecard scan did not reach the end");
    const rows = [...snapshots.values()];
    const punches = rows.filter(row => /\d+:\d+\s*(AM|PM)/i.test(`${row.cells[1]} ${row.cells[2]}`));
    punches.sort((a, b) => requested.get(`${a.date.mon}/${a.date.day}`)!.time - requested.get(`${b.date.mon}/${b.date.day}`)!.time);
    const datesWithPunches = new Set(punches.map(({ date }) => `${date.mon}/${date.day}`));
    return {
      lastPunch: punches.at(-1)?.date ?? null,
      lastClockIn: punches.findLast(row => /\d+:\d+\s*(AM|PM)/i.test(row.cells[1]))?.date ?? null,
      sick: rows.filter(row => /sick/i.test(row.cells[4])).map(row => row.date),
      holiday: rows.filter(row => /holiday/i.test(row.cells[4])).map(row => row.date),
      observed: rows.map(row => row.date),
      dailyTotals: rows.filter(({ date }) => datesWithPunches.has(`${date.mon}/${date.day}`))
        .map(row => ({ ...row.date, total: row.cells[7], scrollTop: row.scrollTop })),
    };
  }, {
    start: [range.start.getFullYear(), range.start.getMonth(), range.start.getDate()],
    end: [range.end.getFullYear(), range.end.getMonth(), range.end.getDate()],
  });
  assertTimecardDateCoverage(raw.observed, range);

  return raw;
}

export async function getSeparationTimecardData(page: Page, range: TimecardDateRange): Promise<SeparationTimecardData> {
  log.step("[New Kronos] Parsing timecard for separation data (last punch, sick, holiday)...");
  const resolved = resolveSeparationTimecardDates(await scanTimecardPeriod(page, range), range);

  log.step(
    `[New Kronos] Timecard parse: lastPunch=${resolved.lastPunchDate ?? "none"}, sick=${resolved.sickDates.length}, holiday=${resolved.holidayDates.length}`,
  );

  return resolved;
}

interface TimecardDailyTotal {
  mon: number;
  day: number;
  total: string | undefined;
  scrollTop: number;
}

function parseDailyHours(total: string | undefined): number {
  if (total === "") return 0;
  if (total !== undefined) {
    const clock = /^(-?)(\d+):([0-5]\d)$/.exec(total);
    if (clock) return (clock[1] ? -1 : 1) * (Number(clock[2]) + Number(clock[3]) / 60);
    if (/^-?\d+(?:\.\d+)?$/.test(total)) return Number(total);
  }
  throw new Error(`[New Kronos] Unreadable Daily hours cell: ${total}`);
}

export function latestLoggedTimecardDay(totals: TimecardDailyTotal[], range: TimecardDateRange) {
  let latest: { date: string; scrollTop: number } | null = null;
  for (const row of totals) {
    if (parseDailyHours(row.total) <= 0) continue;
    const date = formatTimecardDate(row.mon, row.day, range);
    if (!latest || toIsoDate(date) > toIsoDate(latest.date)) {
      latest = { date, scrollTop: row.scrollTop };
    }
  }
  return latest;
}

export async function readLastTimecardWorkDate(
  page: Page,
  emplId: string,
  start: string,
  end: string,
  capture: () => Promise<void>,
): Promise<{ lastDateWorked: string | null; lastClockInDate: string | null }> {
  await resetNewKronosToHome(page);
  if (!await searchEmployee(page, emplId) || !await selectEmployeeResult(page) || !await clickGoToTimecard(page, emplId)) {
    throw new Error(`[New Kronos] Could not open the timecard for EID ${emplId}`);
  }
  if (!(await verifyTimecardEmployee(page, emplId)).ok) {
    throw new Error(`[New Kronos] Could not verify the timecard for EID ${emplId}`);
  }
  let lastDateWorked: string | null = null;
  let lastClockInDate: string | null = null;
  for (const window of splitTimecardDateRange(start, end).reverse()) {
    const range = { start: mmddyyyyToDate(window.startDate), end: mmddyyyyToDate(window.endDate) };
    await setDateRange(page, window.startDate, window.endDate);
    const timecard = await scanTimecardPeriod(page, range);
    if (!(await verifyTimecardEmployee(page, emplId)).ok) {
      throw new Error(`[New Kronos] EID ${emplId}: employee changed during the timecard scan`);
    }
    const latest = latestLoggedTimecardDay(timecard.dailyTotals, range);
    lastDateWorked ??= latest?.date ?? null;
    if (timecard.lastClockIn) {
      lastClockInDate ??= formatTimecardDate(timecard.lastClockIn.mon, timecard.lastClockIn.day, range);
    }
    if (latest) {
      await page.evaluate(async (scrollTop: number) => {
        for (const grid of document.querySelectorAll<HTMLElement>(".ui-grid-viewport")) {
          grid.scrollTop = scrollTop;
          grid.dispatchEvent(new Event("scroll", { bubbles: true }));
        }
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      }, latest.scrollTop);
      await scrollTimecardToDate(page, latest.date);
    }
    await capture();
    if (lastDateWorked && lastClockInDate) break;
  }
  return { lastDateWorked, lastClockInDate };
}

const MONTH_NAMES_FULL = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTH_NAMES_ABBR = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export interface ParsedDate {
  year: number;
  monthIndex: number;
  day: number;
}

export function parseMmddyyyy(dateStr: string): ParsedDate {
  const m = dateStr.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) throw new Error(`[New Kronos] malformed date "${dateStr}" (expected M/D/YYYY)`);
  const monthIndex = Number(m[1]) - 1;
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) {
    throw new Error(`[New Kronos] out-of-range date "${dateStr}"`);
  }
  const roundTrip = new Date(year, monthIndex, day);
  if (
    roundTrip.getFullYear() !== year ||
    roundTrip.getMonth() !== monthIndex ||
    roundTrip.getDate() !== day
  ) {
    throw new Error(`[New Kronos] invalid calendar date "${dateStr}"`);
  }
  return { year, monthIndex, day };
}

export function toIsoDate(dateStr: string): string {
  const { year, monthIndex, day } = parseMmddyyyy(dateStr);
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function normalizeRangeDateReadback(raw: string): string | null {
  const value = raw.trim();
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const us = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!iso && !us) return null;

  const year = Number(iso ? iso[1] : us![3]);
  const month = Number(iso ? iso[2] : us![1]);
  const day = Number(iso ? iso[3] : us![2]);

  const roundTrip = new Date(year, month - 1, day);
  if (
    roundTrip.getFullYear() !== year
    || roundTrip.getMonth() !== month - 1
    || roundTrip.getDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function mmddyyyyToDate(dateStr: string): Date {
  const { year, monthIndex, day } = parseMmddyyyy(dateStr);
  return new Date(year, monthIndex, day);
}

export function calendarDayLabelPattern(d: ParsedDate): RegExp {
  return new RegExp(`\\b${MONTH_NAMES_FULL[d.monthIndex]} ${d.day}, ${d.year}\\b`);
}

function monthOrdinal(year: number, monthIndex: number): number {
  return year * 12 + monthIndex;
}

export function parseCalendarHeaderOrdinal(headerText: string): number | null {
  const m = headerText.trim().match(/^([A-Za-z]{3,})\s+(\d{4})$/);
  if (!m) return null;
  const idx = MONTH_NAMES_ABBR.findIndex((a) => a.toLowerCase() === m[1].slice(0, 3).toLowerCase());
  if (idx < 0) return null;
  return monthOrdinal(Number(m[2]), idx);
}

async function dumpDatePickerStructure(page: Page, label: string): Promise<void> {
  if (process.env.DEBUG_SCREENSHOTS !== "1") return;
  try {
    const inventory = await page.evaluate(() => {
      const interesting = Array.from(
        document.querySelectorAll(
          "button, [role='button'], [role='gridcell'], [role='option'], "
            + "td, th, input, [aria-label], [class*='calendar'], [class*='datepicker'], "
            + "[class*='date-picker'], [class*='month'], [class*='day']",
        ),
      ).slice(0, 600);
      return interesting.map((el) => {
        const e = el as HTMLElement;
        return {
          tag: e.tagName.toLowerCase(),
          type: e.getAttribute("type"),
          role: e.getAttribute("role"),
          ariaLabel: e.getAttribute("aria-label"),
          ariaSelected: e.getAttribute("aria-selected"),
          ariaDisabled: e.getAttribute("aria-disabled"),
          title: e.getAttribute("title"),
          name: e.getAttribute("name"),
          id: e.id || null,
          className: typeof e.className === "string" ? e.className : null,
          text: (e.textContent || "").trim().slice(0, 40),
          value: (e as HTMLInputElement).value ?? null,
          dataset: { ...e.dataset },
        };
      });
    });
    mkdirSync(PATHS.screenshotDir, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const path = `${PATHS.screenshotDir}/wfd-date-picker-${label}-${ts}.json`;
    writeFileSync(path, JSON.stringify(inventory, null, 2), "utf8");
    log.step(`[New Kronos] date-picker DOM inventory: ${path} (${inventory.length} els)`);
    await debugScreenshot(page, `wfd-date-picker-${label}`, { fullPage: true });
  } catch (err) {
    log.warn(`[New Kronos] date-picker dump failed (best-effort): ${String(err)}`);
  }
}

async function readPeriodLabel(page: Page): Promise<string> {
  const raw = await timecard.payPeriodLabel(page).textContent({ timeout: 5_000 }).catch(() => null);
  return (raw ?? "").replace(/\s+/g, " ").trim();
}

async function navigateCalendarToMonth(page: Page, target: ParsedDate): Promise<void> {
  const want = monthOrdinal(target.year, target.monthIndex);
  for (let i = 0; i < 24; i++) {
    const headerText = ((await timecard.calendarMonthHeader(page).textContent()) ?? "").trim();
    const current = parseCalendarHeaderOrdinal(headerText);
    if (current === want) return;
    if (current === null) {
      if (i < 5) { await page.waitForTimeout(CALENDAR_SETTLE_MS); continue; }
      return;
    }
    const arrow = want < current
      ? timecard.calendarPrevMonth(page)
      : timecard.calendarNextMonth(page);
    await arrow.click({ timeout: 5_000 });
    await waitForCalendarHeaderChange(page, current);
  }
}

async function waitForCalendarHeaderChange(page: Page, fromOrdinal: number): Promise<void> {
  const deadline = Date.now() + CALENDAR_STEP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await page.waitForTimeout(CALENDAR_POLL_MS);
    const text = ((await timecard.calendarMonthHeader(page).textContent().catch(() => "")) ?? "").trim();
    const now = parseCalendarHeaderOrdinal(text);
    if (now !== null && now !== fromOrdinal) return;
  }
}

async function pickRangeDateViaCalendar(
  page: Page,
  input: Locator,
  target: ParsedDate,
): Promise<void> {
  await input.click({ timeout: 5_000 });
  await page.waitForTimeout(CALENDAR_BIND_MS);
  await navigateCalendarToMonth(page, target);
  await timecard
    .calendarDayCell(page, calendarDayLabelPattern(target))
    .first()
    .click({ timeout: 5_000 });
  await page.waitForTimeout(CALENDAR_SETTLE_MS);
}

async function setRangeDate(page: Page, input: Locator, dateStr: string, label: string): Promise<void> {
  const target = parseMmddyyyy(dateStr);
  const wantIso = toIsoDate(dateStr);
  const mode = await rangeInputMode(input);

  if (mode === "date") {
    try {
      await input.fill(wantIso, { timeout: 5_000 });
    } catch (ignored) { void ignored; }
    if (await rangeDateSettlesTo(input, wantIso)) return;
    log.warn(
      `[New Kronos] ${label} date fill did not stick (native mode) — picking ${dateStr} via the calendar grid`,
    );
  } else {
    log.step(`[New Kronos] ${label} date: setting ${dateStr} via the calendar grid (text-mode field)`);
  }

  await pickRangeDateViaCalendar(page, input, target);
  if (await rangeDateSettlesTo(input, wantIso)) return;

  const after = await input.inputValue().catch(() => "");
  throw new Error(
    `[New Kronos] Could not set ${label} date to ${dateStr} — the field reads `
    + `"${after || "<empty>"}" (normalized `
    + `"${normalizeRangeDateReadback(after) ?? "<unparseable>"}", wanted ${wantIso}; `
    + `input mode "${mode}"). Aborting before applying a wrong timecard window (WFP-00889).`,
  );
}

async function rangeInputMode(input: Locator): Promise<"date" | "text" | "unknown"> {
  const type = await input.getAttribute("type").catch(() => null);
  if (type === "date") return "date";
  if (type === "text") return "text";
  return "unknown";
}

async function rangeDateSettlesTo(input: Locator, wantIso: string): Promise<boolean> {
  const deadline = Date.now() + RANGE_READBACK_TIMEOUT_MS;
  for (;;) {
    const raw = await input.inputValue().catch(() => "");
    if (normalizeRangeDateReadback(raw) === wantIso) return true;
    if (Date.now() >= deadline) return false;
    await input.page().waitForTimeout(RANGE_READBACK_POLL_MS);
  }
}

export async function setDateRange(
  page: Page,
  startDate: string,
  endDate: string,
): Promise<void> {
  log.step(`[New Kronos] Setting date range: ${startDate} – ${endDate}`);

  const beforeLabel = await readPeriodLabel(page);

  await safeClick(timecard.payPeriodTriggerButton(page), {
    timeout: 10_000,
    label: "new kronos pay period trigger button",
  });
  await page.waitForTimeout(PICKER_OPEN_MS);

  await safeClick(timecard.selectRangeButton(page), {
    timeout: 5_000,
    label: "new kronos select range button",
  });
  await page.waitForTimeout(PICKER_RANGE_MS);

  await timecard
    .startDateInput(page)
    .waitFor({ state: "visible", timeout: 10_000 })
    .catch(() => {
    });

  await dumpDatePickerStructure(page, "open");

  await setRangeDate(page, timecard.startDateInput(page), startDate, "start");
  await setRangeDate(page, timecard.endDateInput(page), endDate, "end");

  if (!(await rangeDateSettlesTo(timecard.startDateInput(page), toIsoDate(startDate)))) {
    const drifted = await timecard.startDateInput(page).inputValue().catch(() => "");
    throw new Error(
      `[New Kronos] Start date drifted to "${drifted || "<empty>"}" after setting the end date `
      + `(wanted ${startDate}) — refusing to Apply a wrong timecard window (WFP-00889).`,
    );
  }

  await safeClick(timecard.applyButton(page), {
    timeout: 5_000,
    label: "new kronos date range apply button",
  });
  await page.waitForTimeout(PICKER_APPLY_MS);

  const afterLabel = await readPeriodLabel(page);
  if (!didPeriodLabelSwitch(beforeLabel, afterLabel)) {
    const detail = beforeLabel.trim()
      ? `did not update the displayed period (before="${beforeLabel}", after="${afterLabel}")`
      : `cannot be verified — the pre-Apply period label could not be read ` +
        `(before is blank, after="${afterLabel}")`;
    throw new Error(
      `[New Kronos] Date range Apply ${detail} for ${startDate}–${endDate} — ` +
      `refusing to read the timecard grid as though the new range is active`,
    );
  }

  log.step(`[New Kronos] Date range applied (now showing "${afterLabel}")`);
}

export async function closeEmployeeSearch(page: Page): Promise<void> {
  for (const root of [searchFrame(page), page] as SearchRoot[]) {
    try {
      const closeBtn = searchSelectors.closeButton(root);
      if (await clickIfPresent(closeBtn, { timeout: 2_000, label: "new kronos search sidebar close button" })) {
        log.step("[New Kronos] Search sidebar closed");
        return;
      }
    } catch (ignored) { void ignored; }
  }
}

export function peopleHeaderShowsEid(headerText: string, eid: string): boolean {
  return checkDisplayedIdentity(eid, headerText).ok;
}

async function scanPeopleHeaders(
  root: PeopleRoot,
  eid: string,
): Promise<{ matched: boolean; shownEid: string | null }> {
  const headers = people.loadedEmployeeName(root);
  const count = await headers.count().catch(() => 0);
  let shownEid: string | null = null;
  for (let i = 0; i < count; i++) {
    const cell = headers.nth(i);
    const title = (await cell.getAttribute("title").catch(() => null)) ?? "";
    const text = (await cell.textContent().catch(() => null)) ?? "";
    const combined = `${title} ${text}`;
    if (peopleHeaderShowsEid(combined, eid)) return { matched: true, shownEid: eid };
    const m = combined.match(/\b\d{8}\b/);
    if (m) shownEid = m[0];
  }
  return { matched: false, shownEid };
}

async function waitForPeopleEmployee(
  page: Page,
  eid: string,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const root = resolvePeopleRoot(page);
    if (root && (await scanPeopleHeaders(root, eid)).matched) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

export async function verifyPeopleEmployee(
  page: Page,
  eid: string,
): Promise<TimecardEmployeeCheck> {
  await closeEmployeeSearch(page);
  const root = resolvePeopleRoot(page);
  if (!root) return { ok: false, shownEid: null };
  const deadline = Date.now() + 8_000;
  let shownEid: string | null = null;
  while (Date.now() < deadline) {
    const scan = await scanPeopleHeaders(root, eid);
    if (scan.matched) return { ok: true, shownEid: eid };
    if (scan.shownEid) shownEid = scan.shownEid;
    await page.waitForTimeout(500);
  }
  return { ok: false, shownEid };
}

export async function clickGoToPeople(page: Page, eid: string): Promise<boolean> {
  log.step("[New Kronos] Clicking Go To → People...");

  const frame = searchFrame(page);
  const candidates = [
    goToMenu.goToButtonInFrame(frame).first(),
    goToMenu.goToButtonOnPage(page).first(),
  ];
  let gotoButton: Locator | null = null;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && !gotoButton) {
    for (const loc of candidates) {
      try {
        if ((await loc.isVisible()) && (await loc.isEnabled())) {
          gotoButton = loc;
          break;
        }
      } catch (ignored) { void ignored; }
    }
    if (!gotoButton) await page.waitForTimeout(500);
  }

  if (!gotoButton) {
    log.error(
      "[New Kronos] Go To button never became enabled — the employee selection " +
      "did not register (no slat selected), so the People page cannot be opened",
    );
    return false;
  }

  if (await waitForPeopleEmployee(page, eid, 3_000)) {
    log.success(
      `[New Kronos] People editor already open for EID ${eid} — slat selection refreshed the page`,
    );
    await closeEmployeeSearch(page);
    return true;
  }

  const peopleItem = goToMenu.peopleItem(page);
  await gotoButton.click({ timeout: 5_000 });

  const totalDeadline = Date.now() + 30_000;
  let reopened = false;
  while (Date.now() < totalDeadline) {
    try {
      await peopleItem
        .first()
        .waitFor({ state: "visible", timeout: reopened ? 6_000 : 5_000 });
    } catch {
      if (!reopened) {
        log.warn("[New Kronos] People option not visible yet — re-opening the Go To dropdown");
        reopened = true;
        try {
          await gotoButton.click({ timeout: 5_000 });
        } catch (ignored) { void ignored; }
        await page.waitForTimeout(500);
        continue;
      }
      if (await waitForPeopleEmployee(page, eid, 5_000)) {
        log.success(
          `[New Kronos] People editor switched to EID ${eid} without Go To → People menu item`,
        );
        await closeEmployeeSearch(page);
        return true;
      }
      break;
    }

    try {
      await safeClick(peopleItem.first(), {
        timeout: 5_000,
        label: "new kronos people menu item",
      });
    } catch {
      continue;
    }

    try {
      await loadingOverlay.overlay(page).waitFor({ state: "hidden", timeout: 5_000 });
    } catch (ignored) { void ignored; }

    if (await waitForPeopleEmployee(page, eid, 15_000)) {
      log.success(`[New Kronos] Navigated to People page for EID ${eid}`);
      await closeEmployeeSearch(page);
      return true;
    }

    log.warn(
      `[New Kronos] Go To → People clicked but the editor did not switch to EID ${eid} — retrying`,
    );
    try {
      await gotoButton.click({ timeout: 5_000 });
    } catch (ignored) { void ignored; }
    await page.waitForTimeout(500);
  }

  if (await waitForPeopleEmployee(page, eid, 3_000)) {
    log.success(`[New Kronos] People editor confirmed for EID ${eid} after menu retries`);
    await closeEmployeeSearch(page);
    return true;
  }

  log.error(
    `[New Kronos] Could not open the People editor for EID ${eid} ` +
    `(Go To → People menu or managePeople load did not show the searched employee)`,
  );
  return false;
}

export async function resetNewKronosToHome(page: Page): Promise<void> {
  log.step("[New Kronos] Returning to home dashboard before next employee...");
  await gotoWithRetry(page, NEW_KRONOS_URL, undefined, undefined, 30_000);
  await page.waitForTimeout(1_000);
}

export async function expandTimekeeperSection(page: Page): Promise<void> {
  log.step("[New Kronos] Expanding Timekeeper section...");

  const root = peopleFrame(page);
  const timekeeperHeader = people.timekeeperSection(root);
  try {
    await timekeeperHeader.waitFor({ state: "visible", timeout: 45_000 });

    const payRuleVisible = await people
      .payRuleColumnHeader(root)
      .isVisible()
      .catch(() => false);

    if (payRuleVisible) {
      log.step("[New Kronos] Timekeeper section already expanded");
      return;
    }

    await safeClick(timekeeperHeader, {
      timeout: 5_000,
      label: "new kronos timekeeper section header",
    });
    await people.payRuleColumnHeader(root).waitFor({ state: "visible", timeout: 15_000 });
    log.step("[New Kronos] Timekeeper section expanded");
  } catch (err) {
    throw new Error(
      `[New Kronos] Timekeeper section did not load on People page: ${String(err)}`,
      { cause: err },
    );
  }
}

const PAY_RULE_MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

function parseUsEffectiveDate(effectiveDate: string): {
  month: number;
  day: number;
  year: number;
  calendarTitle: string;
} {
  const [mm, dd, yyyy] = effectiveDate.split("/").map((part) => Number(part));
  if (!mm || !dd || !yyyy) {
    throw new Error(
      `[New Kronos] Invalid pay-rule effective date "${effectiveDate}" — expected MM/DD/YYYY`,
    );
  }
  return {
    month: mm,
    day: dd,
    year: yyyy,
    calendarTitle: `${PAY_RULE_MONTH_NAMES[mm - 1]} ${yyyy}`,
  };
}

function parseCalendarTitle(title: string): { month: number; year: number } | null {
  const match = title.trim().match(/^([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const monthIndex = PAY_RULE_MONTH_NAMES.findIndex(
    (name) => name.toLowerCase() === match[1].toLowerCase(),
  );
  if (monthIndex < 0) return null;
  return { month: monthIndex + 1, year: Number(match[2]) };
}

function effectiveDateCommittedInCell(cellText: string, effectiveDate: string): boolean {
  const { month, day, year } = parseUsEffectiveDate(effectiveDate);
  const re = new RegExp(`\\b0?${month}\\/0?${day}\\/${year}\\b`);
  return re.test(cellText.trim());
}

export function payRuleCodeCommittedInCell(cellText: string, payRuleCode: string): boolean {
  return cellText.trim().toLowerCase().includes(payRuleCode.trim().toLowerCase());
}

async function clickToReveal(
  trigger: Locator,
  target: Locator,
  opts: { label: string; attempts?: number; perAttemptMs?: number },
): Promise<void> {
  const { label, attempts = 3, perAttemptMs = 6_000 } = opts;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    await safeClick(trigger, { timeout: 10_000, label });
    try {
      await target.waitFor({ state: "visible", timeout: perAttemptMs });
      return;
    } catch {
      if (attempt < attempts) {
        log.warn(
          `[New Kronos] ${label}: target not visible after click (attempt ${attempt}/${attempts}) — retrying`,
        );
        continue;
      }
      throw new Error(
        `[New Kronos] ${label}: element did not appear after ${attempts} click attempts`,
      );
    }
  }
}

async function confirmPayRuleSelection(
  root: PeopleRoot,
  payRuleCode: string,
): Promise<void> {
  const resultRow = people.payRuleSearchResultRow(root, payRuleCode);
  const codeCell = people.payRuleCodeCell(root);
  const modal = people.payRuleSearchModal(root);

  const attempts = 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (await resultRow.isVisible().catch(() => false)) {
      await safeClick(resultRow, {
        timeout: 15_000,
        label: "new kronos pay rule search result row",
      });
      await people.payRuleSearchOk(root).evaluate((el) => (el as HTMLElement).click());
    }

    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const cellText = await codeCell.innerText().catch(() => "");
      if (payRuleCodeCommittedInCell(cellText, payRuleCode)) {
        await modal.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
        log.step(`[New Kronos] Pay rule ${payRuleCode} committed to grid`);
        return;
      }
      await root.waitForTimeout(250);
    }

    if (attempt < attempts) {
      log.warn(
        `[New Kronos] Pay rule ${payRuleCode} not committed after OK (attempt ${attempt}/${attempts}) — retrying`,
      );
    }
  }

  const finalCell = (await codeCell.innerText().catch(() => "")).trim();
  throw new Error(
    `[New Kronos] Pay rule ${payRuleCode} did not commit to the grid after ${attempts} OK attempts — ` +
    `cell="${finalCell || "(blank)"}". Aborting before Save so no empty/wrong pay rule is persisted.`,
  );
}

async function setPayRuleEffectiveDateViaCalendar(
  root: PeopleRoot,
  effectiveDate: string,
): Promise<void> {
  const { day, calendarTitle } = parseUsEffectiveDate(effectiveDate);

  await clickToReveal(
    people.effectiveDateCell(root),
    people.effectiveDateEditor(root),
    { label: "new kronos pay rule effective date cell" },
  );
  await clickToReveal(
    people.effectiveDateCalendarButton(root),
    people.payRuleDatePicker(root),
    { label: "new kronos pay rule effective date calendar icon" },
  );

  const titleLoc = people.payRuleDatePickerTitle(root);
  for (let attempt = 0; attempt < 24; attempt++) {
    const current = (await titleLoc.textContent())?.trim() ?? "";
    if (current === calendarTitle) break;

    const currentParts = parseCalendarTitle(current);
    const targetParts = parseCalendarTitle(calendarTitle);
    if (!currentParts || !targetParts) {
      throw new Error(`[New Kronos] Could not parse pay-rule calendar title "${current}"`);
    }

    const currentIndex = currentParts.year * 12 + currentParts.month;
    const targetIndex = targetParts.year * 12 + targetParts.month;
    if (currentIndex === targetIndex) break;

    if (currentIndex > targetIndex) {
      await safeClick(people.payRuleDatePickerPrevMonth(root), {
        timeout: 5_000,
        label: "new kronos pay rule calendar prev month",
      });
    } else {
      await safeClick(people.payRuleDatePickerNextMonth(root), {
        timeout: 5_000,
        label: "new kronos pay rule calendar next month",
      });
    }
  }

  const finalTitle = (await titleLoc.textContent())?.trim() ?? "";
  if (finalTitle !== calendarTitle) {
    throw new Error(
      `[New Kronos] Pay-rule calendar stuck on "${finalTitle}" — expected "${calendarTitle}"`,
    );
  }

  await safeClick(people.payRuleDatePickerDay(root, day), {
    timeout: 10_000,
    label: `new kronos pay rule effective date day ${day}`,
  });

  await people.effectiveDateInput(root).press("Enter");

  const commitDeadline = Date.now() + 5_000;
  while (Date.now() < commitDeadline) {
    const cellText = await people.effectiveDateCell(root).innerText();
    if (effectiveDateCommittedInCell(cellText, effectiveDate)) {
      log.step(`[New Kronos] Effective date committed to grid: ${cellText.trim()}`);
      return;
    }
    await root.waitForTimeout(200);
  }

  const cellText = (await people.effectiveDateCell(root).innerText()).trim();
  throw new Error(
    `[New Kronos] Effective date calendar pick did not commit to the pay-rule grid — ` +
    `expected ${effectiveDate}, cell="${cellText || "(blank)"}"`,
  );
}

export async function addPayRule(
  page: Page,
  payRuleCode: string,
  effectiveDate: string,
): Promise<void> {
  log.step(`[New Kronos] Adding pay rule: ${payRuleCode} effective ${effectiveDate}`);

  await closeEmployeeSearch(page);
  const root = peopleFrame(page);

  const emptyCell = people.payRuleEmptyCell(root);
  try {
    await safeClick(emptyCell, {
      timeout: 10_000,
      label: "new kronos pay rule empty cell",
    });
  } catch {
    log.step("[New Kronos] Empty cell not found — clicking '+' to add new pay rule row");
    await safeClick(people.payRuleAddButton(root), {
      timeout: 10_000,
      label: "new kronos pay rule add button",
    });
    await safeClick(people.payRuleEmptyCell(root), {
      timeout: 10_000,
      label: "new kronos pay rule empty cell (after add)",
    });
  }

  await people.payRuleDropdownList(root).waitFor({ state: "attached", timeout: 15_000 });
  await people.payRuleSearchOption(root).evaluate((el) => (el as HTMLElement).click());
  await people.payRuleSearchInput(root).waitFor({ state: "visible", timeout: 15_000 });

  await safeFill(people.payRuleSearchInput(root), payRuleCode, {
    timeout: 15_000,
    label: "new kronos pay rule search input",
  });

  const resultRow = people.payRuleSearchResultRow(root, payRuleCode);
  await resultRow.waitFor({ state: "visible", timeout: 15_000 });

  await confirmPayRuleSelection(root, payRuleCode);

  await setPayRuleEffectiveDateViaCalendar(root, effectiveDate);

  log.step(`[New Kronos] Pay rule ${payRuleCode} entered with effective date ${effectiveDate}`);
}

export async function savePersonRecord(page: Page): Promise<void> {
  log.step("[New Kronos] Saving person record...");

  const root = peopleFrame(page);
  const saveButton = people.saveButton(root);
  await safeClick(saveButton, {
    timeout: 5_000,
    label: "new kronos save button",
  });

  try {
    await loadingOverlay.overlay(page).waitFor({ state: "visible", timeout: 3_000 });
  } catch (ignored) { void ignored; }
  try {
    await loadingOverlay.overlay(page).waitFor({ state: "hidden", timeout: 15_000 });
  } catch (ignored) { void ignored; }

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const enabled = await saveButton.isEnabled().catch(() => null);
    if (enabled === false) {
      log.success("[New Kronos] Person record saved (Save button returned to disabled)");
      return;
    }
    await page.waitForTimeout(500);
  }
  throw new Error(
    "[New Kronos] Save button is still enabled 20s after clicking Save — the edits are " +
      "still pending (validation error or rejected save), so the pay rule was NOT persisted. " +
      "Refusing to report the person record as saved.",
  );
}
