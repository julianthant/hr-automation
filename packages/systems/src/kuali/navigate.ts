import { parseKualiSeparationTask, parseSeparationJobCode } from "@hr-automation/domain/separation-job";
import type { Locator, Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { gotoWithRetry } from "@hr-automation/browser/launch";
import {
  actionList,
  separationForm,
  timekeeperTasks,
  finalTransactions,
  transactionResults,
  save,
} from "./selectors.js";
import { safeClick, safeFill } from "../common/index.js";

const KUALI_SPACE_URL = "https://ucsd.kualibuild.com/build/space/5e47518b90adda9474c14adb";

export async function fillWithVerify(
  locator: Locator,
  value: string,
  label: string,
): Promise<void> {
  await safeFill(locator, value, { timeout: 5_000, label })
  const actual = await locator.inputValue()
  if (actual === value) return
  log.warn(`[Kuali] ${label} fill silently dropped — retrying with type()`)
  await locator.clear()
  await locator.pressSequentially(value, { delay: 30 })
  const after = await locator.inputValue()
  if (after !== value) {
    throw new Error(
      `[Kuali] ${label} fill failed after type() retry: expected="${value}" got="${after}"`,
    )
  }
}

export async function openActionList(page: Page): Promise<void> {
  log.step("Navigating to Kuali Build...");
  await gotoWithRetry(
    page,
    KUALI_SPACE_URL,
    actionList.menuItem(page),
  );
  await actionList.menuItem(page).waitFor({ state: "visible", timeout: 8_000 });

  log.step("Clicking Action List...");
  await safeClick(actionList.menuItem(page), {
    timeout: 15_000,
    label: "kuali action list menu item",
  });
  await actionList.searchInput(page).waitFor({ state: "visible", timeout: 8_000 });
  log.success("Action List loaded");
}

export async function listActionListSeparations(page: Page): Promise<string[]> {
  log.step("Enumerating pending documents in the Kuali Action List...");

  const links = actionList.docLinks(page);
  const count = await links
    .first()
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => links.count())
    .catch(() => 0);

  if (count === 0) {
    log.step("Action List has no pending documents");
    return [];
  }

  const rawNames = await links.allTextContents();
  const docNumbers = Array.from(
    new Set(
      rawNames
        .map((name) => name.trim())
        .filter((name) => /^\d+$/.test(name)),
    ),
  );

  log.success(`Found ${docNumbers.length} pending document(s) in the Action List`);
  return docNumbers;
}

export async function clickDocument(page: Page, docNumber: string): Promise<string> {
  log.step(`Searching for document #${docNumber}...`);

  await safeFill(actionList.searchInput(page), docNumber, {
    timeout: 10_000,
    label: "kuali action list search",
  });
  await safeClick(actionList.searchGoButton(page), {
    timeout: 10_000,
    label: "kuali action list search GO",
  });
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
  const docLink = actionList.docLink(page, docNumber);
  await docLink.first().waitFor({ state: "visible", timeout: 3_000 }).catch(() => {});
  if ((await docLink.count()) === 0) {
    throw new Error(`Document #${docNumber} not found in Action List`);
  }

  log.step(`Found document #${docNumber}, clicking...`);
  await safeClick(docLink.first(), { timeout: 10_000, label: "kuali document link" });
  await separationForm.employeeName(page).waitFor({ state: "visible", timeout: 8_000 }).catch(() => {});

  const url = page.url();
  log.success(`Document #${docNumber} opened: ${url}`);
  return url;
}

export interface KualiSeparationData {
  employeeName: string;
  eid: string;
  lastDayWorked: string;
  separationDate: string;
  terminationType: string;
  location: string;
  additionalComments?: string;
  jobCodeHint?: string;
  currentTask?: 1 | 2;
  completedTask1Transaction?: string;
}

export async function extractSeparationData(page: Page): Promise<KualiSeparationData> {
  log.step("Extracting separation data from Kuali form...");
  const actionText = await separationForm.actionDialog(page).innerText();
  const currentTask = parseKualiSeparationTask(actionText);
  const completedTask1Transaction = currentTask === 2
    ? actionText.match(/Transaction Number:\s*(T\d+)\b/)?.[1]
    : undefined;
  if (currentTask === 2 && !completedTask1Transaction) {
    throw new Error("Kuali is at Task 2 but its completed Task 1 transaction number is missing; no fields were changed");
  }
  const additionalComments = (await separationForm.additionalComments(page).inputValue()).trim();
  const title = separationForm.studentTitle(page);
  const studentTitle = await title.count() === 0 ? "" : await title.evaluate((el) => {
    const select = el as HTMLSelectElement;
    if (!select.options[select.selectedIndex]) throw new Error("Kuali Student Title Code has no selected option");
    return select.options[select.selectedIndex].text;
  });
  const jobCodeHint = parseSeparationJobCode(additionalComments, studentTitle);

  const employeeName = (await separationForm.employeeName(page).inputValue({ timeout: 5_000 })).trim();
  log.step(`  Employee Name: ${employeeName}`);

  const eid = (await separationForm.eid(page).inputValue({ timeout: 5_000 })).trim();
  log.step(`  EID: ${eid}`);

  const lastDayWorked = (await separationForm.lastDayWorked(page).inputValue({ timeout: 5_000 })).trim();
  log.step(`  Last Day Worked: ${lastDayWorked}`);

  const separationDate = (await separationForm.separationDate(page).inputValue({ timeout: 5_000 })).trim();
  log.step(`  Separation Date: ${separationDate}`);

  const termCombo = separationForm.terminationType(page);
  const terminationType = (await termCombo.evaluate((el) => {
    const select = el as HTMLSelectElement;
    const text = select.options[select.selectedIndex]?.text;
    if (text === undefined) {
      throw new Error(
        `[Kuali] Type of Termination select has no option text at selectedIndex=${select.selectedIndex} (raw value="${select.value}") — refusing to guess`,
      );
    }
    return text;
  })).trim();
  log.step(`  Type of Termination: ${terminationType}`);

  let location = "";
  try {
    location = (await separationForm.location(page).inputValue({ timeout: 3_000 })).trim();
    log.step(`  Location: ${location}`);
  } catch {
    log.step("  Location: (not found)");
  }

  log.success("Separation data extracted");
  return { employeeName, eid, lastDayWorked, separationDate, terminationType, location, additionalComments, jobCodeHint, currentTask, completedTask1Transaction };
}

const INVOLUNTARY_TYPES = [
  "Never Started Employment",
  "Graduated/No longer a Student",
  "Appointment Expired",
];

export function isVoluntaryTermination(terminationType: string): boolean {
  return !INVOLUNTARY_TYPES.includes(terminationType);
}

export function mapTerminationToUCPathReason(terminationType: string): string {
  if (terminationType.toLowerCase().includes("graduated")) {
    const result = "No Longer Student";
    log.step(`Reason code: Kuali type "${terminationType}" → UCPath reason "${result}"`);
    return result;
  }
  log.step(`Reason code: Kuali type "${terminationType}" → UCPath reason "${terminationType}" (no mapping)`);
  return terminationType;
}

export async function fillTimekeeperTasks(
  page: Page,
  timekeeperName: string,
): Promise<void> {
  log.step("Filling Timekeeper Tasks...");

  log.step("  Checking Request Acknowledged...");
  const checkbox = timekeeperTasks.requestAcknowledgedCheckbox(page);
  if (!(await checkbox.isChecked())) {
    await checkbox.check({ timeout: 5_000 });
  }
  log.step("  Request Acknowledged checked");

  log.step(`  Filling Timekeeper Name: ${timekeeperName}`);
  await safeFill(timekeeperTasks.timekeeperName(page), timekeeperName, {
    timeout: 5_000,
    label: "kuali timekeeper name",
  });

  log.success("Timekeeper Tasks filled");
}

function normDept(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function departmentOptionName(opt: string): string {
  return normDept(opt.replace(/^\s*\d+\s*-\s*/, ""));
}

function departmentOptionCode(opt: string): string {
  return opt.match(/^\s*(\d+)\s*-/)?.[1] ?? "";
}

function deptCodesMatch(a: string, b: string): boolean {
  const ta = a.trim();
  const tb = b.trim();
  if (!ta || !tb) return false;
  if (ta === tb) return true;
  const na = Number(ta);
  const nb = Number(tb);
  return Number.isInteger(na) && Number.isInteger(nb) && na === nb;
}

export function pickDepartmentOptionIndex(
  options: string[],
  department: string,
  deptId?: string,
): number {
  const code = (deptId ?? "").trim();
  if (code) {
    const tier0 = options.findIndex((opt) => deptCodesMatch(departmentOptionCode(opt), code));
    if (tier0 >= 0) return tier0;
  }

  const needle = normDept(department);
  if (!needle) return -1;

  const tier1 = options.findIndex((opt) => {
    const norm = normDept(opt);
    return norm !== "- - -" && norm.includes(needle);
  });
  if (tier1 >= 0) return tier1;

  let best = -1;
  let bestLen = 0;
  options.forEach((opt, i) => {
    const norm = normDept(opt);
    if (norm === "- - -" || !norm) return;
    const name = departmentOptionName(opt);
    if (!name) return;
    const specific = name.split(" ").length >= 2 || name.length >= 8;
    if (specific && needle.includes(name) && name.length > bestLen) {
      best = i;
      bestLen = name.length;
    }
  });
  return best;
}

export async function fillFinalTransactions(
  page: Page,
  opts: {
    terminationEffDate?: string;
    department?: string;
    deptId?: string;
    payrollTitleCode?: string;
    payrollTitle?: string;
  },
): Promise<void> {
  log.step("Filling Final Transactions...");

  if (opts.terminationEffDate) {
    log.step(`  Termination Effective Date: ${opts.terminationEffDate}`);
    await fillWithVerify(
      finalTransactions.terminationEffDate(page),
      opts.terminationEffDate,
      'terminationEffDate',
    );
  }

  if (opts.department) {
    log.step(`  Department: ${opts.department}`);
    const deptCombo = finalTransactions.department(page);
    const allOptions = await deptCombo.locator("option").allTextContents();
    const matchIdx = pickDepartmentOptionIndex(allOptions, opts.department, opts.deptId);
    const bestMatch = matchIdx >= 0 ? allOptions[matchIdx].trim() : "NONE";
    log.step(
      `Department: searching for "${opts.department}"`
      + (opts.deptId ? ` (deptId ${opts.deptId})` : "")
      + ` — best match: "${bestMatch}"`,
    );
    if (matchIdx >= 0) {
      await deptCombo.selectOption({ index: matchIdx }, { timeout: 5_000 });
      log.step(`  Selected department: ${bestMatch}`);
    } else {
      throw new Error(
        `[Kuali] No matching department option found for "${opts.department}"`
        + (opts.deptId ? ` (deptId ${opts.deptId})` : "")
        + ` — refusing to save with a blank required Department field`,
      );
    }
  }

  if (opts.payrollTitleCode) {
    log.step(`  Payroll Title Code: ${opts.payrollTitleCode}`);
    await safeFill(finalTransactions.payrollTitleCode(page), opts.payrollTitleCode, {
      timeout: 5_000,
      label: "kuali payroll title code",
    });
  }

  if (opts.payrollTitle) {
    log.step(`  Payroll Title: ${opts.payrollTitle}`);
    await safeFill(finalTransactions.payrollTitle(page), opts.payrollTitle, {
      timeout: 5_000,
      label: "kuali payroll title",
    });
  }

  log.success("Final Transactions filled");
}

export async function fillTransactionResults(
  page: Page,
  transactionNumber: string,
): Promise<void> {
  log.step("Filling UCPath transaction results in Kuali...");

  log.step("  Checking Submitted Termination Template...");
  const checkbox = transactionResults.submittedTemplateCheckbox(page);
  if (!(await checkbox.isChecked())) {
    await checkbox.check({ timeout: 5_000 });
  }
  log.step("  Submitted Termination Template checked");

  if (transactionNumber) {
    log.step(`  Transaction Number: ${transactionNumber}`);
    await fillWithVerify(
      transactionResults.transactionNumber(page),
      transactionNumber,
      'transactionNumber',
    );
  } else {
    log.step("  Transaction Number: (empty — fill manually)");
  }

  log.step("  Selecting Final Pay: Does not need Final Pay (student employee)...");
  await transactionResults.doesNotNeedFinalPayRadio(page).check({ timeout: 5_000 });

  log.success("Transaction results filled in Kuali");
}

export async function fillTimekeeperComments(
  page: Page,
  comments: string,
): Promise<void> {
  if (!comments) return;
  const field = timekeeperTasks.timekeeperComments(page);
  let existing: string;
  try {
    existing = (await field.inputValue({ timeout: 5_000 })).trim();
  } catch (err) {
    throw new Error(
      `[Kuali] Failed to read existing Timekeeper/Approver Comments before appending — refusing to write and risk blanking prior comments: ${(err as Error).message}`,
      { cause: err },
    );
  }
  const combined = existing ? `${existing}\n${comments}` : comments;
  log.step(
    `Filling Timekeeper/Approver Comments `
    + `(existing=${existing.length} chars, appending=${comments.length} chars)`,
  );
  await safeFill(field, combined, {
    timeout: 5_000,
    label: "kuali timekeeper comments",
  });
  log.success("Timekeeper comments filled");
}

export async function updateLastDayWorked(
  page: Page,
  newDate: string,
): Promise<void> {
  log.step(`Updating Last Day Worked to: ${newDate}`);
  const field = separationForm.lastDayWorked(page);
  await field.clear({ timeout: 5_000 });
  await fillWithVerify(field, newDate, 'lastDayWorked');
  log.success(`Last Day Worked set to: ${newDate}`);
}

export async function updateEmployeeName(
  page: Page,
  newName: string,
): Promise<void> {
  log.step(`Updating Employee Name to: ${newName}`);
  const field = separationForm.employeeName(page);
  await field.clear({ timeout: 5_000 });
  await fillWithVerify(field, newName, 'employeeName');
  log.success(`Employee Name set to: ${newName}`);
}

export async function updateSeparationDate(
  page: Page,
  newDate: string,
): Promise<void> {
  log.step(`Updating Separation Date to: ${newDate}`);
  const field = separationForm.separationDate(page);
  await field.clear({ timeout: 5_000 });
  await fillWithVerify(field, newDate, 'separationDate');
  log.success(`Separation Date set to: ${newDate}`);
}

export async function verifyTxnNumberFilled(
  page: Page,
  expected: string,
): Promise<void> {
  const field = transactionResults.transactionNumber(page)
  await page.waitForTimeout(300)
  const firstRead = await field.inputValue()
  if (firstRead === expected) return

  log.warn(
    `[Kuali] Txn # unexpectedly '${firstRead}' before save — refilling to '${expected}'`,
  )
  await safeFill(field, expected, { timeout: 5_000, label: "kuali transaction number refill" })
  await page.waitForTimeout(300)
  const secondRead = await field.inputValue()
  if (secondRead !== expected) {
    throw new Error(
      `[Kuali] Transaction Number mismatch before save: expected='${expected}' actual='${secondRead}' — refusing to click Save with missing txn#`,
    )
  }
  log.success(`[Kuali] Txn # recovered to '${expected}' before save`)
}

export async function readTransactionNumber(page: Page): Promise<string> {
  return (await transactionResults.transactionNumber(page).inputValue({ timeout: 5_000 })).trim();
}

export async function clickSave(page: Page): Promise<void> {
  log.step("Clicking Save on Kuali form...");

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);

  await safeClick(save.navbarSaveButton(page).first(), {
    timeout: 10_000,
    label: "kuali navbar save button",
  });

  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(2_000);

  log.success("Kuali form saved");
}


export async function saveAndVerifySeparation(page: Page, transactionNumber: string, effectiveDate: string): Promise<void> {
  const task = parseKualiSeparationTask(await separationForm.actionDialog(page).innerText());
  if (task !== 1) throw new Error("Refusing to save Kuali Task 2 from the separation Task 1 workflow");
  const url = page.url();
  const expectedComments = await timekeeperTasks.timekeeperComments(page).inputValue();
  await transactionResults.transactionNumber(page).press("Tab");
  await timekeeperTasks.timekeeperComments(page).press("Tab");
  await clickSave(page);
  await page.waitForLoadState("networkidle");
  await page.goto(url);
  const field = transactionResults.transactionNumber(page);
  await field.waitFor();
  const actual = await field.inputValue();
  const actualDate = await finalTransactions.terminationEffDate(page).inputValue();
  const actualComments = await timekeeperTasks.timekeeperComments(page).inputValue();
  if (actual !== transactionNumber || actualDate !== effectiveDate || actualComments !== expectedComments) {
    throw new Error(`Kuali save did not persist Task 1 values: expected ${transactionNumber}/${effectiveDate}, got ${actual}/${actualDate}; comments match=${actualComments === expectedComments}`);
  }
}
