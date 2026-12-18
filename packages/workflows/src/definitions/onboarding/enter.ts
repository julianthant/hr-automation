import { getJobEndDate } from "@hr-automation/services/config";
import type { Page } from "playwright";
import { mkdir } from "node:fs/promises";
import { log } from "@hr-automation/tracker/log";
import { ActionPlan } from "@hr-automation/systems/ucpath/action-plan";
import {
  TEMPLATE_ID,
  REASON_CODE,
  COMP_RATE_CODE,

  CONC_HIRE_TEMPLATE_ID,
  CONC_HIRE_REASON_CODE,
} from "./config.js";
import {
  navigateToSmartHR,
  getContentFrame,
  clickSmartHRTransactions,
  selectTemplate,
  enterEffectiveDate,
  clickCreateTransaction,
  selectReasonCode,
  fillPersonalData,
  clickJobDataTab,
  fillJobData,
  clickEarnsDistTab,
  clickEmployeeExperienceTab,
  clickPersonalDataTab,
  clickSaveAndSubmit,
  ssnLast4,
  parsePayRate,
  buildCommentsText,
  buildConcurrentHireCommentsText,
  waitForPeopleSoftProcessing,
  dismissPeopleSoftModalMask,
  waitForSaveEnabled,
  fillTransactionDetailsEmplId,
  acknowledgePersonIdExistsDialog,
  waitForJobDataForm,
  readPersonalDataLegalName,
  cancelTransactionDraft,
} from "@hr-automation/systems/ucpath";
import type { PersonalDataInput, JobDataInput } from "@hr-automation/systems/ucpath";
import { comments, smartHR } from "@hr-automation/systems/ucpath/selectors";
import type { EmployeeData } from "./schema.js";
import { ssnForUcpathEntry } from "@hr-automation/domain/identity/ssn";
import { isUcpathEmployeeId } from "@hr-automation/domain/identity/eid";
import { classifyNameSimilarity } from "@hr-automation/domain/matching/match";

async function captureStage(page: Page, order: number, label: string): Promise<void> {
  if (process.env.HR_ONBOARDING_CAPTURE_STEPS !== "1") return;
  const dir = ".screenshots/onboarding-process";
  await mkdir(dir, { recursive: true });
  const name = `${String(order).padStart(2, "0")}-${label}.png`;
  await page.screenshot({ path: `${dir}/${name}`, fullPage: true }).catch(() => {});
  log.step(`[Capture] ${name}`);
}


export function isOnOrAfter(candidate: string, floor: string): boolean {
  const parse = (value: string): number | null => {
    const m = value.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return null;
    const [, mm, dd, yyyy] = m;
    const month = Number(mm), day = Number(dd), year = Number(yyyy);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return Date.UTC(year, month - 1, day);
  };
  const a = parse(candidate);
  const b = parse(floor);
  if (a === null || b === null) return false;
  return a >= b;
}

export function buildJobDataInput(data: EmployeeData): JobDataInput {
  if (!data.appointment?.trim()) {
    throw new Error(
      `Cannot submit onboarding transaction without employeeClassification (data.appointment) `
      + `for ${data.firstName} ${data.lastName}`,
    );
  }
  const crmJobEndDate = data.expectedJobEndDate?.trim();
  const expectedJobEndDate = crmJobEndDate || getJobEndDate();
  if (crmJobEndDate) {
    log.step(`Expected Job End Date from CRM: ${crmJobEndDate}`);
  } else {
    log.step(`CRM had no Expected Job End Date — using the configured default ${expectedJobEndDate}`);
  }
  if (!isOnOrAfter(expectedJobEndDate, data.effectiveDate)) {
    throw new Error(
      `Expected Job End Date ${expectedJobEndDate} is BEFORE the effective date ${data.effectiveDate} `
      + `for ${data.firstName} ${data.lastName}. UCPath rejects this outright, so the transaction is `
      + `not attempted. Fix "Expected Job End Date" on the CRM UCPath Entry Sheet, or roll the `
      + `ANNUAL_DATES_END / Settings job-end-date default if CRM left it blank.`,
    );
  }

  return {
    positionNumber: data.positionNumber,
    employeeClassification: data.appointment,
    compRateCode: COMP_RATE_CODE,
    compensationRate: parsePayRate(data.wage),
    expectedJobEndDate,
  };
}

export function buildTransactionPlan(
  data: EmployeeData,
  page: Page,
  i9ProfileId?: string,
  options: {
    dryRun?: boolean;
    onTransactionNumber?: (txnNumber: string) => void;
    notMatchEids?: readonly string[];
  } = {},
): ActionPlan {
  const plan = new ActionPlan();

  plan.add(
    "Navigate to Smart HR page",
    () => navigateToSmartHR(page),
  );

  plan.add(
    "Click Smart HR Templates → Smart HR Transactions",
    () => clickSmartHRTransactions(page),
  );

  plan.add(
    `Select template ${TEMPLATE_ID}`,
    () => selectTemplate(getContentFrame(page), TEMPLATE_ID),
  );

  plan.add(
    `Enter effective date: ${data.effectiveDate}`,
    () => enterEffectiveDate(getContentFrame(page), data.effectiveDate),
  );

  plan.add(
    "Click Create Transaction",
    async () => {
      const result = await clickCreateTransaction(page, getContentFrame(page));
      if (!result.success) {
        throw new Error(result.error ?? "Transaction creation failed");
      }
    },
  );

  plan.add(
    "Capture: transaction-created",
    () => captureStage(page, 1, "transaction-created"),
  );

  plan.add(
    `Select reason: ${REASON_CODE}`,
    () => selectReasonCode(page, getContentFrame(page), REASON_CODE),
  );

  const enterableSsn = ssnForUcpathEntry(data.ssn);
  if (data.ssn && !enterableSsn) {
    log.warn(
      `SSN for ${data.firstName} ${data.lastName} begins 900-999 (ITIN range or the all-9s `
      + `"no SSN yet" placeholder) — UCPath rejects it, so the National ID is left BLANK and the `
      + `transaction comment records that no SSN is on file.`,
    );
  }
  const ssnDigits = enterableSsn ? enterableSsn.replace(/-/g, "") : undefined;
  const personalData: PersonalDataInput = {
    firstName: data.firstName,
    lastName: data.lastName,
    middleName: data.middleName,
    preferredFirstName: data.preferredFirstName,
    preferredLastName: data.preferredLastName,
    preferredMiddleName: data.preferredMiddleName,
    dob: data.dob ?? "",
    ssn: ssnDigits,
    address: data.address,
    addressLine2: data.addressLine2,
    city: data.city,
    state: data.state,
    postalCode: data.postalCode,
    phone: data.phone,
    email: data.email,
    i9ProfileId,
  };

  plan.add(
    "Fill personal data (name, DOB, SSN, address, phone, email, profile ID)",
    () => fillPersonalData(page, getContentFrame(page), personalData),
  );

  plan.add(
    "Capture: personal-data-filled",
    () => captureStage(page, 2, "personal-data-filled"),
  );

  const hasSsn = Boolean(enterableSsn);
  const commentsText = buildCommentsText(
    data.effectiveDate,
    data.recruitmentNumber ?? "N/A",
    hasSsn,
  );

  plan.add(
    "Fill comments",
    async () => {
      const frame = getContentFrame(page);
      await comments.commentsTextarea(frame).fill(commentsText, { timeout: 10_000 });
    },
  );

  plan.add(
    "Click Job Data tab",
    async () => {
      await clickJobDataTab(page, getContentFrame(page));
      log.step(`[TabWalk] Job Data loaded (tabs visited: Personal Data \u2713, Job Data \u2713)`);
    },
  );

  const jobData = buildJobDataInput(data);

  plan.add(
    "Fill job data (position, classification, comp rate, end date)",
    () => fillJobData(page, getContentFrame(page), jobData),
  );

  plan.add(
    "Capture: job-data-filled",
    () => captureStage(page, 3, "job-data-filled"),
  );

  plan.add(
    "Click Earns Dist tab",
    async () => {
      await clickEarnsDistTab(page, getContentFrame(page));
      log.step(`[TabWalk] Earns Dist loaded (tabs visited: Personal Data \u2713, Job Data \u2713, Earns Dist \u2713)`);
    },
  );

  plan.add(
    "Capture: earns-dist",
    () => captureStage(page, 4, "earns-dist"),
  );

  plan.add(
    "Click Employee Experience tab",
    async () => {
      await clickEmployeeExperienceTab(page, getContentFrame(page));
      log.step(`[TabWalk] Employee Experience loaded (tabs visited: Personal Data \u2713, Job Data \u2713, Earns Dist \u2713, Employee Experience \u2713)`);
    },
  );

  plan.add(
    "Capture: employee-experience",
    () => captureStage(page, 5, "employee-experience"),
  );

  plan.add(
    "Fill initiator comments",
    async () => {
      const frame = getContentFrame(page);
      await comments.initiatorCommentsTextarea(frame).fill(commentsText, { timeout: 10_000 });
      log.step(`[TabWalk] Initiator Comments filled (${commentsText.length} chars)`);
    },
  );

  if (options.dryRun) {
    plan.add(
      "Probe Save and Submit state on the last tab (before returning to Personal Data)",
      async () => {
        const enabled = await smartHR
          .saveAndSubmitButton(getContentFrame(page))
          .isEnabled()
          .catch(() => false);
        log.step(
          `[SaveProbe] after full tab walk, still on Employee Experience: Save and Submit `
          + `${enabled ? "ENABLED" : "DISABLED"}`,
        );
      },
    );
  }

  plan.add(
    "Click Personal Data tab",
    async () => {
      const frame = getContentFrame(page);
      await dismissPeopleSoftModalMask(page);
      await smartHR.tab.personalData(frame).click({ timeout: 10_000 });
      await page.waitForTimeout(3_000);
      await waitForPeopleSoftProcessing(frame, 10_000);
      log.success("Personal Data tab loaded (all tabs visited)");
      log.step(`[TabWalk] Personal Data re-clicked — all 4 tabs visited, Save should now be enabled`);
      if (options.dryRun) {
        const enabled = await smartHR
          .saveAndSubmitButton(frame)
          .isEnabled()
          .catch(() => false);
        log.step(
          `[SaveProbe] after returning to Personal Data: Save and Submit `
          + `${enabled ? "ENABLED" : "DISABLED"}`,
        );
      }
    },
  );

  plan.add(
    "Capture: before submit (back on Personal Data)",
    () => captureStage(page, 6, "before-submit-personal-data"),
  );

  if (options.dryRun) {
    log.warn(
      "DRY RUN: transaction form will be filled completely, then STOP before Save and Submit "
      + "(an unsubmitted draft is left in UCPath).",
    );
    plan.add(
      "Verify Save and Submit is enabled (dry run — button NOT clicked)",
      async () => {
        await dismissPeopleSoftModalMask(page);
        await waitForSaveEnabled(smartHR.saveAndSubmitButton(getContentFrame(page)), {
          timeoutMs: 15_000,
        });
        log.success(
          "DRY RUN: Save and Submit is ENABLED (clickable, not greyed out) — the transaction is "
          + "complete and would submit. Not clicking it.",
        );
      },
    );
    return plan;
  }

  plan.add(
    "Save and Submit transaction",
    async () => {
      const result = await clickSaveAndSubmit(page, getContentFrame(page), undefined, {
        personName: `${data.preferredFirstName || data.firstName} ${data.preferredLastName || data.lastName}`.trim(),
        hireIdentity: {
          ssnLast4: ssnLast4(ssnForUcpathEntry(data.ssn)),
          dob: data.dob,
        },
        notMatchEids: options.notMatchEids ?? [],
      });
      await captureStage(page, 7, "after-save-and-submit");
      if (!result.success) {
        throw new Error(result.error ?? "Save and Submit failed");
      }
      if (result.transactionNumber) {
        options.onTransactionNumber?.(result.transactionNumber);
      }
    },
  );

  return plan;
}

export function buildConcurrentHirePlan(
  data: EmployeeData,
  page: Page,
  emplId: string,
  options: {
    dryRun?: boolean;
    onTransactionNumber?: (txnNumber: string) => void;
    eidApproved?: boolean;
  } = {},
): ActionPlan {
  const expectedName = `${data.firstName} ${data.lastName}`.trim();
  if (!isUcpathEmployeeId(emplId)) {
    throw new Error(
      `Cannot build a UC_CONC_HIRE concurrent-hire plan for ${expectedName} without a valid `
      + `UCPath Empl ID (got '${emplId || "<empty>"}') — the rehire mode needs the matched person's EID.`,
    );
  }
  const plan = new ActionPlan();

  plan.add("Navigate to Smart HR page", () => navigateToSmartHR(page));
  plan.add(
    "Click Smart HR Templates → Smart HR Transactions",
    () => clickSmartHRTransactions(page),
  );
  plan.add(
    `Select template ${CONC_HIRE_TEMPLATE_ID}`,
    () => selectTemplate(getContentFrame(page), CONC_HIRE_TEMPLATE_ID),
  );
  plan.add(
    `Enter effective date: ${data.effectiveDate}`,
    () => enterEffectiveDate(getContentFrame(page), data.effectiveDate),
  );
  plan.add(
    "Click Create Transaction",
    async () => {
      const result = await clickCreateTransaction(page, getContentFrame(page));
      if (!result.success) {
        throw new Error(result.error ?? "Transaction creation failed");
      }
    },
  );

  plan.add(
    `Enter Empl ID ${emplId} and verify the resolved name is ${expectedName}`,
    async () => {
      const resolved = await fillTransactionDetailsEmplId(page, getContentFrame(page), emplId);
      const tier = classifyNameSimilarity(expectedName, resolved);
      if (tier === "different") {
        throw new Error(
          `Empl ID ${emplId} resolved to "${resolved}" on "Enter Transaction Details", which does NOT `
          + `match the CRM person "${expectedName}" — refusing to file a concurrent hire against the `
          + `wrong person. Verify the Empl ID in Person Org Summary.`,
        );
      }
      log.success(`Empl ID ${emplId} → "${resolved}" matches "${expectedName}" (${tier})`);
    },
  );
  plan.add(
    `Select reason: ${CONC_HIRE_REASON_CODE}`,
    () => selectReasonCode(page, getContentFrame(page), CONC_HIRE_REASON_CODE),
  );
  plan.add(
    `Acknowledge "Person ID ${emplId} already exists" → continue with this Person ID`,
    async () => { await acknowledgePersonIdExistsDialog(page, emplId); },
  );
  plan.add(
    "Wait for the transaction form (lands on Job Data)",
    () => waitForJobDataForm(getContentFrame(page)),
  );
  plan.add(
    "Capture: transaction-created",
    () => captureStage(page, 1, "conc-hire-transaction-created"),
  );

  const jobData = buildJobDataInput(data);
  plan.add(
    "Fill job data (position, classification, comp rate, end date)",
    () => fillJobData(page, getContentFrame(page), jobData),
  );

  const commentsText = buildConcurrentHireCommentsText(
    data.effectiveDate,
    data.positionNumber,
    data.recruitmentNumber ?? "N/A",
  );
  plan.add(
    "Fill comments",
    async () => {
      const frame = getContentFrame(page);
      await comments.commentsTextarea(frame).fill(commentsText, { timeout: 10_000 });
      log.step(`[TabWalk] Comments filled: ${commentsText}`);
    },
  );
  plan.add(
    "Capture: job-data-filled",
    () => captureStage(page, 2, "conc-hire-job-data-filled"),
  );

  plan.add(
    "Click Earns Dist tab",
    async () => {
      await clickEarnsDistTab(page, getContentFrame(page));
      log.step("[TabWalk] Earns Dist loaded (tabs visited: Job Data ✓, Earns Dist ✓)");
    },
  );

  plan.add(
    "Click Personal Data tab and verify the pre-filled legal name",
    async () => {
      const frame = getContentFrame(page);
      await clickPersonalDataTab(page, frame);
      const legal = await readPersonalDataLegalName(frame);
      const legalName = `${legal.firstName} ${legal.lastName}`.trim();
      const tier = classifyNameSimilarity(expectedName, legalName);
      if (tier === "different") {
        if (options.eidApproved) {
          log.step(
            `[TabWalk] Personal Data loaded — legal name "${legalName}" accepted via operator-approved `
            + `EID review for Empl ID ${emplId} (CRM expected "${expectedName}"); all 3 tabs visited`,
          );
        } else {
          throw new Error(
            `Personal Data tab is pre-filled for "${legalName}" (Empl ID ${emplId}), which does NOT match `
            + `the CRM person "${expectedName}" — refusing to submit a concurrent hire for the wrong person.`,
          );
        }
      } else {
        log.step(`[TabWalk] Personal Data loaded — legal name "${legalName}" matches (${tier}); all 3 tabs visited`);
      }
    },
  );

  plan.add(
    "Fill initiator comments",
    async () => {
      const frame = getContentFrame(page);
      await comments.initiatorCommentsTextarea(frame).fill(commentsText, { timeout: 10_000 });
      log.step(`[TabWalk] Initiator Comments filled (${commentsText.length} chars)`);
    },
  );
  plan.add(
    "Capture: before submit (Personal Data)",
    () => captureStage(page, 3, "conc-hire-before-submit"),
  );

  if (options.dryRun) {
    log.warn(
      "DRY RUN: concurrent-hire form will be filled completely, Save and Submit asserted ENABLED, "
      + "then the draft is CANCELLED (nothing is submitted, no draft is left).",
    );
    plan.add(
      "Verify Save and Submit is enabled (dry run — button NOT clicked)",
      async () => {
        await dismissPeopleSoftModalMask(page);
        await waitForSaveEnabled(smartHR.saveAndSubmitButton(getContentFrame(page)), {
          timeoutMs: 15_000,
        });
        log.success(
          "DRY RUN: Save and Submit is ENABLED (clickable, not greyed out) — the concurrent hire is "
          + "complete and would submit. Not clicking it.",
        );
      },
    );
    return plan;
  }

  plan.add(
    "Save and Submit transaction",
    async () => {
      const result = await clickSaveAndSubmit(page, getContentFrame(page), emplId, {
        personName: expectedName,
      });
      await captureStage(page, 4, "conc-hire-after-save-and-submit");
      if (!result.success) {
        throw new Error(result.error ?? "Save and Submit failed");
      }
      if (result.transactionNumber) {
        options.onTransactionNumber?.(result.transactionNumber);
      }
    },
  );

  return plan;
}

export async function cancelConcurrentHireDraft(page: Page): Promise<void> {
  await cancelTransactionDraft(page, getContentFrame(page));
}
