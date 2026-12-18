import type { Page, FrameLocator } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { UCPATH_SMART_HR_URL } from "@hr-automation/services/config";
import { errorMessage } from "@hr-automation/domain/errors";
import { debugScreenshot } from "@hr-automation/browser/screenshot";
import { personSearch, hrTasks, smartHR } from "./selectors.js";
import { safeClick, safeFill } from "../common/index.js";

export { getContentFrame } from "./selectors.js";

const SMART_HR_URL = UCPATH_SMART_HR_URL;

export async function waitForPeopleSoftProcessing(
  frame: FrameLocator,
  timeoutMs = 10_000,
): Promise<void> {
  const processingSelector =
    "#processing, #WAIT_win0, .ps_box-processing, [id*='PROCESSING']";

  try {
    const probe = frame.locator(processingSelector).first();
    await probe.waitFor({ state: "visible", timeout: 2_000 });

    await probe.waitFor({ state: "hidden", timeout: timeoutMs });
  } catch (ignored) { void ignored; }
}

export async function collapseSidebar(
  page: Page,
  opts: { onlyIfExpanded?: boolean; quiet?: boolean } = {},
): Promise<void> {
  try {
    const navBtn = smartHR.sidebarNavigationToggle(page);
    if (!opts.onlyIfExpanded || await navBtn.getAttribute("aria-expanded") === "true") {
      await safeClick(navBtn, { timeout: 5_000, label: "ucpath sidebar navigation toggle" });
      await page.waitForTimeout(1_000);
      if (!opts.quiet) log.step("Sidebar collapsed");
    }
  } catch {
    if (!opts.quiet) log.step("Sidebar collapse failed (non-fatal) — may already be collapsed");
  }
}

export async function dismissPeopleSoftDialog(page: Page): Promise<boolean> {
  if (typeof page?.frames !== "function") return false;
  for (const f of page.frames()) {
    const clicked = await f.evaluate(() => {
      const btn = document.getElementById("#ICOK");
      if (btn) { btn.click(); return true; }
      return false;
    }).catch(() => false);
    if (clicked) return true;
  }
  return false;
}

export async function readPeopleSoftDialogText(page: Page): Promise<string> {
  if (typeof page?.frames !== "function") return "";
  for (const f of page.frames()) {
    const text = await f.evaluate(() => {
      if (!document.getElementById("#ICOK")) return "";
      for (const sel of ["[id^=ptModContainer]", "[id^=ptMod]", "[role=dialog]", ".ps-modal"]) {
        for (const el of Array.from(document.querySelectorAll(sel))) {
          const t = ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim();
          if (t && t.toUpperCase() !== "OK") return t.slice(0, 300);
        }
      }
      return "";
    }).catch(() => "");
    if (text) return text;
  }
  return "";
}

export async function isPeopleSoftDialogPresent(page: Page): Promise<boolean> {
  if (typeof page?.frames !== "function") return false;
  for (const f of page.frames()) {
    const present = await f
      .evaluate(() => document.getElementById("#ICOK") !== null)
      .catch(() => false);
    if (present) return true;
  }
  return false;
}

async function waitForPersonSearchButtonEnabled(
  page: Page,
  frame: FrameLocator,
  timeoutMs = 10_000,
): Promise<void> {
  const btn = personSearch.searchSubmitButton(frame);
  await btn
    .waitFor({ state: "visible", timeout: Math.min(timeoutMs, 10_000) })
    .catch(() => {});
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await btn.isEnabled().catch(() => false)) return;
    await page.waitForTimeout(300);
  }
  log.warn(
    "Person-search Search button still disabled after wait — clicking anyway (safeClick actionability is the backstop)",
  );
}

async function fireNationalIdLookupAndClearDialog(page: Page, frame: FrameLocator): Promise<void> {
  await safeClick(personSearch.ssnLookupButton(frame), {
    timeout: 10_000,
    label: "ucpath national id lookup button",
  });
  const mask = page.locator("#pt_modalMask, .ps_modalmask").first();
  for (let attempt = 0; attempt < 4; attempt++) {
    for (let i = 0; i < 10; i++) {
      if (await isPeopleSoftDialogPresent(page)) break;
      await page.waitForTimeout(300);
    }
    if (await dismissPeopleSoftDialog(page)) {
      await page.waitForTimeout(500);
    }
    const cleared = await mask
      .waitFor({ state: "hidden", timeout: 3_000 })
      .then(() => true)
      .catch(() => false);
    if (cleared) return;
  }
  log.warn(
    "Person-search: National Id lookup dialog/mask may still be up after retries — proceeding (safeClick actionability is the backstop)",
  );
}

export type PersonSearchSignal = "duplicate-dialog" | "results-grid" | "none";

export function classifyPersonSearchSignal(
  signal: PersonSearchSignal,
): { found: boolean; ambiguous: boolean } {
  if (signal === "results-grid") return { found: true, ambiguous: false };
  if (signal === "duplicate-dialog") return { found: false, ambiguous: false };
  return { found: false, ambiguous: true };
}

export function personSearchCriteriaSufficient(ssn: string, dob: string): boolean {
  return ssn.trim().length > 0 || dob.trim().length > 0;
}

async function raceNewHireVsRehireSignal(
  page: Page,
  frame: FrameLocator,
  opts: { timeoutMs?: number; pollMs?: number } = {},
): Promise<PersonSearchSignal> {
  const { timeoutMs = 15_000, pollMs = 500 } = opts;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const gridRows = await personSearch.resultEmplIdCells(frame).count().catch(() => 0);
    if (gridRows > 0) return "results-grid";
    if (await isPeopleSoftDialogPresent(page)) return "duplicate-dialog";
    await page.waitForTimeout(pollMs);
  }
  return "none";
}

export interface PersonSearchResult {
  found: boolean;
  matches?: Array<{ emplId: string; firstName: string; lastName: string }>;
}

export async function searchPerson(
  page: Page,
  ssn: string,
  firstName: string,
  lastName: string,
  dob: string,
): Promise<PersonSearchResult> {
  log.step("Navigating to HR Tasks for person search...");
  await page.goto(SMART_HR_URL, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

  await collapseSidebar(page, { onlyIfExpanded: true });

  const frame = page.frameLocator("#main_target_win0");

  log.step("Setting search type to Person...");
  await personSearch.searchTypeSelect(frame).selectOption("P", { timeout: 10_000 });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

  await safeFill(personSearch.parameterCodeInput(frame), "PERSON_SEARCH", {
    timeout: 10_000,
    label: "ucpath person search parameter code",
  });
  await safeClick(personSearch.loadFormButton(frame), {
    timeout: 10_000,
    label: "ucpath load person search form button",
  });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  log.step("Person search form loaded");

  await safeFill(personSearch.resultCodeInput(frame), "PERSON_RESULTS", {
    timeout: 10_000,
    label: "ucpath person search result code",
  });
  await safeFill(personSearch.ssnInput(frame), ssn, {
    timeout: 10_000,
    label: "ucpath person search ssn",
  });
  await safeFill(personSearch.firstNameInput(frame), firstName, {
    timeout: 10_000,
    label: "ucpath person search first name",
  });
  await safeFill(personSearch.lastNameInput(frame), lastName, {
    timeout: 10_000,
    label: "ucpath person search last name",
  });
  await safeFill(personSearch.dobInput(frame), dob, {
    timeout: 10_000,
    label: "ucpath person search dob",
  });
  log.step("Search criteria filled");

  if (!personSearchCriteriaSufficient(ssn, dob)) {
    await debugScreenshot(page, "debug-ps-insufficient-criteria", { fullPage: true });
    throw new Error(
      `Cannot check UCPath for a duplicate person: the record for `
      + `"${firstName} ${lastName}" has neither an SSN nor a Date of Birth, and `
      + `UCPath person search requires a National ID or Date of Birth. `
      + `Add a DOB or SSN to the CRM record and re-run.`,
    );
  }

  await fireNationalIdLookupAndClearDialog(page, frame);
  await waitForPersonSearchButtonEnabled(page, frame);

  log.step("Clicking Search...");
  await safeClick(personSearch.searchSubmitButton(frame), {
    timeout: 10_000,
    label: "ucpath person search submit button",
  });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  await debugScreenshot(page, "debug-ps-after-search", { fullPage: true });

  const signal = await raceNewHireVsRehireSignal(page, frame, { timeoutMs: 15_000 });
  log.step(`Person-search outcome signal: ${signal}`);
  const decision = classifyPersonSearchSignal(signal);
  const found = decision.found;

  if (decision.ambiguous) {
    await debugScreenshot(page, "debug-ps-ambiguous-outcome", { fullPage: true });
    throw new Error(
      `Cannot determine new-hire-vs-rehire for "${firstName} ${lastName}" in UCPath `
      + `person search: neither the results grid nor the "no matching person" dialog `
      + `appeared within the search window. Proceeding on a guess risks creating a `
      + `DUPLICATE PERSON record. Re-run the search or verify manually in UCPath.`,
    );
  } else if (signal === "duplicate-dialog") {
    await dismissPeopleSoftDialog(page);
    await page.waitForTimeout(1_000);
  }
  await debugScreenshot(page, "debug-ps-search-result", { fullPage: true });

  if (!found) {
    log.step("No duplicate found — person is a new hire");
    return { found: false };
  }

  log.step("Duplicate person found in UCPath!");
  let rows: Array<{ emplId: string; firstName: string; lastName: string }>;
  try {
    rows = await personSearch.resultEmplIdCells(frame).evaluateAll((els) =>
      els.map((el) => {
        const rowIdx = el.id.split("$")[1] ?? "";
        const doc = el.ownerDocument;
        return {
          emplId: el.textContent?.trim() ?? "",
          firstName: doc.getElementById(`HTML2$${rowIdx}`)?.textContent?.trim() ?? "",
          lastName: doc.getElementById(`HTML4$${rowIdx}`)?.textContent?.trim() ?? "",
        };
      }),
    );
  } catch (err) {
    throw new Error(
      `UCPath person search: results grid rendered for "${firstName} ${lastName}" but the match could not be read `
      + `(${errorMessage(err)}). The person IS in UCPath — re-run to get the Empl ID.`,
      { cause: err },
    );
  }
  const validRows = rows.filter((r) => /^\d{5,}$/.test(r.emplId));
  if (validRows.length === 0) {
    throw new Error(
      `UCPath person search: results grid rendered for "${firstName} ${lastName}" but no row carried a readable `
      + `Empl ID (read ${rows.length} row(s)). The person IS in UCPath — the grid layout likely changed.`,
    );
  }
  return { found: true, matches: validRows };
}

export async function navigateToSmartHR(page: Page): Promise<void> {
  log.step("Navigating to Smart HR Transactions...");

  try {
    log.step("Trying direct URL navigation...");
    await page.goto(SMART_HR_URL, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    await page.waitForLoadState("networkidle", { timeout: 30_000 });
    log.success("Smart HR Transactions page loaded via direct URL");
    return;
  } catch (err) {
    log.step(`Direct URL navigation failed: ${errorMessage(err)}`);
    log.step("Falling back to menu navigation...");
  }

  log.step("Clicking HR Tasks tile...");
  await safeClick(hrTasks.tile(page).first(), { timeout: 15_000, label: "ucpath hr tasks tile" });
  await page.waitForLoadState("networkidle", { timeout: 15_000 });

  log.step("Clicking Smart HR Templates...");
  await safeClick(hrTasks.smartHRTemplatesLink(page), {
    timeout: 15_000,
    label: "ucpath smart hr templates menu link",
  });
  await page.waitForLoadState("networkidle", { timeout: 15_000 });

  log.step("Clicking Smart HR Transactions...");
  await safeClick(hrTasks.smartHRTransactionsLink(page), {
    timeout: 15_000,
    label: "ucpath smart hr transactions menu link",
  });
  await page.waitForLoadState("networkidle", { timeout: 15_000 });

  log.success("Smart HR Transactions page loaded via menu navigation");
}
