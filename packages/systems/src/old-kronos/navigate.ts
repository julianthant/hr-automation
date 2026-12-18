import type { Page, Frame } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { UKGError } from "./types.js";
import { debugScreenshot } from "@hr-automation/browser/screenshot";
import { loginToUKG } from "../auth/login.js";
import { UKG_URL } from "@hr-automation/services/config";
import {
  ssoProbe,
  employeeGrid,
  modalDismiss,
  dateRange,
  goToMenu,
  timecard,
  workspace,
} from "./selectors.js";
import { clickIfPresent, safeClick, safeFill } from "../common/index.js";
import {
  formatTimecardDate,
  runTimecardCheck,
  didPeriodLabelSwitch,
  type TimecardDateRange,
  type TimecardDriver,
  type VisibleTimecardMonthDays,
} from "@hr-automation/services/timecard";

export function parseOldKronosVisibleDateTexts(
  texts: string[],
): VisibleTimecardMonthDays | null {
  const dates = texts
    .map((text) => text.trim().match(/^[A-Z][a-z]{2}\s+(\d+)\/(\d+)$/))
    .filter((match): match is RegExpMatchArray => match !== null)
    .map((match) => ({ month: Number(match[1]), day: Number(match[2]) }));
  if (dates.length === 0) return null;
  return { first: dates[0], last: dates[dates.length - 1] };
}

async function readOldKronosFrameDateTexts(frame: Frame): Promise<string[]> {
  return frame.evaluate(() =>
    Array.from(document.querySelectorAll("[role='row']"))
      .map((row) => {
        const cells = row.querySelectorAll("[role='gridcell']");
        return cells.length >= 10 ? cells[2]?.textContent?.trim() || "" : "";
      }),
  );
}

export async function dismissModal(page: Page, iframe: Frame): Promise<void> {
  await page.waitForTimeout(300);

  const okBtn = modalDismiss.okButton(iframe);
  if (await clickIfPresent(okBtn, { timeout: 1_500, label: "old kronos modal ok button" })) {
    log.step("Dismissed modal (OK)");
    await page.waitForTimeout(500);
  }

  const closeBtn = modalDismiss.closeButton(iframe);
  if (await clickIfPresent(closeBtn, { timeout: 1_500, label: "old kronos modal close button" })) {
    log.step("Dismissed modal (Close)");
    await page.waitForTimeout(500);
  }
}

async function waitForAnyUkgFrame(page: Page, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hasFrame = page
      .frames()
      .some((f) => f.name().startsWith("widgetFrame") || f.url().toLowerCase().includes("genies"));
    if (hasFrame) return;
    await page.waitForTimeout(300);
  }
}

async function reloadOnNetworkError(page: Page, frame: Frame, label: string): Promise<boolean> {
  const hasNetworkError = await employeeGrid.networkChangeError(frame).count().catch(() => 0);
  if (hasNetworkError === 0) return false;
  log.step(`Network change detected in ${label} — reloading page...`);
  await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
  await waitForAnyUkgFrame(page, 10_000);
  return true;
}

export async function getGeniesIframe(page: Page): Promise<Frame> {
  for (let attempt = 0; attempt < 15; attempt++) {
    const ssoField = await ssoProbe.ssoField(page).count().catch(() => 0);
    if (ssoField > 0) {
      log.step("SSO login page detected — re-authenticating to UKG...");
      const reAuthOk = await loginToUKG(page);
      if (!reAuthOk) throw new UKGError("Re-authentication to UKG failed", "getGeniesIframe");
      log.success("UKG re-authenticated after session expiry");
      await waitForAnyUkgFrame(page, 10_000);
      continue;
    }

    const iframe = page.frame({ name: "widgetFrame804" });
    if (iframe) {
      if (await reloadOnNetworkError(page, iframe, "iframe")) continue;
      return iframe;
    }

    for (const f of page.frames()) {
      if (f.url().toLowerCase().includes("genies")) return f;
    }

    for (const f of page.frames()) {
      if (f.name().startsWith("widgetFrame")) {
        if (await reloadOnNetworkError(page, f, "widget frame")) break;
        log.step(`Found widget frame: ${f.name()} -> ${f.url().slice(0, 80)}`);
        return f;
      }
    }

    if (attempt === 0) {
      log.step("Waiting for Genies iframe to load...");
    }
    await page.waitForTimeout(1_000);
  }

  log.step("Reloading page and retrying (final attempt)...");
  await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
  await waitForAnyUkgFrame(page, 30_000);

  const iframe = page.frame({ name: "widgetFrame804" });
  if (iframe) return iframe;

  for (const f of page.frames()) {
    if (f.name().startsWith("widgetFrame")) return f;
  }

  throw new UKGError("Cannot find Genies iframe after reload", "getGeniesIframe");
}

export async function setDateRange(
  page: Page,
  iframe: Frame,
  startDate: string,
  endDate: string,
): Promise<void> {
  log.step("Setting date range...");

  const calBtn = dateRange.calendarButton(iframe);
  await safeClick(calBtn.first(), { label: "old kronos date range calendar button" });
  await page.waitForTimeout(1_500);
  await debugScreenshot(page, "ukg-date-01-popup");

  const dateInputs = dateRange.dateInputs(iframe);
  const count = await dateInputs.count();
  log.step(`Found ${count} date inputs in dialog`);

  if (count < 2) {
    await debugScreenshot(page, "ukg-date-ERROR");
    throw new UKGError(
      `Could not find date input fields in the date-range dialog (expected 2, found ${count}) — date range ${startDate} to ${endDate} was NOT set`,
      "setDateRange",
    );
  }

  const toDigits = (dateStr: string): string => {
    const parts = dateStr.split("/");
    if (parts.length !== 3) {
      throw new Error(
        `toDigits: expected MM/DD/YYYY, got ${JSON.stringify(dateStr)}`,
      );
    }
    const [m, d, y] = parts;
    if (!m || !d || !y) {
      throw new Error(
        `toDigits: expected non-empty MM/DD/YYYY parts, got ${JSON.stringify(dateStr)}`,
      );
    }
    return m.padStart(2, "0") + d.padStart(2, "0") + y;
  };
  const dates = [
    { index: 0, digits: toDigits(startDate) },
    { index: 1, digits: toDigits(endDate) },
  ];

  for (const { index, digits } of dates) {
    const inp = dateInputs.nth(index);
    await inp.click({ clickCount: 3, force: true });
    await page.waitForTimeout(200);
    await inp.press("Delete");
    await page.waitForTimeout(200);
    await inp.press("Home");
    await page.waitForTimeout(200);
    for (const char of digits) {
      await inp.press(char);
      await page.waitForTimeout(80);
    }
    await page.waitForTimeout(200);
  }

  const startVal = await dateInputs.nth(0).inputValue();
  const endVal = await dateInputs.nth(1).inputValue();
  log.step(`Start: ${startVal}, End: ${endVal}`);

  const expectedStartDigits = toDigits(startDate);
  const expectedEndDigits = toDigits(endDate);
  const startValDigits = startVal.replace(/\D/g, "");
  const endValDigits = endVal.replace(/\D/g, "");
  if (startValDigits !== expectedStartDigits || endValDigits !== expectedEndDigits) {
    throw new UKGError(
      `Date range readback mismatch: expected start=${startDate} end=${endDate}, but dialog shows start="${startVal}" end="${endVal}"`,
      "setDateRange",
    );
  }

  await safeClick(dateRange.applyButton(iframe).first(), {
    label: "old kronos date range apply button",
  });
  await page.waitForTimeout(2_500);
  log.step("Date range applied");
  await dismissModal(page, iframe);
}

export async function searchEmployee(
  page: Page,
  iframe: Frame,
  employeeId: string,
): Promise<void> {
  log.step(`Searching for employee ${employeeId}...`);
  await dismissModal(page, iframe);

  const searchInput = employeeGrid.quickFindInput(iframe);
  await safeClick(searchInput, { label: "old kronos quick find input" });
  await safeFill(searchInput, employeeId, { label: "old kronos quick find input" });
  await page.waitForTimeout(300);
  await safeClick(employeeGrid.quickFindSubmitButton(iframe), {
    label: "old kronos quick find submit button",
  });
  await page.waitForTimeout(3_000);
  await dismissModal(page, iframe);
}

export async function getEmployeeName(
  iframe: Frame,
  employeeId: string,
): Promise<string | null> {
  const firstRow = employeeGrid.firstRow(iframe);
  if (await firstRow.count() > 0) {
    const rowText = (await firstRow.innerText()).trim();
    log.step(`Row text: ${rowText}`);
    const parts = rowText
      .replace(/\t/g, "\n")
      .split("\n")
      .map((p) => p.trim())
      .filter(Boolean);
    for (const part of parts) {
      if (part !== employeeId && /[a-zA-Z]/.test(part)) {
        return part;
      }
    }
  }
  return null;
}

export async function clickEmployeeRow(
  page: Page,
  iframe: Frame,
  employeeId: string,
): Promise<string | null | false> {
  log.step("Clicking on employee row...");

  const firstRow = employeeGrid.firstRow(iframe);
  const empName = await getEmployeeName(iframe, employeeId);
  if (await clickIfPresent(firstRow, { label: "old kronos first employee row" })) {
    await page.waitForTimeout(2_000);
    log.step(`Row selected. Employee name: ${empName}`);
    return empName;
  }

  const gridRows = employeeGrid.allRowsByRole(iframe);
  const rowCount = await gridRows.count();
  for (let i = 0; i < rowCount; i++) {
    const text = (await gridRows.nth(i).innerText()).trim();
    if (text.includes(employeeId)) {
      await safeClick(gridRows.nth(i), { label: "old kronos employee grid row" });
      await page.waitForTimeout(2_000);
      return text.includes("\t") ? text.split("\t")[0].trim() : null;
    }
  }

  const cell = employeeGrid.cellByEmployeeId(iframe, employeeId);
  if (await clickIfPresent(cell, { label: "old kronos employee id cell" })) {
    await page.waitForTimeout(2_000);
    return null;
  }

  log.error(`Could not find row for ${employeeId}`);
  return false;
}

export async function clickGoToReports(
  page: Page,
  iframe: Frame,
): Promise<boolean> {
  log.step("Clicking Go To...");

  const gotoEl = goToMenu.goToTrigger(iframe);
  if (await clickIfPresent(gotoEl, { label: "old kronos go to trigger" })) {
    await page.waitForTimeout(1_500);
    const reportsItem = goToMenu.reportsItem(iframe);
    if (await clickIfPresent(reportsItem, { label: "old kronos reports menu item" })) {
      await page.waitForTimeout(2_000);
      log.step("Navigated to Reports");
      return true;
    }
  }

  const dropdowns = goToMenu.dropdownToggles(iframe);
  const dropdownCount = await dropdowns.count();
  for (let i = 0; i < dropdownCount; i++) {
    try {
      const parentText: string = await dropdowns.nth(i).evaluate(
        (el) => (el as HTMLElement).parentElement?.innerText?.trim() ?? "",
      );
      if (parentText.toLowerCase().includes("go to")) {
        await safeClick(dropdowns.nth(i), { label: "old kronos go to dropdown toggle" });
        await page.waitForTimeout(1_500);
        await safeClick(goToMenu.reportsItem(iframe), {
          label: "old kronos reports menu item fallback",
        });
        await page.waitForTimeout(2_000);
        return true;
      }
    } catch (ignored) { void ignored; }
  }

  const sidebarReports = goToMenu.sidebarReports(page);
  if (await clickIfPresent(sidebarReports, { label: "old kronos sidebar reports link" })) {
    await page.waitForTimeout(2_000);
    return true;
  }

  log.error("Could not find Go To -> Reports");
  return false;
}

export async function clickGoToTimecard(
  page: Page,
  iframe: Frame,
): Promise<boolean> {
  log.step("[Old Kronos] Clicking Go To → Timecards...");

  const gotoEl = goToMenu.goToTrigger(iframe);
  if (await clickIfPresent(gotoEl, { label: "old kronos go to timecard trigger" })) {
    await page.waitForTimeout(1_500);

    const timecardItem = goToMenu.timecardsItem(iframe);
    if (await clickIfPresent(timecardItem, { label: "old kronos timecards menu item" })) {
      await page.waitForTimeout(2_000);
      log.success("[Old Kronos] Navigated to Timecards");
      return true;
    }
  }

  log.error("[Old Kronos] Could not find Go To → Timecards");
  return false;
}

export async function switchToPreviousPayPeriod(
  page: Page,
): Promise<boolean> {
  log.step("[Old Kronos] Switching to previous pay period...");

  for (const f of page.frames()) {
    if (!parseOldKronosVisibleDateTexts(await readOldKronosFrameDateTexts(f))) continue;

    const beforeLabel = await timecard.periodSelectorInput(f).inputValue().catch(() => "");

    const clicked = await timecard.periodSelectorInput(f).evaluate((input: HTMLInputElement) => {
      input.click();
      return true;
    }).catch(() => false);

    if (!clicked) continue;

    log.step(`[Old Kronos] Opened period dropdown in frame: ${f.name()}`);
    await page.waitForTimeout(2_000);

    const prevLink = timecard.previousPayPeriodLink(f);
    if (await clickIfPresent(prevLink, { timeout: 5_000, label: "old kronos previous pay period link" })) {
      await prevLink.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});

      const afterLabel = await timecard.periodSelectorInput(f).inputValue().catch(() => "");
      if (!didPeriodLabelSwitch(beforeLabel, afterLabel)) {
        const detail = beforeLabel.trim()
          ? `the displayed period did not change (before="${beforeLabel}", after="${afterLabel}")`
          : `the pre-switch period label could not be read (before is blank, after="${afterLabel}") — ` +
            `with no baseline the switch cannot be verified`;
        throw new UKGError(
          `Previous Pay Period link closed but ${detail} — refusing to read the grid ` +
          `as though the switch to Previous Pay Period landed`,
          "switchToPreviousPayPeriod",
        );
      }

      log.step(`[Old Kronos] Switched to Previous Pay Period (now showing "${afterLabel}")`);
      return true;
    }
  }

  log.error("[Old Kronos] Could not find period dropdown");
  return false;
}

export async function getTimecardLastDate(
  page: Page,
  range: TimecardDateRange,
): Promise<string | null> {
  log.step("[Old Kronos] Checking timecard for time entries...");

  for (const f of page.frames()) {
    const result = await f
      .evaluate(() => {
        let lastParsed: { month: number; day: number } | null = null;
        const rows = document.querySelectorAll("[role='row']");

        for (const row of rows) {
          const cells = row.querySelectorAll("[role='gridcell']");
          if (cells.length < 10) continue;

          const dateText = (cells[2]?.textContent ?? "").trim();
          if (!/^[A-Z][a-z]{2}\s+\d+\/\d+$/.test(dateText)) continue;

          const inVal = (cells[4]?.textContent ?? "").trim();
          const outVal = (cells[5]?.textContent ?? "").trim();

          if (inVal || outVal) {
            const match = dateText.match(/(\d+)\/(\d+)/);
            if (match) {
              lastParsed = {
                month: parseInt(match[1], 10),
                day: parseInt(match[2], 10),
              };
            }
          }
        }

        return lastParsed;
      })
      .catch(() => null);

    if (result) {
      const formatted = formatTimecardDate(result.month, result.day, range);
      log.step(
        `[Old Kronos] Latest timecard date with In/Out: ${formatted} (frame: ${f.name()})`,
      );
      return formatted;
    }
  }

  log.step("[Old Kronos] No In/Out entries found in current pay period");
  return null;
}

export async function getVisibleTimecardMonthDays(
  page: Page,
): Promise<VisibleTimecardMonthDays> {
  for (const f of page.frames()) {
    const visible = parseOldKronosVisibleDateTexts(await readOldKronosFrameDateTexts(f));
    if (visible) return visible;
  }
  throw new UKGError(
    "Could not locate the verified timecard period frame while reading visible dates",
    "getVisibleTimecardMonthDays",
  );
}

export async function scrollTimecardToDate(page: Page, targetDate: string): Promise<void> {
  const match = targetDate.match(/^(\d{2})\/(\d{2})\/\d{4}$/);
  if (!match) return;
  const md = `${parseInt(match[1], 10)}/${parseInt(match[2], 10)}`;

  let scrolled = false;
  for (const f of page.frames()) {
    const ok = await f
      .evaluate((wantMd: string) => {
        const rows = document.querySelectorAll("[role='row']");
        for (const row of rows) {
          const cells = row.querySelectorAll("[role='gridcell']");
          if (cells.length < 10) continue;
          const dateText = (cells[2]?.textContent ?? "").trim();
          if (!/^[A-Z][a-z]{2}\s+\d+\/\d+$/.test(dateText)) continue;
          if (dateText.includes(` ${wantMd}`) || dateText.endsWith(wantMd)) {
            (row as HTMLElement).scrollIntoView({
              block: "center",
              behavior: "instant" as ScrollBehavior,
            });
            return true;
          }
        }
        return false;
      }, md)
      .catch(() => false);
    if (ok) {
      scrolled = true;
      log.step(`[Old Kronos] Scrolled timecard to ${targetDate} centered in view (frame: ${f.name()})`);
      break;
    }
  }

  if (!scrolled) {
    log.warn(`[Old Kronos] Could not locate ${targetDate} row in timecard — screenshot scroll unchanged`);
  }
  await page.waitForTimeout(500);
}

export async function checkTimecardDates(
  page: Page,
  iframe: Frame,
): Promise<string | null> {
  const driver: TimecardDriver = {
    goToTimecard: (p) => clickGoToTimecard(p, iframe),
    afterGoTo: async (p) => {
      await dismissModal(p, iframe);
      await debugScreenshot(p, "ukg-timecard-01-current");
    },
    switchPeriod: (p) => switchToPreviousPayPeriod(p),
    afterSwitch: async (p) => {
      await dismissModal(p, iframe);
      await debugScreenshot(p, "ukg-timecard-02-previous");
    },
    readVisibleMonthDays: (p) => getVisibleTimecardMonthDays(p),
    readLastDate: (p, range) => getTimecardLastDate(p, range),
  };
  return runTimecardCheck(page, driver);
}

export async function goBackToMain(page: Page): Promise<void> {
  log.step("Going back to Manage My Department...");

  const tab = workspace.manageDeptTab(page);
  if (await clickIfPresent(tab, { label: "old kronos manage department tab" })) {
    await page.waitForTimeout(1_500);
    return;
  }

  const liTab = workspace.manageDeptLi(page);
  if (await clickIfPresent(liTab, { label: "old kronos manage department li tab" })) {
    await page.waitForTimeout(1_500);
    return;
  }

  await page.goto(UKG_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(3_000);
}
