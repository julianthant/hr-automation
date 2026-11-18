import type { Page, FrameLocator } from "playwright";
import { ActionPlan } from "../../systems/ucpath/action-plan.js";
import { waitForSaveEnabled } from "../../systems/ucpath/index.js";
import { dismissPeopleSoftModalMask, safeClick } from "../../systems/common/index.js";
import { getContentFrame, readPeopleSoftDialogText } from "../../systems/ucpath/navigate.js";
import { payPathActions, hrTasks, smartHR } from "../../systems/ucpath/selectors.js";
import { log } from "../../utils/log.js";
import { UCPATH_SMART_HR_URL, TIMEOUTS } from "../../config.js";
import { gotoWithRetry } from "../../infra/browser/launch.js";
import type { WorkStudyInput } from "./schema.js";

/** Mutable context populated during plan execution. */
export interface WorkStudyContext {
  employeeName: string;
  job?: NonNullable<ReturnType<typeof parsePayPathJob>>;
  receipt?: NonNullable<ReturnType<typeof parsePayPathReceipt>>;
  captureDryRun?: (label: string) => Promise<void>;
}

// --- Helpers ---

async function waitForPageReady(page: Page): Promise<void> {
  await page.waitForTimeout(3_000);
  await page.waitForLoadState("networkidle", { timeout: TIMEOUTS.navigation }).catch(() => {});
}

function buildCommentsText(effectiveDate: string): string {
  return `Updated pool id to F per work study award ${effectiveDate}`;
}

export function parsePayPathJob(text: string) {
  const identity = text.match(/\bEmpl ID\s+Empl Record\s+(\d+)\s+(\d+)\b/);
  const position = text.match(/\bPosition Number:\s*(\d+)\b/);
  if (!identity || !position) return null;
  return { emplId: identity[1], emplRecord: identity[2], positionNumber: position[1] };
}

export function parsePayPathReceipt(text: string, emplId: string, emplRecord: string) {
  const submission = text.match(/\bTransaction ID\s*:?\s*(P\d{6,})\s+Workflow Status\s*:?\s*Submitted\s+Request Status\s*:?\s*(Pending Approval|Approved)\b/i);
  const approval = text.match(/\bTransaction:\s*(P\d{6,}),\s*ID:\s*(\d+),\s*Empl Record:\s*(\d+)\b/i);
  if (!submission || !approval || submission[1] !== approval[1] || approval[2] !== emplId || approval[3] !== emplRecord) {
    return null;
  }
  return { transactionNumber: submission[1], requestStatus: submission[2] };
}

// --- Navigation ---

/**
 * Navigate to the PayPath Actions page via the HR Tasks Activity Guide sidebar.
 * Must go through the sidebar so the content loads inside the PeopleSoft iframe.
 * SELECTOR: verified via playwright-cli 2026-03-17
 */
async function navigateToPayPathActions(page: Page): Promise<void> {
  log.step("Navigating to HR Tasks...");
  // gotoWithRetry refreshes through transient "site didn't load" failures
  // (network hiccups, navigation timeouts) instead of a one-shot goto.
  await gotoWithRetry(page, UCPATH_SMART_HR_URL, hrTasks.payPathLink(page));
  await waitForPageReady(page);

  // Click PayPath/Additional Pay in sidebar to expand sub-items
  log.step("Expanding PayPath/Additional Pay...");
  await hrTasks.payPathLink(page).click({ timeout: TIMEOUTS.normal });
  await page.waitForTimeout(TIMEOUTS.uiSettle);

  // Click PayPath Actions sub-item
  log.step("Clicking PayPath Actions...");
  await hrTasks.payPathActionsLink(page).click({ timeout: TIMEOUTS.normal });
  await waitForPageReady(page);
  log.success("PayPath Actions search page loaded");
}

async function searchEmployee(
  page: Page,
  frame: FrameLocator,
  input: WorkStudyInput,
  ctx: WorkStudyContext,
): Promise<void> {
  const { emplId, emplRecord, positionNumber } = input;
  log.step(`Searching for Empl ID: ${emplId}...`);
  await payPathActions.emplIdInput(frame).fill(emplId, { timeout: TIMEOUTS.normal });
  if (emplRecord !== undefined) {
    await payPathActions.emplRecordInput(frame).fill(emplRecord, { timeout: TIMEOUTS.normal });
  }
  log.step("Search criteria filled. Clicking Search.");
  await payPathActions.searchButton(frame).click({ timeout: TIMEOUTS.normal });
  // PeopleSoft reloads the iframe content after search — wait for the
  // resulting employee-name readback to render instead of a blind flat pause
  // (best-effort: the "payroll in progress" alert branch below can render
  // instead, in which case this simply times out and falls through to it).
  await payPathActions.employeeNameDisplay(frame)
    .waitFor({ state: "visible", timeout: TIMEOUTS.normal })
    .catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: TIMEOUTS.navigation }).catch(() => {});

  // Dismiss any PeopleSoft alert dialog (e.g. "payroll in progress" warning).
  // Fail-loud rule: never OK an alert unread. No message-text selector is
  // registered for this dialog (only the OK button), so we can't quote its
  // contents here — NEEDS-LIVE: map the dialog's message-text element via
  // playwright-cli, add it to `payPathActions` in selectors.ts, then log the
  // actual text instead of this generic warning.
  const okBtn = payPathActions.alertOkButton(page);
  if (await okBtn.isVisible({ timeout: TIMEOUTS.uiSettle }).catch(() => false)) {
    log.warn(
      `PeopleSoft alert dialog present for Empl ID ${emplId} — dismissing unread (no message-text selector available; see NEEDS-LIVE note above)`,
    );
    await okBtn.click({ timeout: TIMEOUTS.fast });
    await page.waitForTimeout(TIMEOUTS.uiSettle);
  }

  await payPathActions.effectiveDateInput(frame).waitFor({ state: "visible", timeout: TIMEOUTS.normal });
  const job = parsePayPathJob(await smartHR.transactionBody(frame).innerText({ timeout: TIMEOUTS.fast }));
  if (
    !job || job.emplId !== emplId ||
    (emplRecord !== undefined && job.emplRecord !== emplRecord) ||
    (positionNumber !== undefined && job.positionNumber !== positionNumber)
  ) {
    throw new Error(`PayPath loaded a different or unreadable job for EID ${emplId} (record ${emplRecord ?? "unspecified"}, position ${positionNumber ?? "unspecified"}). Found ${JSON.stringify(job)}.`);
  }
  ctx.job = job;
  const employeeName = await payPathActions.employeeNameDisplay(frame).textContent({ timeout: TIMEOUTS.fast });
  const name = employeeName?.trim();
  if (name && name !== "Name") ctx.employeeName = name;
  log.success(`PayPath job confirmed for EID ${job.emplId}, record ${job.emplRecord}, position ${job.positionNumber}.`);
}

async function collapseSidebar(page: Page): Promise<void> {
  const sidebarBtn = smartHR.sidebarNavigationToggle(page);
  const isExpanded = await sidebarBtn.getAttribute("aria-expanded").catch(() => null);
  if (isExpanded === "true") {
    log.step("Collapsing sidebar...");
    await sidebarBtn.click({ timeout: TIMEOUTS.fast });
    await page.waitForTimeout(1_000);
  }
}

// --- Position Data tab ---

async function fillPositionData(
  _page: Page,
  frame: FrameLocator,
  effectiveDate: string,
): Promise<void> {
  log.step("Filling Position Data tab...");

  log.step(`  Effective Date: ${effectiveDate}`);
  await payPathActions.effectiveDateInput(frame)
    .fill(effectiveDate, { timeout: 20_000 });

  log.step("  Position Change Reason: JRL");
  await payPathActions.positionChangeReasonInput(frame)
    .fill("JRL", { timeout: TIMEOUTS.normal });

  log.step("  Position Pool: F");
  await payPathActions.positionPoolInput(frame)
    .fill("F", { timeout: TIMEOUTS.normal });

  log.success("Position Data filled");
}

// --- Job Data tab ---

async function clickJobDataTab(page: Page, frame: FrameLocator): Promise<void> {
  log.step("Clicking Job Data tab...");
  await payPathActions.jobDataTab(frame).click({ timeout: TIMEOUTS.normal });
  await waitForPageReady(page);
  log.success("Job Data tab loaded");
}

async function fillJobDataComments(
  frame: FrameLocator,
  comments: string,
): Promise<void> {
  log.step(`  Job Data Comments: ${comments}`);
  await payPathActions.jobDataCommentsInput(frame)
    .fill(comments, { timeout: TIMEOUTS.normal });
  log.success("Job Data Comments filled");
}

// --- Additional Pay Data tab ---

async function clickAdditionalPayTab(page: Page, frame: FrameLocator): Promise<void> {
  log.step("Clicking Additional Pay Data tab...");
  await payPathActions.additionalPayDataTab(frame).click({ timeout: TIMEOUTS.normal });
  await waitForPageReady(page);
  log.success("Additional Pay Data tab loaded");
}

async function fillInitiatorComments(
  frame: FrameLocator,
  comments: string,
): Promise<void> {
  log.step(`  Initiator's Comments: ${comments}`);
  await payPathActions.initiatorsCommentsInput(frame)
    .fill(comments, { timeout: TIMEOUTS.normal });
  log.success("Initiator's Comments filled");
}

// --- ActionPlan builder ---

/**
 * Build an ActionPlan for the Work Study PayPath transaction.
 *
 * Steps:
 *  1. Navigate to PayPath Actions
 *  2. Collapse sidebar
 *  3. Search for employee by Empl ID
 *  4. Fill Position Data: effective date, reason JRL, pool F
 *  5. Click Job Data tab
 *  6. Fill Job Data Comments
 *  7. Click Additional Pay Data tab
 *  8. Fill Initiator's Comments
 *  9. Verify submit readiness for a dry run or save and submit for a live run
 */
export function buildWorkStudyPlan(
  input: WorkStudyInput,
  page: Page,
  ctx: WorkStudyContext,
): ActionPlan {
  const plan = new ActionPlan();
  const comments = buildCommentsText(input.effectiveDate);
  const capture = input.dryRun ? ctx.captureDryRun : undefined;

  plan.add(
    "Navigate to PayPath Actions",
    () => navigateToPayPathActions(page),
  );

  plan.add(
    "Collapse sidebar",
    () => collapseSidebar(page),
  );

  plan.add(
    `Search for Empl ID: ${input.emplId}`,
    () => searchEmployee(page, getContentFrame(page), input, ctx),
  );

  plan.add(
    `Fill Position Data (eff date: ${input.effectiveDate}, reason: JRL, pool: F)`,
    async () => {
      await fillPositionData(page, getContentFrame(page), input.effectiveDate);
      await capture?.("work-study-dry-run-position-data");
    },
  );

  plan.add(
    "Click Job Data tab",
    () => clickJobDataTab(page, getContentFrame(page)),
  );

  plan.add(
    `Fill Job Data Comments: ${comments}`,
    async () => {
      await fillJobDataComments(getContentFrame(page), comments);
      await capture?.("work-study-dry-run-job-data");
    },
  );

  plan.add(
    "Click Additional Pay Data tab",
    () => clickAdditionalPayTab(page, getContentFrame(page)),
  );

  plan.add(
    `Fill Initiator's Comments: ${comments}`,
    async () => {
      await fillInitiatorComments(getContentFrame(page), comments);
      await capture?.("work-study-dry-run-additional-pay-data");
    },
  );

  if (input.dryRun) {
    plan.add("Verify PayPath is ready to submit", () =>
      waitForSaveEnabled(payPathActions.saveAndSubmitButton(getContentFrame(page))),
    );
    return plan;
  }

  plan.add(
    "Save and Submit",
    async () => {
      if (!ctx.job) throw new Error(`PayPath job check is missing for EID ${input.emplId}.`);
      const frame = getContentFrame(page);
      const button = payPathActions.saveAndSubmitButton(frame);
      await dismissPeopleSoftModalMask(page);
      await waitForSaveEnabled(button);
      await safeClick(button, { label: "PayPath Save and Submit" });
      const body = smartHR.transactionBody(frame);
      try {
        await body.filter({ hasText: /\bTransaction:\s*P\d{6,},\s*ID:/i })
          .waitFor({ state: "visible", timeout: TIMEOUTS.navigation });
      } catch (cause) {
        const dialog = await readPeopleSoftDialogText(page);
        throw new Error(`PayPath did not show a receipt for EID ${input.emplId}, record ${ctx.job.emplRecord}. ${dialog || "Check UCPath before retrying."}`, { cause });
      }
      const receipt = parsePayPathReceipt(await body.innerText({ timeout: TIMEOUTS.fast }), input.emplId, ctx.job.emplRecord);
      if (!receipt) throw new Error(`PayPath receipt did not verify submission for EID ${input.emplId}, record ${ctx.job.emplRecord}. Check UCPath before retrying.`);
      ctx.receipt = receipt;
      log.success(`PayPath transaction ${receipt.transactionNumber} submitted. ${receipt.requestStatus}.`);
    },
  );

  return plan;
}
