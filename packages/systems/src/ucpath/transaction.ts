import { decidePersonMatchContinue, formatPersonMatchCandidate, normalizeDobMonthDay, normalizeNationalIdLast4, type PersonMatchCandidate, type PersonMatchHireIdentity } from "@hr-automation/domain/person-match";
export * from "@hr-automation/domain/person-match";
import { commentsMatchTermination, matchesSeparationJob, type SeparationJob } from "@hr-automation/domain/separation-job";
import { findTerminationTransactionStatus } from "./ss-smart-hr.js";
import { readTerminationJob, verifyTerminationJob } from "./termination-job.js";
import type { Page, FrameLocator, Locator } from "playwright";
import { setTimeout as sleep } from "node:timers/promises";
import type { TransactionResult } from "./types.js";
import {
  waitForPeopleSoftProcessing,
  navigateToSmartHR,
  collapseSidebar,
  dismissPeopleSoftDialog,
  readPeopleSoftDialogText,
} from "./navigate.js";
import {
  smartHR,
  hrTasks,
  ssSmartHRTransactions,
  personalData as personalDataSelectors,
  comments as commentsSelectors,
  termination as terminationSelectors,
  jobData as jobDataSelectors,
  getContentFrame,
} from "./selectors.js";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { dismissPeopleSoftModalMask } from "../common/modal.js";
import { clickIfPresent, safeClick, safeFill } from "../common/index.js";

export function classifyOutcomeSignals(
  errorVisible: boolean,
  successVisible: boolean,
): "error" | "success" | "pending" {
  if (errorVisible) return "error";
  if (successVisible) return "success";
  return "pending";
}

export async function waitForTransactionOutcome(
  errorLocator: Locator,
  successLocator: Locator,
  opts: { timeoutMs?: number; pollMs?: number } = {},
): Promise<"error" | "success" | "timeout"> {
  const { timeoutMs = 20_000, pollMs = 500 } = opts;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const errorVisible = (await errorLocator.count().catch(() => 0)) > 0;
    const successVisible = await successLocator.first().isVisible().catch(() => false);
    const signal = classifyOutcomeSignals(errorVisible, successVisible);
    if (signal !== "pending") return signal;
    await sleep(pollMs);
  }
  return "timeout";
}

export function classifySubmitSignals(
  errorVisible: boolean,
  personMatchVisible: boolean,
  successVisible: boolean,
  selectActionVisible = false,
): "error" | "person-match" | "select-action" | "success" | "pending" {
  if (errorVisible) return "error";
  if (personMatchVisible) return "person-match";
  if (selectActionVisible) return "select-action";
  if (successVisible) return "success";
  return "pending";
}

export async function readPersonMatchCandidates(frame: FrameLocator): Promise<PersonMatchCandidate[]> {
  const rows = await smartHR.personMatchCandidateRows(frame).evaluateAll((trs) => {
    if (trs.length === 0) return { error: "no candidate rows (no row with a Select button)", rows: [] as string[][] };
    const table = (trs[0] as HTMLElement).closest("table");
    if (!table) return { error: "candidate row has no enclosing table", rows: [] as string[][] };
    let headers: string[] | null = null;
    for (const tr of Array.from(table.querySelectorAll("tr"))) {
      const cells = Array.from(tr.children).map((c) => ((c as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim());
      if (cells.some((c) => /^Person ID$/i.test(c)) && cells.some((c) => /Legal Last/i.test(c))) {
        headers = cells;
        break;
      }
    }
    if (!headers) return { error: "header row with 'Person ID' + 'Legal Last Name' not found", rows: [] as string[][] };
    const data: string[][] = [];
    for (const tr of trs) {
      const cells = Array.from((tr as HTMLElement).children).map((c) => ((c as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim());
      data.push(cells);
    }
    return { error: "", headers, rows: data };
  });
  if (rows.error) throw new Error(`Person Match Found grid unreadable: ${rows.error}`);
  const headers = rows.headers as string[];
  const col = (re: RegExp) => headers.findIndex((h) => re.test(h));
  const iPid = col(/^Person ID$/i);
  const iFirst = col(/Legal First/i);
  const iLast = col(/Legal Last/i);
  const iNid = col(/National ID/i);
  const iDob = col(/Date of Birth/i);
  if (iPid < 0 || iFirst < 0 || iLast < 0 || iNid < 0 || iDob < 0) {
    throw new Error(
      `Person Match Found grid headers unexpected: [${headers.join(" | ")}] — refusing to map columns by guess`,
    );
  }
  return rows.rows
    .map((cells) => ({
      personId: (cells[iPid] ?? "").trim(),
      firstName: (cells[iFirst] ?? "").trim(),
      lastName: (cells[iLast] ?? "").trim(),
      nationalIdLast4: normalizeNationalIdLast4(cells[iNid]),
      dobMonthDay: normalizeDobMonthDay(cells[iDob]),
    }))
    .filter((c) => c.personId.length > 0);
}

export async function waitForNamedCondition(
  locator: Locator,
  opts: { timeoutMs: number; label: string; state?: "visible" | "hidden" },
): Promise<boolean> {
  const { timeoutMs, label, state = "visible" } = opts;
  const seen = await locator
    .first()
    .waitFor({ state, timeout: timeoutMs })
    .then(() => true)
    .catch(() => false);
  if (!seen) {
    log.step(
      `[wait] '${label}' not confirmed within ${timeoutMs}ms — proceeding `
      + `(the next safeClick/safeFill actionability wait is the backstop)`,
    );
  }
  return seen;
}

export async function clickSmartHRTransactions(page: Page): Promise<void> {
  log.step("Clicking Smart HR Templates in sidebar...");

  await safeClick(hrTasks.smartHRTemplatesLink(page), {
    timeout: 10_000,
    label: "ucpath smart hr templates sidebar link",
  });
  await page.waitForTimeout(1_000);

  log.step("Clicking Smart HR Transactions...");
  await safeClick(hrTasks.smartHRTransactionsLink(page), {
    timeout: 10_000,
    label: "ucpath smart hr transactions sidebar link",
  });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await waitForNamedCondition(smartHR.templateInput(getContentFrame(page)), {
    timeoutMs: 15_000,
    label: "smart hr transactions form (Select Template textbox)",
  });

  log.step("Collapsing sidebar navigation...");
  await collapseSidebar(page);

  log.success("Smart HR Transactions page loaded");
}

export async function selectTemplate(
  frame: FrameLocator,
  templateId: string,
): Promise<void> {
  log.step(`Selecting template: ${templateId}`);

  await safeFill(smartHR.templateInput(frame), templateId, {
    timeout: 10_000,
    label: "ucpath smart hr template input",
  });

  log.step(`Template: "${templateId}" selected for this transaction`);
  log.success(`Template "${templateId}" selected`);
}

export async function enterEffectiveDate(
  frame: FrameLocator,
  date: string,
): Promise<void> {
  log.step(`Entering effective date: ${date}`);

  await safeFill(smartHR.effectiveDateInput(frame), date, {
    timeout: 10_000,
    label: "ucpath smart hr effective date",
  });

  log.success("Effective date entered");
}

export async function clickCreateTransaction(
  _page: Page,
  frame: FrameLocator,
): Promise<TransactionResult> {
  log.step("Clicking Create Transaction...");

  await safeClick(smartHR.createTransactionButton(frame), {
    timeout: 10_000,
    label: "ucpath create transaction button",
  });

  log.step("Waiting for PeopleSoft to process transaction creation...");
  await waitForPeopleSoftProcessing(frame, 30_000);

  const errorLocator = smartHR.errorBanner(frame);
  const successMarker = smartHR.reasonCodeSelect(frame);
  const outcome = await waitForTransactionOutcome(errorLocator, successMarker, { timeoutMs: 30_000 });
  if (outcome === "error" || (outcome === "timeout" && (await errorLocator.count().catch(() => 0)) > 0)) {
    const errorText = await errorLocator.nth(0).textContent({ timeout: 5_000 }).catch(() => null);
    log.error(`Transaction creation error: ${errorText ?? "Unknown error"}`);
    return { success: false, error: errorText ?? "Unknown error" };
  }

  if (outcome === "timeout") {
    const confirmed = await successMarker.first().isVisible().catch(() => false);
    if (!confirmed) {
      throw new Error(
        "Create Transaction timed out with no error banner and no reason-code page " +
        "confirmation — PeopleSoft's outcome is unknown, refusing to report success.",
      );
    }
  }

  log.success("Transaction created");
  return { success: true };
}

export async function selectReasonCode(
  page: Page,
  frame: FrameLocator,
  reasonLabel: string,
): Promise<void> {
  log.step(`Selecting reason code: ${reasonLabel}`);

  await smartHR
    .reasonCodeSelect(frame)
    .selectOption(reasonLabel, { timeout: 10_000 });
  log.step(`Reason: "${reasonLabel}" selected`);
  log.step("Reason code selected");

  await page.waitForTimeout(2_000);

  await dismissPeopleSoftModalMask(page);

  log.step("Clicking Continue...");
  try {
    await safeClick(smartHR.continueButton(frame), {
      timeout: 5_000,
      label: "ucpath reason continue button",
    });
  } catch {
    log.step("Regular click blocked — using JS submitAction...");
    await frame.locator("body").evaluate(() => {
      const w = window as unknown as { submitAction_win0: (form: unknown, name: string) => void };
      const d = document as unknown as { win0?: unknown };
      w.submitAction_win0(d.win0, "HR_TBH_WRK_TBH_NEXT");
    });
  }

  await waitForPeopleSoftProcessing(frame, 20_000);
  await waitForNamedCondition(smartHR.reasonCodeSelect(frame), {
    timeoutMs: 16_000,
    label: "wizard advanced past reason-code page (Reason Code dropdown gone)",
    state: "hidden",
  });

  log.success("Reason code selected and continued");
}

export async function fillTransactionDetailsEmplId(
  page: Page,
  frame: FrameLocator,
  emplId: string,
): Promise<string> {
  log.step(`Filling Empl ID ${emplId} on "Enter Transaction Details"...`);
  await safeFill(ssSmartHRTransactions.emplIdInput(frame), emplId, {
    timeout: 10_000,
    label: "ucpath transaction details empl id",
  });
  await page.keyboard.press("Tab");
  await waitForPeopleSoftProcessing(frame, 20_000);
  const nameLocator = smartHR.transactionDetailsPersonName(frame);
  await waitForNamedCondition(nameLocator, {
    timeoutMs: 15_000,
    label: "transaction details resolved person name (PERSON_NAME_NAME_DISPLAY)",
  });
  const deadline = Date.now() + 15_000;
  let name = "";
  while (Date.now() < deadline) {
    name = ((await nameLocator.textContent({ timeout: 5_000 }).catch(() => null)) ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (name) break;
    await sleep(500);
  }
  if (!name) {
    throw new Error(
      `UCPath resolved NO person name for Empl ID ${emplId} on "Enter Transaction Details" — `
      + `the EID may be unknown or the page never refreshed. Refusing to continue.`,
    );
  }
  log.step(`Empl ID ${emplId} resolved to "${name}" on Enter Transaction Details`);
  return name;
}

export async function acknowledgePersonIdExistsDialog(
  page: Page,
  emplId: string,
  opts: { timeoutMs?: number } = {},
): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const deadline = Date.now() + timeoutMs;
  let text = "";
  while (Date.now() < deadline) {
    text = await readPeopleSoftDialogText(page);
    if (text) break;
    await sleep(500);
  }
  if (!text) {
    throw new Error(
      `Expected the "Person ID ${emplId} already exists" confirmation after Continue on `
      + `"Enter Transaction Details", but no PeopleSoft dialog appeared within ${timeoutMs}ms — `
      + `page state unknown, refusing to proceed.`,
    );
  }
  if (!/already exists in the system/i.test(text) || !text.includes(emplId)) {
    throw new Error(
      `Unexpected PeopleSoft dialog after Continue on "Enter Transaction Details" (expected `
      + `"Person ID ${emplId} already exists in the system … Select OK to continue"): "${text.slice(0, 300)}"`,
    );
  }
  const clicked = await dismissPeopleSoftDialog(page);
  if (!clicked) {
    throw new Error(`Could not click OK on the "Person ID ${emplId} already exists" dialog`);
  }
  log.step(`Acknowledged PeopleSoft dialog: ${text.slice(0, 200)}`);
  return text;
}

export async function waitForJobDataForm(frame: FrameLocator, timeoutMs = 30_000): Promise<void> {
  await waitForPeopleSoftProcessing(frame, timeoutMs);
  await waitForNamedCondition(jobDataSelectors.positionNumberInput(frame), {
    timeoutMs,
    label: "transaction form Job Data tab (Position Number textbox)",
  });
  log.success("Transaction form loaded on Job Data");
}

export async function readPersonalDataLegalName(
  frame: FrameLocator,
): Promise<{ firstName: string; lastName: string }> {
  const firstName = (await personalDataSelectors.legalFirstName(frame).inputValue({ timeout: 10_000 })).trim();
  const lastName = (await personalDataSelectors.legalLastName(frame).inputValue({ timeout: 10_000 })).trim();
  if (!firstName || !lastName) {
    throw new Error(
      `Personal Data tab legal name is blank (first='${firstName}', last='${lastName}') — cannot verify the person`,
    );
  }
  return { firstName, lastName };
}

export async function cancelTransactionDraft(page: Page, frame: FrameLocator): Promise<void> {
  log.step("Cancelling the transaction draft...");
  await dismissPeopleSoftModalMask(page);
  await safeClick(smartHR.cancelTransactionButton(frame), {
    timeout: 10_000,
    label: "ucpath transaction cancel button",
  });
  await sleep(2_000);
  const dialogText = await readPeopleSoftDialogText(page);
  if (dialogText) {
    log.step(`Cancel raised a dialog — acknowledging: ${dialogText.slice(0, 160)}`);
    await dismissPeopleSoftDialog(page);
  }
  await waitForPeopleSoftProcessing(frame, 20_000);
  await waitForNamedCondition(smartHR.templateInput(frame), {
    timeoutMs: 20_000,
    label: "smart hr transactions form after cancel (Select Template textbox)",
  });
  log.success("Transaction draft cancelled — back on Smart HR Transactions");
}

export interface PersonalDataInput {
  firstName: string;
  lastName: string;
  middleName?: string;
  dob: string;
  ssn?: string;
  address: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  phone?: string;
  email?: string;
  i9ProfileId?: string;
  preferredFirstName?: string;
  preferredLastName?: string;
  preferredMiddleName?: string;
}

export async function fillPersonalData(
  page: Page,
  frame: FrameLocator,
  data: PersonalDataInput,
): Promise<void> {
  log.step("Filling personal data...");

  const fields: Array<{ resolve: () => Locator; expected: string; label: string }> = [];
  const normalize = (value: string, label: string) =>
    /national id|phone number/.test(label) ? value.replace(/\D/g, "") : value.trim();
  const fill = async (resolve: () => Locator, value: string, opts: { timeout: number; label: string }) => {
    fields.push({ resolve, expected: value, label: opts.label });
    for (let attempt = 1; attempt <= 3; attempt++) {
      await safeFill(resolve(), value, opts);
      await resolve().press("Tab");
      await waitForPeopleSoftProcessing(frame, 15_000);
      const actual = await resolve().inputValue({ timeout: 10_000 });
      if (normalize(actual, opts.label) === normalize(value, opts.label)) return;
      if (attempt === 3) throw new Error(`${opts.label}: readback mismatch after 3 fill attempts`);
      log.warn(`${opts.label}: value lost during refresh; retrying the same field`);
    }
  };

  log.step("Filling legal first name...");
  await fill(() => personalDataSelectors.legalFirstName(frame), data.firstName, {
    timeout: 10_000,
    label: "ucpath legal first name",
  });

  log.step("Filling legal last name...");
  await fill(() => personalDataSelectors.legalLastName(frame), data.lastName, {
    timeout: 10_000,
    label: "ucpath legal last name",
  });

  if (data.middleName) {
    log.step("Filling legal middle name...");
    await fill(() => personalDataSelectors.legalMiddleName(frame), data.middleName, {
      timeout: 10_000,
      label: "ucpath legal middle name",
    });
  }

  const prefFirst = data.preferredFirstName || data.firstName;
  const prefLast = data.preferredLastName || data.lastName;
  const prefMiddle = data.preferredMiddleName ?? data.middleName;

  log.step("Filling preferred first name...");
  await fill(() => personalDataSelectors.preferredFirstName(frame), prefFirst, {
    timeout: 10_000,
    label: "ucpath preferred first name",
  });

  log.step("Filling preferred last name...");
  await fill(() => personalDataSelectors.preferredLastName(frame), prefLast, {
    timeout: 10_000,
    label: "ucpath preferred last name",
  });

  if (prefMiddle) {
    log.step("Filling preferred middle name...");
    await fill(() => personalDataSelectors.preferredMiddleName(frame), prefMiddle, {
      timeout: 10_000,
      label: "ucpath preferred middle name",
    });
  }

  log.step("Filling date of birth...");
  await fill(() => personalDataSelectors.dateOfBirth(frame), data.dob, {
    timeout: 10_000,
    label: "ucpath date of birth",
  });

  if (data.ssn) {
    log.step("Filling national ID...");
    await fill(() => personalDataSelectors.nationalId(frame), data.ssn, {
      timeout: 10_000,
      label: "ucpath national id",
    });
  } else {
    log.step("No SSN — skipping national ID field");
  }

  log.step("Filling address...");
  await fill(() => personalDataSelectors.addressLine1(frame), data.address, {
    timeout: 10_000,
    label: "ucpath address line 1",
  });

  if (data.addressLine2) {
    await fill(() => personalDataSelectors.addressLine2(frame), data.addressLine2, {
      timeout: 10_000,
      label: "ucpath address line 2",
    });
  }

  if (data.city) {
    await fill(() => personalDataSelectors.city(frame), data.city, {
      timeout: 10_000,
      label: "ucpath city",
    });
  }

  if (data.state) {
    await fill(() => personalDataSelectors.state(frame), data.state, {
      timeout: 10_000,
      label: "ucpath state",
    });
  }

  if (data.postalCode) {
    await fill(() => personalDataSelectors.postalCode(frame), data.postalCode, {
      timeout: 10_000,
      label: "ucpath postal code",
    });
  }

  if (data.phone) {
    log.step("Selecting phone type: Mobile - Personal...");
    await personalDataSelectors
      .phoneTypeSelect(frame)
      .selectOption("Mobile - Personal", { timeout: 10_000 });
    await page.waitForTimeout(3_000);
    await waitForPeopleSoftProcessing(frame);
    log.step("Phone type selected");

    log.step("Filling phone number...");
    await fill(() => personalDataSelectors.phoneNumberInput(frame), data.phone, {
      timeout: 10_000,
      label: "ucpath phone number",
    });

    log.step("Checking Preferred checkbox...");
    await personalDataSelectors
      .phonePreferredCheckbox(frame)
      .check({ timeout: 5_000 });
    log.step("Preferred checkbox checked");
  }

  if (data.email) {
    log.step("Selecting email type: Home...");
    await personalDataSelectors
      .emailTypeSelect(frame)
      .selectOption("Home", { timeout: 10_000 });
    await page.waitForTimeout(3_000);
    await waitForPeopleSoftProcessing(frame);
    log.step("Email type selected");

    log.step("Filling email address...");
    await fill(() => personalDataSelectors.emailAddressInput(frame), data.email, {
      timeout: 10_000,
      label: "ucpath email address",
    });
  }

  if (data.i9ProfileId) {
    log.step("Filling tracker profile ID...");
    await fill(() => personalDataSelectors.trackerProfileIdInput(frame), data.i9ProfileId, {
      timeout: 10_000,
      label: "ucpath tracker profile id",
    });
  }

  for (const { resolve, expected, label } of fields) {
    const actual = await resolve().inputValue({ timeout: 10_000 });
    if (normalize(actual, label) !== normalize(expected, label)) {
      throw new Error(`${label}: final personal-data readback mismatch; refusing to leave the tab`);
    }
  }
  log.success("Personal data filled and verified");
}

export async function fillComments(
  page: Page,
  frame: FrameLocator,
  commentsText: string,
): Promise<void> {
  log.step("Filling comments...");

  await dismissPeopleSoftModalMask(page);

  await safeFill(commentsSelectors.commentsTextarea(frame), commentsText, {
    timeout: 10_000,
    label: "ucpath comments textarea",
  });

  log.step("Filling initiator comments...");
  await safeFill(commentsSelectors.initiatorCommentsTextarea(frame), commentsText, {
    timeout: 10_000,
    label: "ucpath initiator comments textarea",
  });

  await commentsSelectors.commentsTextarea(frame).press("Tab");
  await commentsSelectors.initiatorCommentsTextarea(frame).press("Tab");
  await page.waitForLoadState("networkidle");
  const actual = await commentsSelectors.commentsTextarea(frame).inputValue();
  const initiator = await commentsSelectors.initiatorCommentsTextarea(frame).inputValue();
  if (!commentsText.trim() || actual !== commentsText || initiator !== commentsText) throw new Error("UCPath Comments and Initiator Comments were not both retained; refusing submission");
  log.success("Comments and Initiator Comments verified");
}

export function assertTerminationLastDateWorkedReadback(
  overrideChecked: boolean,
  actualValue: string,
  expectedValue: string,
): void {
  if (!overrideChecked) {
    throw new Error("UCPath Last Date Worked override is not checked after the write");
  }
  const actual = actualValue.trim();
  const expected = expectedValue.trim();
  if (!actual) {
    throw new Error("UCPath Last Date Worked readback is blank after the write");
  }
  if (actual !== expected) {
    throw new Error(
      `UCPath Last Date Worked readback mismatch: expected "${expected}", got "${actual}"`,
    );
  }
}

export async function requirePeopleSoftControlRefresh(
  locator: Locator,
  action: () => Promise<void>,
  label: string,
): Promise<void> {
  const handle = await locator.elementHandle({ timeout: 10_000 });
  if (!handle) {
    throw new Error(`UCPath ${label} control was not attached before the write`);
  }
  const refreshResult = handle
    .waitForElementState("hidden", { timeout: 15_000 })
    .then(() => null, (error: unknown) => error);
  try {
    await action();
    const refreshError = await refreshResult;
    if (refreshError) {
      throw new Error(
        `UCPath ${label} did not detach/hide during its PeopleSoft fragment refresh: ` +
        errorMessage(refreshError),
      );
    }
  } finally {
    await handle.dispose();
  }
}

export async function fillTerminationLastDateWorked(
  page: Page,
  frame: FrameLocator,
  expectedDate: string,
): Promise<void> {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(expectedDate)) {
    throw new Error(
      `UCPath Last Date Worked "${expectedDate}" is malformed (expected MM/DD/YYYY)`,
    );
  }
  await dismissPeopleSoftModalMask(page);

  const initialOverride = terminationSelectors.overrideLastDateWorkedCheckbox(frame);
  if (!(await initialOverride.isChecked({ timeout: 10_000 }))) {
    await requirePeopleSoftControlRefresh(
      initialOverride,
      () => initialOverride.check({ timeout: 10_000 }),
      "Last Date Worked override",
    );
    await waitForPeopleSoftProcessing(frame, 30_000);
  }

  const input = terminationSelectors.lastDateWorkedInput(frame);
  await safeFill(input, expectedDate, {
    timeout: 10_000,
    label: "ucpath termination last date worked",
  });
  await input.press("Tab");
  await waitForPeopleSoftProcessing(frame, 30_000);

  const refreshedOverride = terminationSelectors.overrideLastDateWorkedCheckbox(frame);
  const refreshedInput = terminationSelectors.lastDateWorkedInput(frame);
  await refreshedInput.waitFor({ state: "visible", timeout: 15_000 });
  const checked = await refreshedOverride.isChecked({ timeout: 10_000 });
  const actual = await refreshedInput.inputValue({ timeout: 10_000 });
  assertTerminationLastDateWorkedReadback(checked, actual, expectedDate);
  log.success(`Last Date Worked verified as ${expectedDate} with override checked`);
}

export async function clickJobDataTab(
  page: Page,
  frame: FrameLocator,
): Promise<void> {
  log.step("Clicking Job Data tab...");
  await dismissPeopleSoftModalMask(page);

  await safeClick(smartHR.tab.jobData(frame), {
    timeout: 10_000,
    label: "ucpath job data tab",
  });
  await waitForPeopleSoftProcessing(frame, 15_000);
  await waitForNamedCondition(jobDataSelectors.positionNumberInput(frame), {
    timeoutMs: 15_000,
    label: "job data tab (Position Number textbox)",
  });

  log.success("Job Data tab loaded");
}

export interface JobDataInput {
  positionNumber: string;
  employeeClassification: string;
  compRateCode: string;
  compensationRate: string;
  expectedJobEndDate: string;
}

export async function fillVerified(
  page: Page,
  resolve: () => Locator,
  value: string,
  opts: {
    label: string;
    attempts?: number;
    settleMs?: number;
    equals?: (actual: string, expected: string) => boolean;
  },
): Promise<void> {
  const { label, attempts = 3, settleMs = 1_500 } = opts;
  const equals = opts.equals ?? ((a, b) => a.trim() === b.trim());

  let lastSeen = "";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const target = resolve();
    await safeFill(target, value, { timeout: 10_000, label });
    await page.waitForTimeout(500);
    await page.keyboard.press("Tab");
    await page.waitForTimeout(settleMs);

    lastSeen = await resolve().inputValue().catch(() => "");
    if (equals(lastSeen, value)) {
      if (attempt > 1) log.success(`${label}: value confirmed on attempt ${attempt}`);
      return;
    }
    log.warn(
      `${label}: value did not stick (wanted "${value}", field reads "${lastSeen}") — `
      + `attempt ${attempt}/${attempts}, re-resolving and refilling.`,
    );
  }

  throw new Error(
    `${label}: could not set the field to "${value}" after ${attempts} attempts — it still reads `
    + `"${lastSeen}". PeopleSoft would refuse the transaction ("Please fill the highlighted ... `
    + `fields") and Save and Submit would stay disabled, so this fails here rather than at the save.`,
  );
}

export async function fillJobData(
  page: Page,
  frame: FrameLocator,
  data: JobDataInput,
): Promise<void> {
  log.step("Filling Job Data...");

  log.step("Filling position number...");
  await safeFill(jobDataSelectors.positionNumberInput(frame), data.positionNumber, {
    timeout: 10_000,
    label: "ucpath position number",
  });
  await waitForPeopleSoftProcessing(frame, 15_000);
  await waitForNamedCondition(jobDataSelectors.employeeClassificationInput(frame), {
    timeoutMs: 12_000,
    label: "job data grid settled (Employee Classification textbox)",
  });
  log.step("Position number filled — page refreshed, grid indices may have changed");

  log.step("Filling employee classification...");
  await safeFill(jobDataSelectors.employeeClassificationInput(frame), data.employeeClassification, {
    timeout: 10_000,
    label: "ucpath employee classification",
  });
  await page.waitForTimeout(2_000);

  log.step("Filling comp rate code: UCHRLY...");
  await safeFill(jobDataSelectors.compRateCodeInput(frame), data.compRateCode, {
    timeout: 10_000,
    label: "ucpath comp rate code",
  });
  await page.waitForTimeout(1_000);
  await page.keyboard.press("Tab");
  await waitForPeopleSoftProcessing(frame, 15_000).catch(() => {});
  await page.waitForTimeout(1_500);

  log.step("Filling compensation rate...");
  await fillVerified(page, () => jobDataSelectors.compensationRateInput(frame), data.compensationRate, {
    label: "ucpath compensation rate",
    settleMs: 2_000,
    equals: (actual, expected) => {
      const a = Number(actual.replace(/,/g, ""));
      const b = Number(expected.replace(/,/g, ""));
      return Number.isFinite(a) && Number.isFinite(b) && a === b;
    },
  });

  log.step("Filling compensation frequency: H (Hourly)...");
  const compFreq = jobDataSelectors.compensationFrequencyInput(frame);
  const freqValue = await compFreq.inputValue().catch(() => "");
  if (!freqValue || freqValue.trim() === "") {
    await safeFill(compFreq, "H", {
      timeout: 10_000,
      label: "ucpath compensation frequency",
    });
    await page.waitForTimeout(1_000);
    await page.keyboard.press("Tab");
    await page.waitForTimeout(2_000);
  } else {
    log.step(`Compensation Frequency already set: ${freqValue}`);
  }

  log.step("Filling expected job end date...");
  await fillVerified(page, () => jobDataSelectors.expectedJobEndDateInput(frame), data.expectedJobEndDate, {
    label: "ucpath expected job end date",
  });

  const finalRate = await jobDataSelectors.compensationRateInput(frame).inputValue().catch(() => "");
  const numFinal = Number(finalRate.replace(/,/g, ""));
  const numExpected = Number(data.compensationRate.replace(/,/g, ""));
  if (!Number.isFinite(numFinal) || numFinal !== numExpected) {
    log.warn(
      `[fillJobData] Compensation rate was reset (reads "${finalRate}", expected "${data.compensationRate}") — refilling...`,
    );
    await fillVerified(page, () => jobDataSelectors.compensationRateInput(frame), data.compensationRate, {
      label: "ucpath compensation rate (post-check)",
      settleMs: 2_000,
      equals: (actual, expected) => {
        const a = Number(actual.replace(/,/g, ""));
        const b = Number(expected.replace(/,/g, ""));
        return Number.isFinite(a) && Number.isFinite(b) && a === b;
      },
    });
  }

  log.success("Job Data filled");
}

export async function clickEarnsDistTab(
  page: Page,
  frame: FrameLocator,
): Promise<void> {
  await clickTransactionTab(page, frame, "Earns Dist", smartHR.tab.earnsDist(frame));
}

export async function clickEmployeeExperienceTab(
  page: Page,
  frame: FrameLocator,
): Promise<void> {
  await clickTransactionTab(page, frame, "Employee Experience", smartHR.tab.employeeExperience(frame));
}

export async function clickPersonalDataTab(
  page: Page,
  frame: FrameLocator,
): Promise<void> {
  await clickTransactionTab(page, frame, "Personal Data", smartHR.tab.personalData(frame));
}

async function clickTransactionTab(
  page: Page,
  frame: FrameLocator,
  tabName: string,
  locator: Locator,
): Promise<void> {
  log.step(`Clicking ${tabName} tab...`);
  await dismissPeopleSoftModalMask(page);
  await safeClick(locator, {
    timeout: 10_000,
    label: `ucpath ${tabName.toLowerCase()} tab`,
  });
  await page.waitForTimeout(3_000);
  await waitForPeopleSoftProcessing(frame, 10_000);
  log.success(`${tabName} tab loaded`);
}

export async function waitForSaveEnabled(
  btn: Locator,
  opts: { timeoutMs?: number; pollMs?: number } = {},
): Promise<void> {
  const { timeoutMs = 15_000, pollMs = 500 } = opts;
  await btn.waitFor({ state: "visible", timeout: Math.min(timeoutMs, 10_000) }).catch(() => {});
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await btn.isEnabled().catch(() => false)) return;
    await sleep(pollMs);
  }
  throw new Error(
    "Save and Submit remained disabled after 15 s — tab walk likely incomplete (visit all 4 Smart HR tabs + fill Initiator Comments + re-click Personal Data before save)",
  );
}

export async function clickSaveAndSubmit(
  page: Page,
  frame: FrameLocator,
  employeeId?: string,
  opts: {
    personName?: string;
    terminationJob?: SeparationJob;
    terminationEffectiveDate?: string;
    terminationComments?: string;
    hireIdentity?: PersonMatchHireIdentity;
    notMatchEids?: readonly string[];
  } = {},
): Promise<TransactionResult> {
  log.step("Clicking Save and Submit...");
  await dismissPeopleSoftModalMask(page);

  const btn = smartHR.saveAndSubmitButton(frame);

  const btnCount = await btn.count().catch(() => -1);
  const btnInfo = await btn.evaluate((el) => ({
    id: (el as HTMLElement).id,
    name: (el as HTMLInputElement).name ?? "",
    value: (el as HTMLInputElement).value ?? "",
    text: ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim(),
    tag: el.tagName,
  })).catch(() => null);
  log.step(
    `[Submit] resolved save control: matches=${btnCount} `
    + (btnInfo
      ? `tag=${btnInfo.tag} id='${btnInfo.id}' name='${btnInfo.name}' value='${btnInfo.value}' text='${btnInfo.text}'`
      : "<could not read>"),
  );
  const allButtons = await frame.locator("input[type=button], input[type=submit], button, a[role=button]")
    .evaluateAll((els) => els
      .map((el) => ({
        id: (el as HTMLElement).id,
        value: (el as HTMLInputElement).value ?? "",
        text: ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim(),
      }))
      .filter((b) => /save|submit|cancel/i.test(`${b.value} ${b.text}`)))
    .catch(() => []);
  for (const b of allButtons) {
    log.step(`[Submit]   action-bar button: id='${b.id}' value='${b.value}' text='${b.text}'`);
  }
  await waitForSaveEnabled(btn, { timeoutMs: 15_000 });
  await safeClick(btn, {
    timeout: 10_000,
    label: "ucpath save and submit button",
  });
  await waitForPeopleSoftProcessing(frame, 30_000);

  {
    const personMatchHeading = smartHR.personMatchFoundHeading(frame);
    const selectActionHeading = smartHR.selectAnActionHeading(frame);
    const errorLoc = smartHR.errorBanner(frame);
    const okLoc = smartHR.confirmationOkButton(frame);
    const deadline = Date.now() + 30_000;
    let handledSelectAction = false;
    while (Date.now() < deadline) {
      const errorVisible = (await errorLoc.count().catch(() => 0)) > 0;
      const matchVisible = await personMatchHeading.first().isVisible().catch(() => false);
      const selectVisible = await selectActionHeading.first().isVisible().catch(() => false);
      const okVisible = await okLoc.first().isVisible().catch(() => false);
      const signal = classifySubmitSignals(errorVisible, matchVisible, okVisible, selectVisible);
      if (signal === "person-match") {
        const candidates = await readPersonMatchCandidates(frame);
        log.warn(
          `[Submit] UCPath raised "Person Match Found" — ${candidates.length} possible person match(es) `
          + `for ${opts.personName ?? employeeId ?? "<unknown>"}:`,
        );
        for (const c of candidates) log.warn(`[Submit]   ${formatPersonMatchCandidate(c)}`);
        const decision = decidePersonMatchContinue(candidates, opts.hireIdentity ?? {}, opts.notMatchEids ?? []);
        for (const r of decision.reasons) log.step(`[Submit]   ${r.personId}: ${r.reason}`);
        if (!decision.proceed) {
          const unresolved = decision.unresolved.map(formatPersonMatchCandidate).join("; ");
          const unresolvedEids = decision.unresolved.map((c) => c.personId).join(",");
          return {
            success: false,
            error:
              `UCPath raised "Person Match Found" on submit and ${decision.unresolved.length} of `
              + `${candidates.length} candidate(s) could not be excluded by a hard identifier `
              + `(DOB month/day or SSN last-4): ${unresolved || "<none>"}. The hire was NOT filed. `
              + `Review each in UCPath (Person Org Summary); if none is this person, re-run with `
              + `prefilledData.notMatchEids="${unresolvedEids}" (comma-separated EIDs the operator `
              + `confirmed are NOT this hire); if one IS this person, this is a rehire — do not file.`,
          };
        }
        log.success(
          `[Submit] every Person Match candidate is excluded (hard-identifier mismatch or operator-reviewed) `
          + `— clicking "Not a Match - Continue with Hire".`,
        );
        await dismissPeopleSoftModalMask(page);
        await safeClick(smartHR.personMatchNotAMatchButton(frame), {
          timeout: 10_000,
          label: "ucpath person match: not a match - continue with hire",
        });
        await waitForPeopleSoftProcessing(frame, 30_000);
        continue;
      }
      if (signal === "select-action") {
        if (handledSelectAction) {
          return {
            success: false,
            error:
              `UCPath "Select an Action" page still present after Save and Submit `
              + `(${opts.personName ?? employeeId ?? "<unknown>"}) — refusing to click again.`,
          };
        }
        handledSelectAction = true;
        const hireOption = smartHR.createNewEmployeeInstanceHireOption(frame);
        const hireVisible = await hireOption.first().isVisible().catch(() => false);
        if (!hireVisible) {
          return {
            success: false,
            error:
              `UCPath "Select an Action" page is missing the expected Hire option `
              + `"Create a new employee instance using Hire as the action." `
              + `(${opts.personName ?? employeeId ?? "<unknown>"}) — refusing to submit.`,
          };
        }
        log.step(
          `[Submit] Select an Action (inactive Employee Instances) — `
          + `Hire option present (pre-selected); clicking Save and Submit again.`,
        );
        await dismissPeopleSoftModalMask(page);
        await waitForSaveEnabled(btn, { timeoutMs: 15_000 });
        await safeClick(btn, {
          timeout: 10_000,
          label: "ucpath save and submit after select an action",
        });
        await waitForPeopleSoftProcessing(frame, 30_000);
        continue;
      }
      if (signal !== "pending") break;
      await sleep(500);
    }
  }

  const errorLocator = smartHR.errorBanner(frame);
  const okMarker = smartHR.confirmationOkButton(frame);
  const outcome = await waitForTransactionOutcome(errorLocator, okMarker, { timeoutMs: 30_000 });
  if (outcome === "error" || (outcome === "timeout" && (await errorLocator.count().catch(() => 0)) > 0)) {
    const errorText = await errorLocator.nth(0).textContent({ timeout: 5_000 }).catch(() => null);
    log.error(`Save and Submit error: ${errorText ?? "Unknown error"}`);
    return { success: false, error: errorText ?? "Unknown error" };
  }

  if (outcome === "timeout") {
    const confirmed = await okMarker.first().isVisible().catch(() => false);
    if (!confirmed) {
      throw new Error(
        `Save and Submit timed out with no error banner and no confirmation OK dialog` +
        `${employeeId ? ` (EID ${employeeId})` : ""} — PeopleSoft's outcome is unknown, ` +
        "refusing to report success.",
      );
    }
  }

  log.success("Transaction saved and submitted");

  let transactionNumber = "";
  try {
    await page.waitForTimeout(2_000);

    for (const f of page.frames()) {
      const info = await f.evaluate(() => {
        const ok = document.getElementById("#ICOK");
        if (!ok) return null;
        const candidates: string[] = [];
        for (const sel of ["[id^=ptModContainer]", "[id^=ptMod]", "[role=dialog]", ".ps-modal"]) {
          for (const el of Array.from(document.querySelectorAll(sel))) {
            const t = ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim();
            if (t) candidates.push(t.slice(0, 400));
          }
        }
        let node: HTMLElement | null = ok.parentElement;
        for (let i = 0; i < 8 && node; i++) {
          const t = (node.innerText ?? "").replace(/\s+/g, " ").trim();
          if (t) { candidates.push(`ancestor${i}: ${t.slice(0, 400)}`); break; }
          node = node.parentElement;
        }
        for (const sel of [".PSERROR", "#ALERTMSG", ".ps_alert-error", "[id^=win0divPSERROR]"]) {
          for (const el of Array.from(document.querySelectorAll(sel))) {
            const t = ((el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim();
            if (t) candidates.push(`banner: ${t.slice(0, 400)}`);
          }
        }
        return { okValue: (ok as HTMLInputElement).value ?? "", candidates };
      }).catch(() => null);
      if (info) {
        log.step(`[Submit] confirmation dialog present — OK='${info.okValue}'`);
        for (const c of info.candidates.slice(0, 6)) log.step(`[Submit]   ${c}`);
        if (info.candidates.length === 0) log.step("[Submit]   (no readable dialog text found)");
        break;
      }
    }

    const dialogText = await readPeopleSoftDialogText(page);
    if (dialogText) {
      log.step(`[Submit] dialog text: "${dialogText}"`);
      if (/cannot|invalid|must be|required|error|not valid/i.test(dialogText)) {
        await dismissPeopleSoftDialog(page);
        throw new Error(
          `UCPath REFUSED the Smart HR submit with a blocking dialog: "${dialogText}". `
          + `The transaction was NOT filed (it stays at Transaction ID: NEW).`,
        );
      }
    }

    let acknowledged = false;
    for (let round = 1; round <= 5; round++) {
      const clicked = await dismissPeopleSoftDialog(page);
      if (!clicked) break;
      acknowledged = true;
      log.step(`[Submit] acknowledged confirmation dialog (round ${round})`);
      await page.waitForTimeout(2_500);
      await waitForPeopleSoftProcessing(frame, 20_000).catch(() => {});
    }

    if (!acknowledged) {
      const okButton = smartHR.confirmationOkButton(frame);
      await okButton.waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
      acknowledged = await clickIfPresent(okButton, {
        timeout: 5_000,
        label: "ucpath save confirmation ok button",
      });
    }

    if (acknowledged) {
      log.step("Acknowledged the post-submit confirmation dialog...");

      await waitForPeopleSoftProcessing(frame, 30_000);
      const deadline = Date.now() + (opts.terminationJob ? 0 : 30_000);
      while (Date.now() < deadline) {
        await scrollToTransactionReadbackArea(frame).catch(() => false);
        const seen = await readTxnNumberFromDetailPage(frame);
        if (seen) {
          transactionNumber = seen;
          log.success(`[Submit] transaction id resolved after submit: ${seen}`);
          break;
        }
        await page.waitForTimeout(2_000);
      }
      if (!transactionNumber) {
        log.warn(
          "[Submit] the transaction id still had not resolved 30s after acknowledging the "
          + "confirmation — the submit may not have committed (the page can still read "
          + "'Transaction ID: NEW').",
        );
      }

      if (!opts.terminationJob && !transactionNumber && (employeeId || opts.personName)) {
        transactionNumber = await readLatestTransactionNumber(page, employeeId ?? "", {
          ...(opts.personName ? { personName: opts.personName } : {}),
        });
      }
    } else {
      log.warn(
        "No post-submit confirmation dialog could be acknowledged — the submit may not have been "
        + "committed. Verify the transaction in UCPath before treating this hire as filed.",
      );
    }

    if (!transactionNumber) {
      log.step("Transaction number not found — will need manual entry");
    }
  } catch (e) {
    log.step(`Transaction number extraction failed: ${errorMessage(e)}`);
  }

  if (opts.terminationJob) {
    if (!employeeId || !opts.terminationEffectiveDate || !opts.terminationComments) throw new Error("Termination receipt requires EID, job, date, and comments");
    let receiptTxn = "";
    try {
      const receipt = await findExistingTerminationForJob(page, employeeId, opts.terminationEffectiveDate, opts.terminationJob, opts.terminationComments);
      receiptTxn = receipt.txnNumber ?? "";
    } catch (e) {
      log.warn(`[Submit] in-progress receipt verification threw: ${errorMessage(e)} — attempting SS Smart HR recovery`);
    }
    if (!receiptTxn) {
      log.step(`[Submit] In-progress grid yielded no receipt — recovering via SS Smart HR for ${employeeId}/${opts.terminationJob.emplRecord}...`);
      try {
        const ssReceipt = await findTerminationTransactionStatus(page, employeeId, {
          job: opts.terminationJob,
          effectiveDate: opts.terminationEffectiveDate,
          expectedComments: opts.terminationComments,
        });
        if (ssReceipt.found && ssReceipt.transactionId) {
          log.success(`[Submit] Recovered submitted receipt ${ssReceipt.transactionId} from SS Smart HR`);
          receiptTxn = ssReceipt.transactionId;
        }
      } catch (e) {
        log.warn(`[Submit] SS Smart HR receipt recovery threw: ${errorMessage(e)}`);
      }
    }
    if (!receiptTxn) throw new Error(`Submitted termination for ${employeeId}/${opts.terminationJob.emplRecord} has no verified receipt; do not resubmit without checking UCPath`);
    transactionNumber = receiptTxn;
  }
  return { success: true, transactionNumber };
}

export async function readLatestTransactionNumber(
  page: Page,
  employeeId: string,
  opts: { personName?: string } = {},
): Promise<string> {
  log.step("Re-navigating to Smart HR Transactions...");
  await navigateToSmartHR(page);
  await clickSmartHRTransactions(page);
  const txnFrame = getContentFrame(page);

  const personName = opts.personName?.trim() ?? "";
  if (!employeeId && !personName) {
    log.warn("[Txn Readback] No EID and no name provided — cannot locate the submitted transaction");
    return "";
  }
  const rowKey = employeeId || personName;

  const deadline = Date.now() + 15_000;
  let linkText = "";
  while (!linkText && Date.now() < deadline) {
    try {
      linkText = (await findTransactionRowLinkByEid(txnFrame, employeeId, { personName })) ?? "";
    } catch (e) {
      log.warn(`[Txn Readback] Row scan threw while polling for ${rowKey} — retrying: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!linkText) await page.waitForTimeout(1_500);
  }
  if (!linkText) {
    log.step(`Transaction row for ${rowKey} not found after 15s poll`);
    return "";
  }

  log.step(`Clicking transaction row for ${rowKey} (link='${linkText}')`);
  const link = txnFrame.getByRole("link", { name: linkText });
  if (!(await clickIfPresent(link, {
    timeout: 5_000,
    label: "ucpath transaction row link",
  }))) {
    log.warn(`[Txn Readback] Row matched but link '${linkText}' disappeared before click`);
    return "";
  }
  await waitForPeopleSoftProcessing(txnFrame, 15_000);
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

  const continueBtn = smartHR.continueButton(txnFrame);
  if (!(await clickIfPresent(continueBtn, {
    timeout: 5_000,
    label: "ucpath transaction detail continue button",
  }))) return "";
  await waitForPeopleSoftProcessing(txnFrame, 15_000);
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

  await scrollToTransactionReadbackArea(txnFrame);
  const txnNumber = await readTxnNumberFromDetailPage(txnFrame);
  if (txnNumber) {
    log.step(`Transaction number: ${txnNumber}`);
    return txnNumber;
  }
  return "";
}

export interface ExistingTerminationResult {
  txnNumber: string | null;
  alreadyAtSmartHR: boolean;
}

export async function findExistingTerminationTransaction(
  page: Page,
  employeeId: string,
  effectiveDate: string,
  job?: SeparationJob,
  expectedComments?: string,
): Promise<ExistingTerminationResult> {
  if (job) return findExistingTerminationForJob(page, employeeId, effectiveDate, job, expectedComments);
  try {
    log.step(`[Txn Lookup] Checking for existing termination: eid='${employeeId}' effDate='${effectiveDate}'`);
    if (!employeeId) {
      log.warn(`[Txn Lookup] Empty EID — skipping pre-submit existence check`);
      return { txnNumber: null, alreadyAtSmartHR: false };
    }
    await navigateToSmartHR(page);
    await clickSmartHRTransactions(page);
    const frame = getContentFrame(page);

    const linkText = await findTransactionRowLinkByEid(frame, employeeId, {
      effectiveDate,
      requireTerminationAction: true,
    });
    if (!linkText) {
      log.step(`[Txn Lookup] No existing termination found for eid=${employeeId} date=${effectiveDate}`);
      return { txnNumber: null, alreadyAtSmartHR: true };
    }
    log.step(`[Txn Lookup] Matching row found (link='${linkText}') — reading txn #`);

    const link = frame.getByRole("link", { name: linkText });
    if ((await link.count().catch(() => 0)) === 0) {
      log.warn(`[Txn Lookup] Row matched but link '${linkText}' disappeared before click — treating as no match`);
      return { txnNumber: null, alreadyAtSmartHR: true };
    }
    await safeClick(link.first(), {
      timeout: 5_000,
      label: "ucpath existing transaction row link",
    });
    await waitForPeopleSoftProcessing(frame, 15_000);
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

    const continueBtn = smartHR.continueButton(frame);
    if ((await continueBtn.count().catch(() => 0)) === 0) {
      throw new Error(
        `[Txn Lookup] Continue button not found on the transaction detail page for eid=${employeeId} — ` +
        "cannot confirm whether an existing termination transaction exists",
      );
    }
    await safeClick(continueBtn.first(), {
      timeout: 5_000,
      label: "ucpath existing transaction continue button",
    });
    await waitForPeopleSoftProcessing(frame, 15_000);
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

    const txnNumber = await readTxnNumberFromDetailPage(frame);
    if (txnNumber) {
      log.success(`[Txn Lookup] Existing transaction #${txnNumber} found for eid=${employeeId}`);
      return { txnNumber, alreadyAtSmartHR: false };
    }
    log.warn(`[Txn Lookup] Matched row but couldn't extract Transaction ID from detail page — treating as no match`);
    return { txnNumber: null, alreadyAtSmartHR: false };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new Error(
      `[Txn Lookup] Existing-termination lookup threw for eid=${employeeId} effDate=${effectiveDate} — ` +
      `result unknown, refusing to report "no existing transaction found" (would clear the way for a ` +
      `duplicate termination): ${message}`,
      { cause: e },
    );
  }
}

export async function deletePendingTransaction(
  page: Page,
  employeeId: string,
): Promise<number> {
  try {
    log.step(`[Txn Delete] Deleting pending termination(s) for eid='${employeeId}'`);
    if (!employeeId) {
      log.warn(`[Txn Delete] Empty EID — skipping delete`);
      return 0;
    }
    await navigateToSmartHR(page);
    await clickSmartHRTransactions(page);
    const frame = getContentFrame(page);

    const checkedCount = await checkPendingTransactionRowsByEid(frame, employeeId);
    if (checkedCount === 0) {
      log.step(
        `[Txn Delete] No in-progress Terminatn row found for eid=${employeeId} — nothing to delete`,
      );
      return 0;
    }
    await page.waitForTimeout(1_000);

    await safeClick(smartHR.deleteSelectedTransactionsButton(frame), {
      timeout: 10_000,
      label: "ucpath delete selected transactions button",
    });
    await page.waitForTimeout(2_000);
    await waitForPeopleSoftProcessing(frame, 15_000);

    if (await dismissPeopleSoftDialog(page)) log.step("[Txn Delete] Confirmed delete dialog");
    await page.waitForTimeout(2_000);
    await waitForPeopleSoftProcessing(frame, 15_000);
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

    log.success(`[Txn Delete] Deleted ${checkedCount} pending termination row(s) for eid=${employeeId}`);
    return checkedCount;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new Error(
      `[Txn Delete] Pending-termination sweep threw for eid=${employeeId} — result unknown, refusing ` +
      `to report "0 pending rows" (would leave a stale pending termination in place for a fresh ` +
      `create to duplicate): ${message}`,
      { cause: e },
    );
  }
}

async function checkPendingTransactionRowsByEid(
  frame: FrameLocator,
  employeeId: string,
): Promise<number> {
  return await frame.locator("body").evaluate(
    (body, eid: string) => {
      let checked = 0;
      const tables = body.querySelectorAll("table");
      for (const table of Array.from(tables)) {
        for (const row of Array.from((table).rows)) {
          const rowText = row.textContent ?? "";
          if (!/Terminat/i.test(rowText)) continue;
          const hasEidCell = Array.from(row.cells).some(
            (c) => (c.textContent ?? "").trim() === eid,
          );
          if (!hasEidCell) continue;
          const checkbox = row.querySelector<HTMLInputElement>('input[type="checkbox"]');
          if (checkbox && !checkbox.checked) {
            checkbox.click();
            checked++;
          }
        }
      }
      return checked;
    },
    employeeId,
  );
}

export function rowMatchesTerminationEid(
  cellTexts: readonly string[],
  rowText: string,
  eid: string,
): boolean {
  return cellTexts.some((c) => c.trim() === eid) && /Terminat/i.test(rowText);
}

export const TXN_RECEIPT_ACCEPTED_STATUSES = ["Approved", "Manually Processed"] as const;

export const TXN_RECEIPT_PENDING_STATUSES = ["Pending"] as const;

export const TXN_RECEIPT_REFUSED_STATUSES = [
  "Denied",
  "Error",
  "Pushed Back",
  "Recycled",
  "Cancelled",
  "Canceled",
] as const;

export type PostSubmitTxnOutcome = "accepted" | "pending" | "refused" | "unknown";

export interface PostSubmitTxnReadback {
  transactionNumber: string;
  approvalStatus: string;
  outcome: PostSubmitTxnOutcome;
  submittedWithoutTxnNumber: boolean;
  accepted: boolean;
}

export function classifyTxnApprovalStatus(
  approvalStatus: string | null | undefined,
): PostSubmitTxnOutcome {
  const norm = (approvalStatus ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!norm) return "unknown";
  const has = (set: readonly string[]): boolean =>
    set.some((s) => s.toLowerCase() === norm);
  if (has(TXN_RECEIPT_ACCEPTED_STATUSES)) return "accepted";
  if (has(TXN_RECEIPT_PENDING_STATUSES)) return "pending";
  if (has(TXN_RECEIPT_REFUSED_STATUSES)) return "refused";
  return "unknown";
}

export function interpretPostSubmitTxnReadback(
  txnNumber: string | null | undefined,
  approvalStatus: string | null | undefined,
): PostSubmitTxnReadback {
  const normalizedNumber = (txnNumber ?? "").trim().toUpperCase();
  const normalizedStatus = (approvalStatus ?? "").replace(/\s+/g, " ").trim();
  if (!/^T\d{6,}$/.test(normalizedNumber)) {
    return {
      transactionNumber: "",
      approvalStatus: normalizedStatus,
      outcome: "unknown",
      submittedWithoutTxnNumber: true,
      accepted: false,
    };
  }
  const outcome = classifyTxnApprovalStatus(normalizedStatus);
  return {
    transactionNumber: normalizedNumber,
    approvalStatus: normalizedStatus,
    outcome,
    submittedWithoutTxnNumber: false,
    accepted: outcome === "accepted",
  };
}

export function extractSmartHrTransactionNumber(text: string): string | null {
  const normalized = text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ");
  const match =
    normalized.match(/Transaction\s+ID\s*:?\s*(T\d{6,})/i)
    ?? normalized.match(/Transaction\s*:?\s*(T\d{6,})/i)
    ?? normalized.match(/\b(T\d{6,})\b/i);
  return match?.[1]?.toUpperCase() ?? null;
}

async function readTxnNumberFromDetailPage(frame: FrameLocator): Promise<string | null> {
  const body = frame.locator("body");
  const bodyText = await body.innerText({ timeout: 5_000 }).catch(() => "");
  const textContent = await body.evaluate((el) => el.textContent ?? "").catch(() => "");
  return extractSmartHrTransactionNumber(`${bodyText}\n${textContent}`);
}

export async function scrollToTransactionReadbackArea(frame: FrameLocator): Promise<boolean> {
  return await frame.locator("body").evaluate((body) => {
    const markerRe = /Transaction\s*(?:ID)?\s*:|\bT\d{6,}\b/i;
    const all = Array.from(body.querySelectorAll<HTMLElement>("span, div, td, th, label, a, textarea"));
    const target = all.find((el) => markerRe.test(el.textContent ?? ""));
    if (target) {
      target.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
      return true;
    }
    const doc = body.ownerDocument;
    doc.defaultView?.scrollTo(0, Math.max(body.scrollHeight, doc.documentElement.scrollHeight));
    return false;
  }).catch(() => false);
}

async function findTransactionRowLinkByEid(
  frame: FrameLocator,
  employeeId: string,
  opts?: { effectiveDate?: string; requireTerminationAction?: boolean; personName?: string },
): Promise<string | null> {
  return await frame.locator("body").evaluate(
    (body, { eid, date, requireTerm, name }: { eid: string; date?: string; requireTerm?: boolean; name?: string }) => {
      const tables = body.querySelectorAll("table");
      for (const table of Array.from(tables)) {
        for (const row of Array.from((table).rows)) {
          const rowText = row.textContent ?? "";
          if (date && !rowText.includes(date)) continue;
          if (requireTerm && !/Terminat/i.test(rowText)) continue;
          const cells = Array.from(row.cells).map((c) => (c.textContent ?? "").trim());
          const matched = eid
            ? cells.some((c) => c === eid)
            : Boolean(name) && cells.some((c) => c.toUpperCase() === (name ?? "").toUpperCase());
          if (!matched) continue;
          const link = row.querySelector("a");
          const linkText = (link?.textContent ?? "").trim();
          if (!linkText) continue;
          return linkText;
        }
      }
      return null;
    },
    {
      eid: employeeId,
      date: opts?.effectiveDate,
      requireTerm: opts?.requireTerminationAction,
      name: opts?.personName,
    },
  );
}

export function parsePayRate(wage: string): string {
  const match = wage.match(/\$?\s*([\d,]*\d(?:\.\d+)?)/);
  if (!match) {
    throw new Error(
      `parsePayRate: no numeric rate found in wage string "${wage}" — refusing to submit an unparseable pay rate to UCPath`,
    );
  }
  const token = match[1];
  if (token.includes(",") && !/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(token)) {
    throw new Error(
      `parsePayRate: ambiguous digit separators in wage string "${wage}" — refusing to submit an unparseable pay rate to UCPath`,
    );
  }
  return token.replace(/,/g, "");
}

export function buildCommentsText(
  effectiveDate: string,
  recruitmentNumber: string,
  hasSsn = true,
): string {
  const base = `New Dining Student Hire Effective ${effectiveDate}. Job number #${recruitmentNumber}.`;
  if (!hasSsn) {
    return `${base} EE does not have an SSN yet, we will add it as soon as it is provided.`;
  }
  return base;
}

export function buildConcurrentHireCommentsText(
  effectiveDate: string,
  positionNumber: string,
  recruitmentNumber: string,
): string {
  return `Concurrent Hire as Dining Student Effective ${effectiveDate}. PCN ${positionNumber}. Job number #${recruitmentNumber}.`;
}


async function findExistingTerminationForJob(page: Page, eid: string, effectiveDate: string, job: SeparationJob, expectedComments?: string): Promise<ExistingTerminationResult> {
  matchesSeparationJob(job, job);
  if (!expectedComments?.trim()) throw new Error("Job-scoped termination lookup requires canonical comments");
  await navigateToSmartHR(page);
  await clickSmartHRTransactions(page);
  const frame = getContentFrame(page);
  await smartHR.createTransactionButton(frame).waitFor();
  const ids = await smartHR.transactionBody(frame).evaluate((body, { employeeId, targetDate }) => {
    const ids: string[] = [];
    for (const row of Array.from(body.querySelectorAll("tr"))) {
      const cells = Array.from(row.cells).map(c => (c.textContent ?? "").trim());
      if (!cells.includes(employeeId) || !cells.some(c => /^Terminat/i.test(c))) continue;
      if (targetDate && !row.textContent?.includes(targetDate)) continue;
      const link = row.querySelector<HTMLAnchorElement>('a[id^="NAME$"]');
      if (!link?.id) throw new Error("Termination row has no stable employee link");
      ids.push(link.id);
    }
    return ids;
  }, { employeeId: eid, targetDate: effectiveDate });
  const found: { txn: string; linkId: string }[] = [];
  for (const [index, id] of ids.entries()) {
    if (index > 0) { await navigateToSmartHR(page); await clickSmartHRTransactions(page); }
    await safeClick(smartHR.transactionLinkById(frame, id), { label: "exact termination row" });
    await waitForPeopleSoftProcessing(frame, 15_000);

    const dialogText = await readPeopleSoftDialogText(page);
    if (dialogText) {
      await dismissPeopleSoftDialog(page);
      throw new Error(`UCPath dialog on termination receipt row ${id}: "${dialogText}"`);
    }

    const employmentRecord = smartHR.employmentRecordSelect(frame);
    if (await employmentRecord.count() === 1) {
      await safeClick(smartHR.continueButton(frame), { label: "exact termination continue" });
      await waitForPeopleSoftProcessing(frame, 15_000);
      await page.waitForLoadState("networkidle");
    } else if (await jobDataSelectors.positionNumberInput(frame).count() !== 1) {
      const postDialog = await readPeopleSoftDialogText(page);
      if (postDialog) {
        await dismissPeopleSoftDialog(page);
        throw new Error(`UCPath dialog on termination receipt row ${id}: "${postDialog}"`);
      }
      throw new Error(
        `Termination receipt row ${id} did not open a verified job form: ` +
        "Employment Record Number and Position Number are both absent",
      );
    } else {
      log.step(`[Smart HR] Termination row ${id} opened its job form directly (single employment record)`);
    }

    const actual = await readTerminationJob(frame);
    if (actual.eid !== eid) throw new Error(`Termination grid changed: expected ${eid}, found ${actual.eid}`);
    if (!matchesSeparationJob(actual, job)) continue;
    if (actual.effectiveDate !== effectiveDate) throw new Error(`Existing termination for ${eid}/${job.emplRecord}/${job.positionNumber} has date ${actual.effectiveDate}, expected ${effectiveDate}; resolve before another submit`);
    const txn = await readTxnNumberFromDetailPage(frame);
    if (!txn) throw new Error(`Existing termination for ${eid}/${job.emplRecord} has no transaction number; do not create a duplicate draft`);
    const body = await smartHR.transactionBody(frame).innerText();
    if (!/\bPending\b/.test(body)) throw new Error(`Transaction ${txn} does not have a verified Pending receipt`);
    const comments = await commentsSelectors.commentsTextarea(frame).inputValue();
    const initiator = await commentsSelectors.initiatorCommentsTextarea(frame).inputValue();
    if (!comments.trim() || !initiator.trim() || (expectedComments !== undefined && (!commentsMatchTermination(comments, expectedComments) || !commentsMatchTermination(initiator, expectedComments)))) {
      throw new Error(`Transaction ${txn} is missing or has incorrect Comments / Initiator Comments; correct it before reuse`);
    }
    found.push({ txn, linkId: id });
  }
  if (found.length > 1) throw new Error(`Multiple pending terminations match ${eid}/${job.emplRecord}/${job.positionNumber}: ${found.map(row => row.txn).join(", ")}`);
  const match = found[0];
  if (match && match.linkId !== ids.at(-1)) {
    await navigateToSmartHR(page);
    await clickSmartHRTransactions(page);
    await safeClick(smartHR.transactionLinkById(frame, match.linkId), { label: "matching termination receipt" });
    await waitForPeopleSoftProcessing(frame, 15_000);
    const dialogText = await readPeopleSoftDialogText(page);
    if (dialogText) {
      await dismissPeopleSoftDialog(page);
      throw new Error(`UCPath dialog on termination receipt ${match.txn}: "${dialogText}"`);
    }
    const employmentRecord = smartHR.employmentRecordSelect(frame);
    if (await employmentRecord.count() === 1) {
      await safeClick(smartHR.continueButton(frame), { label: "matching termination receipt continue" });
      await waitForPeopleSoftProcessing(frame, 15_000);
      await page.waitForLoadState("networkidle");
    }
    await verifyTerminationJob(frame, eid, job, effectiveDate);
    if (await readTxnNumberFromDetailPage(frame) !== match.txn) throw new Error("Termination receipt changed during verification");
  }
  return { txnNumber: match?.txn ?? null, alreadyAtSmartHR: ids.length === 0 };
}
