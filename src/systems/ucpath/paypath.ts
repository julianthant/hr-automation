import { setTimeout as sleep } from "node:timers/promises";
import type { FrameLocator, Locator, Page } from "playwright";
import { UCPATH_SMART_HR_URL, TIMEOUTS } from "@hr-automation/services/config";
import { gotoWithRetry } from "@hr-automation/browser/launch";
import { log } from "@hr-automation/tracker/log";
import { dismissPeopleSoftModalMask, safeClick, safeFill } from "../common/index.js";
import { collapseSidebar, getContentFrame, readPeopleSoftDialogText, waitForPeopleSoftProcessing } from "./navigate.js";
import { hrTasks, payPathActions, smartHR } from "./selectors.js";
import { waitForSaveEnabled } from "./transaction.js";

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

/**
 * Navigate to the PayPath Actions page via the HR Tasks Activity Guide sidebar.
 * Must go through the sidebar so the content loads inside the PeopleSoft iframe.
 * SELECTOR: verified via playwright-cli 2026-03-17
 */
export async function navigateToPayPathActions(page: Page): Promise<void> {
  log.step("Navigating to HR Tasks...");
  // gotoWithRetry refreshes through transient "site didn't load" failures
  // (network hiccups, navigation timeouts) instead of a one-shot goto.
  await gotoWithRetry(page, UCPATH_SMART_HR_URL, hrTasks.payPathLink(page));

  // Click PayPath/Additional Pay in sidebar to expand sub-items
  log.step("Expanding PayPath/Additional Pay...");
  await hrTasks.payPathLink(page).click({ timeout: TIMEOUTS.normal });

  // Click PayPath Actions sub-item
  log.step("Clicking PayPath Actions...");
  await hrTasks.payPathActionsLink(page).click({ timeout: TIMEOUTS.normal });
  await payPathActions.emplIdInput(getContentFrame(page)).waitFor({ state: "visible", timeout: TIMEOUTS.navigation });
  log.success("PayPath Actions search page loaded");
}

export async function submitPayPath(page: Page, job: { emplId: string; emplRecord: string }) {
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
    throw new Error(`PayPath did not show a receipt for EID ${job.emplId}, record ${job.emplRecord}. ${dialog || "Check UCPath before retrying."}`, { cause });
  }
  const receipt = parsePayPathReceipt(await body.innerText({ timeout: TIMEOUTS.fast }), job.emplId, job.emplRecord);
  if (!receipt) throw new Error(`PayPath receipt did not verify submission for EID ${job.emplId}, record ${job.emplRecord}. Check UCPath before retrying.`);
  return receipt;
}

export interface PayPathJob {
  emplId: string;
  emplRecord: string;
  positionNumber: string;
}

export async function openPayPathJob(page: Page, expected: PayPathJob): Promise<void> {
  await navigateToPayPathActions(page);
  await collapseSidebar(page, { onlyIfExpanded: true });
  const frame = getContentFrame(page);
  await safeFill(payPathActions.emplIdInput(frame), expected.emplId, { label: "PayPath Empl ID" });
  await safeFill(payPathActions.emplRecordInput(frame), expected.emplRecord, { label: "PayPath Empl Record" });
  await safeClick(payPathActions.searchButton(frame), { label: "PayPath Search" });
  await waitForPeopleSoftProcessing(frame);
  const dialog = await readPeopleSoftDialogText(page);
  if (dialog || await payPathActions.alertOkButton(page).isVisible()) {
    throw new Error(`PayPath alert for EID ${expected.emplId}: ${dialog || "Open UCPath to review the alert"}`);
  }
  await payPathActions.jobDataTab(frame).waitFor({ state: "visible", timeout: TIMEOUTS.normal });
  const body = await smartHR.transactionBody(frame).innerText({ timeout: TIMEOUTS.fast });
  const shown = parsePayPathJob(body);
  if (shown?.emplId !== expected.emplId || shown.emplRecord !== expected.emplRecord || shown.positionNumber !== expected.positionNumber) {
    throw new Error(`PayPath loaded a different or unreadable job for EID ${expected.emplId}, record ${expected.emplRecord}, position ${expected.positionNumber}`);
  }
  if (/\bTransaction ID\s*:?\s*P\d{6,}\b/i.test(body)) {
    throw new Error(`PayPath already shows a transaction for EID ${expected.emplId}, record ${expected.emplRecord}. Review the existing transaction in UCPath.`);
  }
}

async function commitJobField(frame: FrameLocator, input: Locator, value: string, label: string): Promise<void> {
  await safeFill(input, value, { label });
  await input.press("Tab", { timeout: TIMEOUTS.normal });
  await waitForPeopleSoftProcessing(frame);
}

async function waitForPayPathDate(date: Locator, body: Locator, expected: string): Promise<void> {
  const deadline = Date.now() + TIMEOUTS.normal;
  for (;;) {
    const actual = await date.isVisible()
      ? await date.inputValue({ timeout: TIMEOUTS.fast })
      : /^\s*Effective Date:\s*(\d{2}\/\d{2}\/\d{4})\b/m.exec(await body.innerText({ timeout: TIMEOUTS.fast }))?.[1];
    if (actual === expected) return;
    if (Date.now() >= deadline) {
      throw new Error(`PayPath Job Data shows effective date ${JSON.stringify(actual)}. Expected ${expected}.`);
    }
    await sleep(250);
  }
}

export async function preparePayPathRateChange(
  page: Page,
  data: { effectiveDate: string; oldRate: number; newRate: number; comment: string },
  captureJobData: () => Promise<void>,
): Promise<void> {
  const frame = getContentFrame(page);
  const jobData = payPathActions.jobDataTab(frame);
  const additionalPay = payPathActions.additionalPayDataTab(frame);
  // Position Data does not show the status of a previously submitted PayPath request.
  await safeClick(additionalPay, { label: "PayPath transaction status tab" });
  const body = smartHR.transactionBody(frame);
  const transactionId = /\bTransaction ID\s*:?\s*(NEW|P\d{6,})\b/i;
  await body.filter({ hasText: transactionId }).waitFor({ state: "visible", timeout: TIMEOUTS.normal });
  const statusText = await body.innerText({ timeout: TIMEOUTS.fast });
  const id = transactionId.exec(statusText)?.[1];
  if (!id) throw new Error("PayPath did not show a transaction ID or NEW status");
  if (id.toUpperCase() !== "NEW") {
    const status = /\bRequest Status\s*:?\s*(Pending Approval|Approved)\b/i.exec(statusText)?.[1];
    throw new Error(`UCPath opened existing PayPath transaction ${id}${status ? ` (${status})` : ""}. Review the existing request before starting a pay increase.`);
  }

  await safeClick(jobData, { label: "PayPath Job Data tab" });
  await waitForPeopleSoftProcessing(frame);
  const date = payPathActions.effectiveDateInput(frame);
  const action = payPathActions.jobActionInput(frame);
  const reason = payPathActions.jobActionReasonInput(frame);
  const rate = payPathActions.jobCompRateInput(frame);
  const jobComment = payPathActions.jobDataCommentsInput(frame);

  await commitJobField(frame, action, "PAY", "PayPath action");
  await commitJobField(frame, reason, "EQU", "PayPath action reason");
  await commitJobField(frame, date, data.effectiveDate, "PayPath Job Data effective date");
  await waitForPayPathDate(date, body, data.effectiveDate);
  const priorRate = await rate.inputValue({ timeout: TIMEOUTS.normal });
  if (Number(priorRate) !== data.oldRate) {
    throw new Error(`PayPath Comp Rate is ${JSON.stringify(priorRate)}. Expected ${data.oldRate.toFixed(2)} before applying the increase.`);
  }
  await commitJobField(frame, rate, data.newRate.toFixed(2), "PayPath Comp Rate");
  await commitJobField(frame, jobComment, data.comment, "PayPath Job Data Comments");
  await safeClick(additionalPay, { label: "PayPath Additional Pay Data tab" });
  const initiatorComment = payPathActions.initiatorsCommentsInput(frame);
  await commitJobField(frame, initiatorComment, data.comment, "PayPath Initiator's Comments");

  await safeClick(jobData, { label: "PayPath Job Data verification tab" });
  await action.waitFor({ state: "visible", timeout: TIMEOUTS.normal });
  // A sequenced date can return as read-only text after Job Data reloads.
  await waitForPayPathDate(date, body, data.effectiveDate);
  const [enteredAction, enteredReason, enteredRate, enteredComment] = await Promise.all(
    [action, reason, rate, jobComment].map((field) => field.inputValue({ timeout: TIMEOUTS.normal })),
  );
  if (enteredAction !== "PAY" || enteredReason !== "EQU" || Number(enteredRate) !== data.newRate ||
      enteredComment !== data.comment) {
    throw new Error("PayPath Job Data did not retain PAY/EQU, the rate, or the comment");
  }
  await captureJobData();

  await safeClick(additionalPay, { label: "PayPath Additional Pay Data verification tab" });
  await waitForPeopleSoftProcessing(frame);
  if (await initiatorComment.inputValue({ timeout: TIMEOUTS.normal }) !== data.comment) {
    throw new Error("PayPath Additional Pay Data did not retain the initiator's comment");
  }
  await waitForSaveEnabled(payPathActions.saveAndSubmitButton(frame));
}
