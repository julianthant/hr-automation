import { commentsMatchTermination, matchesSeparationJob, type SeparationJob } from "@hr-automation/domain/separation-job";
import { readTerminationJob } from "./termination-job.js";
import type { Page, FrameLocator, Locator } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import {
  navigateToSmartHR,
  collapseSidebar,
  waitForPeopleSoftProcessing,
  dismissPeopleSoftDialog,
  readPeopleSoftDialogText,
} from "./navigate.js";
import { getContentFrame, ssSmartHRTransactions, hrTasks, smartHR, comments, jobData } from "./selectors.js";
import { safeClick, safeFill } from "../common/index.js";

export interface SsSmartHrRow {
  transactionId: string;
  action: string;
  approvalStatus: string;
}

export interface TerminationTransactionStatus {
  found: boolean;
  transactionId: string;
  approvalStatus: string;
  effectiveDate: string;
  priorTerminationSkipped?: boolean;
}

export interface HireTransactionStatus {
  found: boolean;
  transactionId: string;
  approvalStatus: string;
  effectiveDate?: string;
}

export interface SubmittedHireReceipt {
  transactionId: string;
  approvalStatus: string;
  effectiveDate: string;
}

export const SEPARATION_TERMINATION_WINDOW_DAYS = 14;

function effectiveTerminationWindowDays(): number {
  const n = Number.parseInt(
    process.env.HRAUTO_SEPARATION_TERMINATION_WINDOW_DAYS ?? "",
    10,
  );
  if (Number.isInteger(n) && n === 0) {
    log.warn(
      "[SS Smart HR] HRAUTO_SEPARATION_TERMINATION_WINDOW_DAYS is 0 — " +
      "every TER effective date will be treated as a prior termination regardless of proximity; " +
      `falling back to default ${SEPARATION_TERMINATION_WINDOW_DAYS} days`,
    );
  }
  return Number.isInteger(n) && n > 0 ? n : SEPARATION_TERMINATION_WINDOW_DAYS;
}

export function pickTerminationRow(rows: SsSmartHrRow[]): SsSmartHrRow | null {
  return rows.find((r) => r.action.trim().toUpperCase() === "TER") ?? null;
}

export const HIRE_ACTION_CODES = ["HIR", "REH"] as const;

export function pickHireRow(rows: SsSmartHrRow[]): SsSmartHrRow | null {
  const codes = new Set<string>(HIRE_ACTION_CODES);
  return rows.find((r) => codes.has(r.action.trim().toUpperCase())) ?? null;
}

export const HIRE_IN_FLIGHT_APPROVAL_STATUSES = [
  "Pending",
  "Approved",
  "Manually Processed",
] as const;

export function isHireInFlightStatus(approvalStatus: string): boolean {
  const norm = (approvalStatus ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return HIRE_IN_FLIGHT_APPROVAL_STATUSES.some((s) => s.toLowerCase() === norm);
}

export function hireEffectiveDateMatches(rowEffdt: string, runEffectiveDate: string): boolean {
  const a = toDayNumber(rowEffdt);
  const b = toDayNumber(runEffectiveDate);
  if (a === null || b === null) return false;
  return a === b;
}

export interface HireSkipDecision {
  skip: boolean;
  reason: string;
}

export function decideHireDuplicateSkip(
  candidate: Pick<SsSmartHrRow, "action" | "approvalStatus"> | null,
  rowEffectiveDate: string,
  runEffectiveDate: string | undefined,
): HireSkipDecision {
  if (!candidate) {
    return { skip: false, reason: "no hire (HIR/REH) row on the SS Smart HR list" };
  }
  const action = candidate.action.trim().toUpperCase();
  if (!new Set<string>(HIRE_ACTION_CODES).has(action)) {
    return { skip: false, reason: `row action '${candidate.action}' is not a hire (HIR/REH) action` };
  }
  if (!isHireInFlightStatus(candidate.approvalStatus)) {
    return {
      skip: false,
      reason:
        `hire status '${candidate.approvalStatus || "<blank>"}' is not in-flight/approved ` +
        `(terminal-failed hires must be resubmitted, not skipped)`,
    };
  }
  if (!runEffectiveDate) {
    return { skip: false, reason: "no run effective date to disambiguate the hire against" };
  }
  if (!hireEffectiveDateMatches(rowEffectiveDate, runEffectiveDate)) {
    return {
      skip: false,
      reason:
        `hire effdt '${rowEffectiveDate || "<unreadable>"}' does not exactly match this run's ` +
        `effective date '${runEffectiveDate}' (different hire event / possibly a different same-named person)`,
    };
  }
  return {
    skip: true,
    reason: `high-confidence duplicate: ${action}/${candidate.approvalStatus} with matching effdt ${rowEffectiveDate}`,
  };
}

export function buildHireSearchName(firstName: string, lastName: string): string {
  const last = (lastName ?? "").trim();
  const first = (firstName ?? "").trim();
  if (last && first) return `${first} ${last}`;
  return last || first;
}

function toDayNumber(dateStr: string): number | null {
  const s = dateStr.trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  let y: number, m: number, d: number;
  if (iso) { y = +iso[1]; m = +iso[2]; d = +iso[3]; }
  else if (us) { m = +us[1]; d = +us[2]; y = +us[3]; }
  else return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function isWithinSeparationWindow(
  terEffdt: string,
  kualiSeparationDate: string,
  toleranceDays: number = effectiveTerminationWindowDays(),
): boolean {
  const a = toDayNumber(terEffdt);
  const b = toDayNumber(kualiSeparationDate);
  if (a === null || b === null) return false;
  return Math.abs(a - b) <= toleranceDays;
}

export type SsSmartHrSearchNavAction = "skip" | "return-to-search" | "navigate";

export function decideSsSmartHrSearchNavigation(state: {
  searchBoxPresent: boolean;
  returnToSearchPresent: boolean;
}): SsSmartHrSearchNavAction {
  if (state.searchBoxPresent) return "skip";
  if (state.returnToSearchPresent) return "return-to-search";
  return "navigate";
}

export function isSsSmartHrReturnToSearchEligible(state: {
  detailReceiptPresent: boolean;
  returnToSearchButtonPresent: boolean;
}): boolean {
  return state.detailReceiptPresent && state.returnToSearchButtonPresent;
}

async function ssSmartHrSearchBoxPresent(page: Page): Promise<boolean> {
  return ssSmartHRTransactions.nameInput(getContentFrame(page)).isVisible().catch(() => false);
}

async function ssSmartHrDetailReceiptPresent(page: Page): Promise<boolean> {
  for (const root of [page, getContentFrame(page)] as Array<Page | FrameLocator>) {
    if (
      await ssSmartHRTransactions
        .transactionDetailTxnId(root)
        .isVisible()
        .catch(() => false)
    ) {
      return true;
    }
  }
  return false;
}

async function ssSmartHrReturnToSearchButtonPresent(page: Page): Promise<boolean> {
  for (const root of [getContentFrame(page), page] as Array<Page | FrameLocator>) {
    if (
      await ssSmartHRTransactions
        .returnToSearchButton(root)
        .isVisible()
        .catch(() => false)
    ) {
      return true;
    }
  }
  return false;
}

async function ssSmartHrReturnToSearchPresent(page: Page): Promise<boolean> {
  return isSsSmartHrReturnToSearchEligible({
    detailReceiptPresent: await ssSmartHrDetailReceiptPresent(page),
    returnToSearchButtonPresent: await ssSmartHrReturnToSearchButtonPresent(page),
  });
}

async function returnToSsSmartHrSearchForm(page: Page): Promise<void> {
  const frame = getContentFrame(page);
  const root = (
    await ssSmartHRTransactions.returnToSearchButton(frame).isVisible().catch(() => false)
  )
    ? frame
    : page;
  await safeClick(ssSmartHRTransactions.returnToSearchButton(root), {
    timeout: 10_000,
    label: "ss smart hr return to search",
  });
  await ssSmartHRTransactions.nameInput(getContentFrame(page)).waitFor({
    state: "visible",
    timeout: 10_000,
  });
}

async function clearSsSmartHrSearchForm(page: Page): Promise<void> {
  const frame = getContentFrame(page);
  await safeClick(ssSmartHRTransactions.clearButton(frame), {
    timeout: 10_000,
    label: "ss smart hr clear search criteria",
  });
  await waitForPeopleSoftProcessing(frame, 10_000);
  await ssSmartHRTransactions.nameInput(frame).waitFor({
    state: "visible",
    timeout: 10_000,
  });
}

export async function navigateToSsSmartHrTransactions(page: Page): Promise<void> {
  const action = decideSsSmartHrSearchNavigation({
    searchBoxPresent: await ssSmartHrSearchBoxPresent(page),
    returnToSearchPresent: await ssSmartHrReturnToSearchPresent(page),
  });
  if (action === "skip") {
    log.step("[SS Smart HR] Already on SS Smart HR search form — clearing leftover criteria");
    await clearSsSmartHrSearchForm(page);
    return;
  }
  if (action === "return-to-search") {
    log.step("[SS Smart HR] On transaction detail — returning to search form");
    await returnToSsSmartHrSearchForm(page);
    await clearSsSmartHrSearchForm(page);
    return;
  }

  log.step("[SS Smart HR] Navigating to SS Smart HR Transactions...");
  await navigateToSmartHR(page);

  await safeClick(hrTasks.smartHRTemplatesLink(page), {
    timeout: 10_000,
    label: "ucpath smart hr templates sidebar link (ss)",
  });
  await hrTasks.ssSmartHRTransactionsLink(page).waitFor({
    state: "visible",
    timeout: 10_000,
  });

  await safeClick(hrTasks.ssSmartHRTransactionsLink(page), {
    timeout: 10_000,
    label: "ucpath ss smart hr transactions sidebar link",
  });
  await ssSmartHRTransactions.nameInput(getContentFrame(page)).waitFor({
    state: "visible",
    timeout: 15_000,
  });

  await collapseSidebar(page);
  log.success("[SS Smart HR] SS Smart HR Transactions page loaded");
}

async function waitForSsSmartHrNameSearchSettlement(
  page: Page,
  frame: FrameLocator,
): Promise<void> {
  await waitForPeopleSoftProcessing(frame, 15_000);
  await ssSmartHRTransactions.transactionDetailTxnId(frame)
    .or(ssSmartHRTransactions.transactionDetailTxnId(page))
    .or(ssSmartHRTransactions.searchResultRows(frame).first())
    .or(ssSmartHRTransactions.noMatchingValuesMessage(frame))
    .or(ssSmartHRTransactions.noMatchingValuesMessage(page))
    .first()
    .waitFor({ state: "visible", timeout: 15_000 });
}

async function waitForSsSmartHrTransactionDetail(
  page: Page,
  frame: FrameLocator,
  transactionId: string,
): Promise<void> {
  await waitForPeopleSoftProcessing(frame, 10_000);
  await ssSmartHRTransactions.transactionDetailTxnId(frame)
    .or(ssSmartHRTransactions.transactionDetailTxnId(page))
    .or(ssSmartHRTransactions.transactionDetailRoutingStrip(frame, transactionId))
    .or(ssSmartHRTransactions.transactionDetailRoutingStrip(page, transactionId))
    .first()
    .waitFor({ state: "visible", timeout: 10_000 });
}

export async function findTerminationTransactionStatus(
  page: Page,
  eid: string,
  opts: { separationDate?: string; toleranceDays?: number; job?: SeparationJob; effectiveDate?: string; expectedComments?: string } = {},
): Promise<TerminationTransactionStatus> {
  if (opts.job) {
    if (!opts.effectiveDate) throw new Error("Job-scoped termination lookup requires an exact effective date");
    if (!opts.expectedComments?.trim()) throw new Error("Job-scoped termination lookup requires canonical comments");
    return findTerminationForJob(page, eid, opts.job, opts.effectiveDate, opts.expectedComments);
  }
  await navigateToSsSmartHrTransactions(page);
  const frame = getContentFrame(page);

  log.step(`[SS Smart HR] Searching transactions for Empl ID ${eid}...`);
  await safeFill(ssSmartHRTransactions.emplIdInput(frame), eid, {
    timeout: 10_000,
    label: "ss smart hr empl id input",
  });
  await safeClick(ssSmartHRTransactions.searchButton(frame), {
    timeout: 10_000,
    label: "ss smart hr search button",
  });
  await page.waitForTimeout(3_000);
  await waitForPeopleSoftProcessing(frame, 15_000);
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

  const rows = await scanSsSmartHrResults(frame);
  log.debug(
    `[SS Smart HR] Scanned ${rows.length} transaction row(s): ` +
    (rows.map((r) => `${r.transactionId}=${r.action}/${r.approvalStatus}`).join(", ") || "<none>"),
  );
  const ter = pickTerminationRow(rows);
  if (!ter) {
    log.step(
      `[SS Smart HR] No TER (termination) transaction found for EID ${eid} ` +
      `(${rows.length} row(s) scanned) — no existing transaction`,
    );
    return { found: false, transactionId: "", approvalStatus: "", effectiveDate: "" };
  }
  log.step(
    `[SS Smart HR] Existing TER transaction for EID ${eid}: ` +
    `txn='${ter.transactionId}' status='${ter.approvalStatus}'`,
  );

  if (!opts.separationDate) {
    return { found: true, transactionId: ter.transactionId, approvalStatus: ter.approvalStatus, effectiveDate: "" };
  }

  const tol = opts.toleranceDays ?? effectiveTerminationWindowDays();
  const effectiveDate = await readTerminationEffectiveDate(page, frame, ter.transactionId);
  if (!effectiveDate) {
    log.warn(
      `[SS Smart HR] Could not read TER ${ter.transactionId}'s effective date — ` +
      `cannot verify it is THIS separation; creating a fresh transaction ` +
      `(ucpath-transaction's EID+effdt check backstops a true duplicate)`,
    );
    return { found: false, transactionId: "", approvalStatus: "", effectiveDate: "", priorTerminationSkipped: true };
  }
  if (isWithinSeparationWindow(effectiveDate, opts.separationDate, tol)) {
    log.step(
      `[SS Smart HR] TER ${ter.transactionId} effdt ${effectiveDate} is within ${tol} days of the ` +
      `Kuali separation date ${opts.separationDate} — this IS the current separation`,
    );
    return { found: true, transactionId: ter.transactionId, approvalStatus: ter.approvalStatus, effectiveDate };
  }
  log.warn(
    `[SS Smart HR] TER ${ter.transactionId} effdt ${effectiveDate} is NOT within ${tol} days of the ` +
    `Kuali separation date ${opts.separationDate} — this is a PRIOR termination for a different job; ` +
    `a fresh transaction is needed`,
  );
  return { found: false, transactionId: "", approvalStatus: "", effectiveDate, priorTerminationSkipped: true };
}

export interface SsSmartHrSearchOutcome {
  kind: "grid" | "detail" | "none";
  rows: SsSmartHrRow[];
  detail?: { transactionId: string; approvalStatus: string; effectiveDate: string; action: string };
}

export interface TransactionRoutingStrip {
  transactionId: string;
  eid: string;
  effectiveDate: string;
}

export interface TransactionEidLookupResult {
  transactionFound: boolean;
  transactionId: string;
  eid: string;
  approvalStatus: string;
  effectiveDate: string;
  ucpathName: string;
}

export function isSsSmartHrNoMatchText(text: string): boolean {
  return /No matching values were found/i.test(text);
}

export function parseTransactionRoutingStrip(
  text: string,
  expectedTransactionId: string,
): TransactionRoutingStrip | null {
  const match = text.match(
    /Transaction:\s*(T\d{4,})\s*,\s*ID:\s*([^,]*)\s*,\s*Effdt:\s*(\d{4}-\d{1,2}-\d{1,2})\s*,/i,
  );
  if (!match) return null;
  const transactionId = match[1].toUpperCase();
  if (transactionId !== expectedTransactionId.trim().toUpperCase()) return null;
  const rawId = match[2].trim();
  let eid = "";
  if (/^\d{5,}$/.test(rawId)) {
    eid = rawId;
  } else if (rawId && !/^(?:NEW|PENDING)$/i.test(rawId)) {
    throw new Error(
      `Transaction ${transactionId} has an unrecognized Employee ID value "${rawId}"`,
    );
  }
  return {
    transactionId,
    eid,
    effectiveDate: match[3],
  };
}

export function detailPageHireAction(bodyText: string): string {
  const t = (bodyText ?? "").replace(/\s+/g, " ");
  if (/\bREH\b/.test(t) || /\bREHIRE\b/i.test(t)) return "REH";
  if (/\bHIR\b/.test(t) || /\bHIRE\b/.test(t)) return "HIR";
  return "";
}

export function detailPageEffdt(bodyText: string): string {
  const text = bodyText ?? "";
  const iso = text.match(/Effdt:\s*(\d{4}-\d{1,2}-\d{1,2})/i);
  if (iso) return iso[1];
  const us = text.match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\b/);
  return us ? us[1] : "";
}

async function readSsSmartHrSearchOutcome(
  page: Page,
  frame: FrameLocator,
  label: string,
): Promise<SsSmartHrSearchOutcome> {
  for (const root of [page, frame] as Array<Page | FrameLocator>) {
    const idLoc = ssSmartHRTransactions.transactionDetailTxnId(root);
    const count = await idLoc.count().catch(() => 0);
    if (count !== 1) continue;
    const transactionId = (await idLoc.innerText({ timeout: 5_000 }).catch(() => "")).replace(/\s+/g, " ").trim().toUpperCase();
    if (!transactionId) continue;
    const approvalStatus = (await ssSmartHRTransactions.transactionDetailApprovalStatus(root).innerText({ timeout: 5_000 }).catch(() => ""))
      .replace(/\s+/g, " ").trim();
    const bodyText = await frame
      .locator("body")
      .evaluate((b) => (b as HTMLElement).innerText ?? "")
      .catch(() => "");
    const detail = {
      transactionId,
      approvalStatus,
      effectiveDate: detailPageEffdt(bodyText),
      action: detailPageHireAction(bodyText),
    };
    log.step(
      `[SS Smart HR] ${label}: single match auto-opened its detail page — txn='${detail.transactionId}' ` +
      `status='${detail.approvalStatus || "<blank>"}' action='${detail.action || "<none>"}' effdt='${detail.effectiveDate || "<none>"}'`,
    );
    return { kind: "detail", rows: [], detail };
  }
  const rows = await scanSsSmartHrResults(frame);
  return rows.length > 0 ? { kind: "grid", rows } : { kind: "none", rows: [] };
}

async function readTransactionRoutingStrip(
  page: Page,
  frame: FrameLocator,
  transactionId: string,
): Promise<TransactionRoutingStrip> {
  for (const root of [page, frame] as Array<Page | FrameLocator>) {
    const locator = ssSmartHRTransactions.transactionDetailRoutingStrip(
      root,
      transactionId,
    );
    const count = await locator.count();
    if (count === 0) continue;
    if (count !== 1) {
      throw new Error(
        `Transaction ${transactionId}: expected exactly one routing strip, found ${count}`,
      );
    }
    const text = await locator.innerText({ timeout: 5_000 });
    const parsed = parseTransactionRoutingStrip(text, transactionId);
    if (!parsed) {
      throw new Error(
        `Transaction ${transactionId}: routing strip did not match the expected Transaction/ID/Effdt format`,
      );
    }
    return parsed;
  }
  throw new Error(
    `Transaction ${transactionId}: the detail routing strip did not resolve at page or content-frame scope`,
  );
}

async function readTransactionHireName(
  page: Page,
  frame: FrameLocator,
  transactionId: string,
): Promise<string> {
  for (const root of [frame, page] as Array<Page | FrameLocator>) {
    const locator = ssSmartHRTransactions.transactionDetailHireNames(root);
    const count = await locator.count();
    if (count === 0) continue;
    if (count !== 1) {
      throw new Error(
        `Transaction ${transactionId}: expected exactly one Hire Details name, found ${count} — ` +
        `refusing to read one hire out of a multi-hire transaction`,
      );
    }
    const name = (await locator.innerText({ timeout: 5_000 }))
      .replace(/\s+/g, " ")
      .trim();
    if (!name) {
      throw new Error(
        `Transaction ${transactionId}: the Hire Details name is blank on the detail page`,
      );
    }
    return name;
  }
  throw new Error(
    `Transaction ${transactionId}: the Hire Details name did not resolve at content-frame or page scope`,
  );
}

export async function findTransactionEidByTransactionId(
  page: Page,
  opts: { transactionId: string },
): Promise<TransactionEidLookupResult> {
  const transactionId = opts.transactionId.trim().toUpperCase();
  if (!SS_TXN_ID_RE.test(transactionId)) {
    throw new Error(`Process EID received invalid transaction number "${opts.transactionId}"`);
  }
  const notFound: TransactionEidLookupResult = {
    transactionFound: false,
    transactionId,
    eid: "",
    approvalStatus: "",
    effectiveDate: "",
    ucpathName: "",
  };

  await navigateToSsSmartHrTransactions(page);
  const frame = getContentFrame(page);
  await safeFill(ssSmartHRTransactions.txnNumberTextbox(frame), transactionId, {
    timeout: 10_000,
    label: "ss smart hr transaction id input (process eid)",
  });
  await safeClick(ssSmartHRTransactions.searchButton(frame), {
    timeout: 10_000,
    label: "ss smart hr search button (process eid)",
  });
  await waitForSsSmartHrNameSearchSettlement(page, frame);

  const outcome = await readSsSmartHrSearchOutcome(page, frame, "Process EID");
  if (outcome.kind === "none") {
    const bodyText = await smartHR.transactionBody(frame).innerText({
      timeout: 5_000,
    });
    if (!isSsSmartHrNoMatchText(bodyText)) {
      throw new Error(
        `Process EID search for transaction ${transactionId} did not render transaction results, ` +
        `a transaction detail page, or the verified "No matching values were found" state`,
      );
    }
    return notFound;
  }

  if (outcome.kind === "detail") {
    if (!outcome.detail || outcome.detail.transactionId !== transactionId) return notFound;
  } else {
    const exactRow = outcome.rows.find(
      (row) => row.transactionId.trim().toUpperCase() === transactionId,
    );
    if (!exactRow) return notFound;
    await safeClick(ssSmartHRTransactions.transactionResultRow(frame, transactionId), {
      timeout: 10_000,
      label: "ss smart hr exact transaction row (process eid)",
    });
    await waitForSsSmartHrTransactionDetail(page, frame, transactionId);
  }

  const receipt = await readSsSmartHrReceiptFields(page, frame, transactionId);
  if (!receipt.transactionId || !receipt.approvalStatus) {
    throw new Error(
      `Transaction ${transactionId}: detail page could not prove its transaction ID and approval status`,
    );
  }
  const ucpathName = await readTransactionHireName(page, frame, transactionId);
  const routing = await readTransactionRoutingStrip(page, frame, transactionId);
  log.step(
    `[SS Smart HR] Process EID: txn='${transactionId}' ucpathName='${ucpathName}' ` +
    `status='${receipt.approvalStatus}' eid='${routing.eid || "<pending>"}'`,
  );
  return {
    transactionFound: true,
    transactionId,
    eid: routing.eid,
    approvalStatus: receipt.approvalStatus,
    effectiveDate: routing.effectiveDate,
    ucpathName,
  };
}

export async function findExistingHireTransaction(
  page: Page,
  opts: { firstName: string; lastName: string; effectiveDate?: string; templateId?: string },
): Promise<HireTransactionStatus> {
  const none: HireTransactionStatus = { found: false, transactionId: "", approvalStatus: "" };
  const searchName = buildHireSearchName(opts.firstName, opts.lastName);
  try {
    if (!searchName) {
      log.warn("[SS Smart HR] Empty name — skipping pre-submit hire existence check");
      return none;
    }
    log.step(
      `[SS Smart HR] Checking for an existing hire transaction: name='${searchName}' ` +
      `effDate='${opts.effectiveDate ?? "<none>"}' template='${opts.templateId ?? "<none>"}'`,
    );
    await navigateToSsSmartHrTransactions(page);
    const frame = getContentFrame(page);

    await safeFill(ssSmartHRTransactions.nameInput(frame), searchName, {
      timeout: 10_000,
      label: "ss smart hr name input (hire probe)",
    });
    await safeClick(ssSmartHRTransactions.searchButton(frame), {
      timeout: 10_000,
      label: "ss smart hr search button (hire probe)",
    });
    await page.waitForTimeout(3_000);
    await waitForPeopleSoftProcessing(frame, 15_000);
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

    const outcome = await readSsSmartHrSearchOutcome(page, frame, "hire probe");
    if (outcome.kind === "detail" && outcome.detail) {
      const d = outcome.detail;
      const candidate = { transactionId: d.transactionId, action: d.action, approvalStatus: d.approvalStatus };
      const decision = decideHireDuplicateSkip(candidate, d.effectiveDate, opts.effectiveDate);
      if (!decision.skip) {
        log.step(
          `[SS Smart HR] Single match ${d.transactionId} (${d.action || "?"}/${d.approvalStatus || "?"}, ` +
          `effdt '${d.effectiveDate || "<unreadable>"}') for name='${searchName}' is NOT a high-confidence ` +
          `duplicate of this run (${decision.reason}) — safe to submit`,
        );
        return none;
      }
      log.warn(
        `[SS Smart HR] High-confidence existing hire for name='${searchName}': txn='${d.transactionId}' ` +
        `action='${d.action}' status='${d.approvalStatus}' effdt='${d.effectiveDate}' (${decision.reason}) ` +
        `— skipping submit to avoid a duplicate hire`,
      );
      return { found: true, transactionId: d.transactionId, approvalStatus: d.approvalStatus, effectiveDate: d.effectiveDate };
    }
    const rows = outcome.rows;
    log.debug(
      `[SS Smart HR] Hire probe scanned ${rows.length} row(s): ` +
      (rows.map((r) => `${r.transactionId}=${r.action}/${r.approvalStatus}`).join(", ") || "<none>"),
    );
    const hire = pickHireRow(rows);

    if (!hire || !isHireInFlightStatus(hire.approvalStatus)) {
      const decision = decideHireDuplicateSkip(hire ?? null, "", opts.effectiveDate);
      log.step(
        `[SS Smart HR] No high-confidence duplicate hire for name='${searchName}' ` +
        `(${decision.reason}) — safe to submit`,
      );
      return none;
    }

    const rowEffdt = await readHireEffectiveDate(page, frame, hire.transactionId);
    const decision = decideHireDuplicateSkip(hire, rowEffdt, opts.effectiveDate);
    if (!decision.skip) {
      log.warn(
        `[SS Smart HR] A ${hire.action}/${hire.approvalStatus} hire (txn='${hire.transactionId}', ` +
        `effdt='${rowEffdt || "<unreadable>"}') exists for name='${searchName}' but is NOT a ` +
        `high-confidence duplicate of this run (${decision.reason}) — proceeding with submit`,
      );
      return none;
    }
    log.warn(
      `[SS Smart HR] High-confidence existing hire for name='${searchName}': ` +
      `txn='${hire.transactionId}' action='${hire.action}' status='${hire.approvalStatus}' ` +
      `effdt='${rowEffdt}' (${decision.reason}) — skipping submit to avoid a duplicate hire`,
    );
    return {
      found: true,
      transactionId: hire.transactionId,
      approvalStatus: hire.approvalStatus,
      effectiveDate: rowEffdt,
    };
  } catch (e) {
    log.warn(
      `[SS Smart HR] Hire existence probe threw (treating as no existing hire — will proceed with submit): ${errorMessage(e)}`,
    );
    return none;
  }
}

export function receiptMatchesRequestedTransaction(
  readTransactionId: string | null | undefined,
  requestedTransactionId: string | null | undefined,
): boolean {
  const read = (readTransactionId ?? "").replace(/\s+/g, "").trim().toUpperCase();
  const wanted = (requestedTransactionId ?? "").replace(/\s+/g, "").trim().toUpperCase();
  if (!read || !wanted) return false;
  return read === wanted;
}

async function readReceiptSpan(locator: Locator, label: string): Promise<string> {
  let count: number;
  try {
    count = await locator.count();
  } catch (e) {
    log.warn(`[SS Smart HR] Could not count the ${label} on the transaction detail page: ${errorMessage(e)}`);
    return "";
  }
  if (count !== 1) {
    log.warn(
      `[SS Smart HR] Expected exactly 1 ${label} node on the transaction detail page, found ${count} — ` +
      `treating the field as UNREAD`,
    );
    return "";
  }
  try {
    const text = await locator.innerText({ timeout: 5_000 });
    return text.replace(/\s+/g, " ").trim();
  } catch (e) {
    log.warn(`[SS Smart HR] Could not read the ${label} on the transaction detail page: ${errorMessage(e)}`);
    return "";
  }
}

async function readSsSmartHrReceiptFields(
  page: Page,
  frame: FrameLocator,
  requestedTransactionId: string,
): Promise<{ transactionId: string; approvalStatus: string }> {
  const none = { transactionId: "", approvalStatus: "" };
  const wanted = requestedTransactionId.trim().toUpperCase();
  const roots: Array<Page | FrameLocator> = [page, frame];
  for (const root of roots) {
    const readId = await readReceiptSpan(
      ssSmartHRTransactions.transactionDetailTxnId(root),
      "Transaction ID",
    );
    if (!readId) continue;
    if (!receiptMatchesRequestedTransaction(readId, wanted)) {
      log.warn(
        `[SS Smart HR] The transaction detail page reports '${readId}' but ${wanted} was requested — ` +
        `refusing to read a receipt off a DIFFERENT transaction`,
      );
      return none;
    }
    const approvalStatus = await readReceiptSpan(
      ssSmartHRTransactions.transactionDetailApprovalStatus(root),
      "Approval Status",
    );
    if (!approvalStatus) {
      log.warn(
        `[SS Smart HR] Transaction ${wanted}'s approval status could not be read — ` +
        `an unread status is NOT an approval`,
      );
      return none;
    }
    return { transactionId: readId.toUpperCase(), approvalStatus };
  }
  log.warn(
    `[SS Smart HR] Transaction ${wanted}: the detail page's Transaction ID field did not resolve at ` +
    `page OR content-frame scope — an unknown id renders the ordinary search form with no error, ` +
    `so this is NOT a receipt`,
  );
  return none;
}

export async function readSubmittedHireReceipt(
  page: Page,
  opts: { firstName: string; lastName: string; effectiveDate?: string; templateId?: string },
): Promise<SubmittedHireReceipt> {
  const none: SubmittedHireReceipt = { transactionId: "", approvalStatus: "", effectiveDate: "" };
  const searchName = buildHireSearchName(opts.firstName, opts.lastName);
  try {
    if (!searchName) {
      log.warn("[SS Smart HR] Empty name — cannot read back the submitted hire's receipt");
      return none;
    }
    log.step(
      `[SS Smart HR] Reading back the submitted hire's receipt: name='${searchName}' ` +
      `effDate='${opts.effectiveDate ?? "<none>"}' template='${opts.templateId ?? "<none>"}'`,
    );
    await navigateToSsSmartHrTransactions(page);
    const frame = getContentFrame(page);

    await safeFill(ssSmartHRTransactions.nameInput(frame), searchName, {
      timeout: 10_000,
      label: "ss smart hr name input (hire receipt readback)",
    });
    await safeClick(ssSmartHRTransactions.searchButton(frame), {
      timeout: 10_000,
      label: "ss smart hr search button (hire receipt readback)",
    });
    await page.waitForTimeout(3_000);
    await waitForPeopleSoftProcessing(frame, 15_000);
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});

    const outcome = await readSsSmartHrSearchOutcome(page, frame, "hire receipt readback");
    if (outcome.kind === "detail" && outcome.detail) {
      const d = outcome.detail;
      if (!new Set<string>(HIRE_ACTION_CODES).has(d.action)) {
        log.warn(`[SS Smart HR] Single match ${d.transactionId} for name='${searchName}' is not a hire (action '${d.action || "<none>"}') — not this run's receipt`);
        return none;
      }
      if (opts.effectiveDate && !hireEffectiveDateMatches(d.effectiveDate, opts.effectiveDate)) {
        log.warn(
          `[SS Smart HR] Single match ${d.transactionId} has effdt '${d.effectiveDate || "<unreadable>"}', which does not ` +
          `exactly match this run's effective date '${opts.effectiveDate}' — NOT this run's receipt`,
        );
        return none;
      }
      if (!d.transactionId || !d.approvalStatus) return none;
      log.step(`[SS Smart HR] Hire receipt (detail page) for name='${searchName}': txn='${d.transactionId}' status='${d.approvalStatus}' effdt='${d.effectiveDate}'`);
      return { transactionId: d.transactionId, approvalStatus: d.approvalStatus, effectiveDate: d.effectiveDate };
    }
    const rows = outcome.rows;
    log.debug(
      `[SS Smart HR] Hire receipt readback scanned ${rows.length} row(s): ` +
      (rows.map((r) => `${r.transactionId}=${r.action}/${r.approvalStatus}`).join(", ") || "<none>"),
    );
    const hire = pickHireRow(rows);
    if (!hire) {
      log.warn(
        `[SS Smart HR] No hire (HIR/REH) row for name='${searchName}' — the submitted hire's ` +
        `receipt could not be read back`,
      );
      return none;
    }

    const effectiveDate = await readTransactionEffdt(page, frame, hire.transactionId, "submitted hire");
    if (opts.effectiveDate && !hireEffectiveDateMatches(effectiveDate, opts.effectiveDate)) {
      log.warn(
        `[SS Smart HR] Hire row ${hire.transactionId} has effdt '${effectiveDate || "<unreadable>"}', which ` +
        `does not exactly match this run's effective date '${opts.effectiveDate}' — it is a DIFFERENT hire ` +
        `event (possibly a different same-named person), so it is NOT this run's receipt`,
      );
      return none;
    }

    const fields = await readSsSmartHrReceiptFields(page, frame, hire.transactionId);
    if (!fields.transactionId || !fields.approvalStatus) return none;
    log.step(
      `[SS Smart HR] Hire receipt for name='${searchName}': txn='${fields.transactionId}' ` +
      `status='${fields.approvalStatus}' effdt='${effectiveDate}'`,
    );
    return {
      transactionId: fields.transactionId,
      approvalStatus: fields.approvalStatus,
      effectiveDate,
    };
  } catch (e) {
    log.warn(
      `[SS Smart HR] Hire receipt readback threw — the submit is NOT confirmed and the receipt stays ` +
      `unproven (the run is deliberately not failed here: the hire is already submitted and a retry ` +
      `could file a duplicate): ${errorMessage(e)}`,
    );
    return none;
  }
}

async function readTransactionEffdt(
  page: Page,
  frame: FrameLocator,
  transactionId: string,
  label: string,
): Promise<string> {
  try {
    await safeClick(ssSmartHRTransactions.transactionResultRow(frame, transactionId), {
      timeout: 10_000,
      label: "ss smart hr transaction drill-in row",
    });
    await page.waitForTimeout(2_000);
    await waitForPeopleSoftProcessing(frame, 10_000);
    const text = await frame
      .locator("body")
      .evaluate((b) => (b as HTMLElement).innerText ?? "")
      .catch(() => "");
    const iso = text.match(/Effdt:\s*(\d{4}-\d{1,2}-\d{1,2})/i);
    if (iso) return iso[1];
    const us = text.match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\b/);
    return us ? us[1] : "";
  } catch (e) {
    log.warn(`[SS Smart HR] Could not open ${label} ${transactionId} to read its effective date: ${errorMessage(e)}`);
    return "";
  }
}

async function readTerminationEffectiveDate(
  page: Page,
  frame: FrameLocator,
  transactionId: string,
): Promise<string> {
  return readTransactionEffdt(page, frame, transactionId, "TER");
}

async function readHireEffectiveDate(
  page: Page,
  frame: FrameLocator,
  transactionId: string,
): Promise<string> {
  return readTransactionEffdt(page, frame, transactionId, "hire");
}

const SS_TXN_ID_RE = /^T\d{4,}$/i;
const SS_ACTION_RE = /^[A-Z]{3}$/;
const SS_STATUS_RE =
  /^(approved|pending|denied|cancel(?:l?ed)?|error|pushed\s*back|manually\s*processed|processed|saved|recycled|needs?\s*(?:review|correction))$/i;

export function parseSsSmartHrRows(rows: string[][]): SsSmartHrRow[] {
  const norm = (s: string): string => (s ?? "").replace(/\s+/g, " ").trim();
  const out: SsSmartHrRow[] = [];
  const seen = new Set<string>();

  let headerIdx = -1, txIdx = -1, actIdx = -1, statIdx = -1;
  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i].map(norm);
    const tx = cells.findIndex((t) => /transaction id/i.test(t));
    const act = cells.findIndex((t) => /^action$/i.test(t));
    const st = cells.findIndex((t) => /approval\s*status/i.test(t));
    if (tx >= 0 && act >= 0 && st >= 0) {
      headerIdx = i; txIdx = tx; actIdx = act; statIdx = st;
      break;
    }
  }
  if (headerIdx >= 0) {
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const cells = rows[i].map(norm);
      if (cells.length <= Math.max(txIdx, actIdx, statIdx)) continue;
      const transactionId = cells[txIdx] ?? "";
      if (!SS_TXN_ID_RE.test(transactionId) || seen.has(transactionId)) continue;
      seen.add(transactionId);
      out.push({ transactionId, action: cells[actIdx] ?? "", approvalStatus: cells[statIdx] ?? "" });
    }
  }

  for (const raw of rows) {
    const cells = raw.map(norm);
    const transactionId = cells.find((c) => SS_TXN_ID_RE.test(c)) ?? "";
    if (!transactionId || seen.has(transactionId)) continue;
    const approvalStatus = cells.find((c) => SS_STATUS_RE.test(c)) ?? "";
    if (!approvalStatus) continue;
    const action = cells.find((c) => SS_ACTION_RE.test(c)) ?? "";
    seen.add(transactionId);
    out.push({ transactionId, action, approvalStatus });
  }

  return out;
}

async function scanSsSmartHrResults(frame: FrameLocator): Promise<SsSmartHrRow[]> {
  const matrix = await frame.locator("body").evaluate((body) => {
    const out: string[][] = [];
    for (const tr of Array.from(body.querySelectorAll("tr"))) {
      const cells = Array.from(tr.querySelectorAll(":scope > th, :scope > td")).map(
        (c) => (c.textContent ?? "").replace(/\s+/g, " ").trim(),
      );
      if (cells.length) out.push(cells);
    }
    return out;
  });
  return parseSsSmartHrRows(matrix);
}


async function findTerminationForJob(page: Page, eid: string, job: SeparationJob, effectiveDate: string, expectedComments: string): Promise<TerminationTransactionStatus> {
  matchesSeparationJob(job, job);
  await navigateToSsSmartHrTransactions(page);
  const frame = getContentFrame(page);
  await safeFill(ssSmartHRTransactions.emplIdInput(frame), eid, { label: "termination job employee" });
  await safeClick(ssSmartHRTransactions.searchButton(frame), { label: "termination job search" });
  await waitForPeopleSoftProcessing(frame, 15_000);
  await page.waitForLoadState("networkidle");
  let candidates: string[];
  if (await ssSmartHRTransactions.transactionDetailTxnId(frame).count() === 1) {
    const body = await smartHR.transactionBody(frame).innerText();
    candidates = /\bTER\b/.test(body) ? [(await ssSmartHRTransactions.transactionDetailTxnId(frame).innerText()).trim()] : [];
  } else {
    const rows = await scanSsSmartHrResults(frame);
    if (rows.length >= 100) throw new Error(`SS Smart HR results for ${eid} may be truncated; cannot establish termination uniqueness`);
    if (!rows.length && !/No matching values/i.test(await smartHR.transactionBody(frame).innerText())) {
      throw new Error(`SS Smart HR search for ${eid} did not render a verified result`);
    }
    candidates = rows.filter(r => r.action.trim() === "TER").map(r => r.transactionId);
  }
  const openReceipt = async (id: string): Promise<{
    status: string;
    effectiveDate: string;
    drillInFailed?: boolean;
  }> => {
    await navigateToSsSmartHrTransactions(page);
    await safeFill(ssSmartHRTransactions.txnNumberTextbox(frame), id, { label: "termination receipt number" });
    await safeClick(ssSmartHRTransactions.searchButton(frame), { label: "termination receipt search" });
    await ssSmartHRTransactions.transactionDetailTxnId(frame).filter({ hasText: id }).waitFor();
    const actualId = (await ssSmartHRTransactions.transactionDetailTxnId(frame).innerText()).trim();
    const status = (await ssSmartHRTransactions.transactionDetailApprovalStatus(frame).innerText()).trim();
    if (actualId !== id || !status) throw new Error(`Cannot verify termination receipt ${id}`);
    const receiptEffectiveDate = detailPageEffdt(await smartHR.transactionBody(frame).innerText());
    if (!hireEffectiveDateMatches(receiptEffectiveDate, effectiveDate)) {
      log.step(
        `[SS Smart HR] Receipt ${id} effdt '${receiptEffectiveDate || "<unreadable>"}' does not match ` +
        `this separation's effective date '${effectiveDate}' — prior termination skipped`,
      );
      return { status, effectiveDate: receiptEffectiveDate };
    }
    await safeClick(ssSmartHRTransactions.detailPersonLink(frame), { label: "termination receipt employee" });
    await waitForPeopleSoftProcessing(frame, 15_000);
    const dialogText = await readPeopleSoftDialogText(page);
    if (dialogText) {
      await dismissPeopleSoftDialog(page);
      if (status === "Approved") {
        log.warn(
          `[SS Smart HR] Approved receipt ${id} blocked job-form drill-in (${dialogText}) — ` +
          `reusing from Transaction Details (effdt ${receiptEffectiveDate})`,
        );
        return { status, effectiveDate: receiptEffectiveDate, drillInFailed: true };
      }
      throw new Error(`UCPath dialog on receipt ${id}: "${dialogText}"`);
    }
    const employmentRecord = smartHR.employmentRecordSelect(frame);
    if (await employmentRecord.count() === 1) {
      await safeClick(smartHR.continueButton(frame), { label: "termination receipt continue" });
      await waitForPeopleSoftProcessing(frame, 15_000);
      await page.waitForLoadState("networkidle");
    } else if (await jobData.positionNumberInput(frame).count() !== 1) {
      const postDialog = await readPeopleSoftDialogText(page);
      if (postDialog) {
        await dismissPeopleSoftDialog(page);
        if (status === "Approved") {
          log.warn(
            `[SS Smart HR] Approved receipt ${id} blocked job-form open (${postDialog}) — ` +
            `reusing from Transaction Details (effdt ${receiptEffectiveDate})`,
          );
          return { status, effectiveDate: receiptEffectiveDate, drillInFailed: true };
        }
        throw new Error(`UCPath dialog on receipt ${id}: "${postDialog}"`);
      }
      throw new Error(
        `Termination receipt ${id} did not open a verified job form after employee drill-in: ` +
        "Employment Record Number and Position Number are both absent",
      );
    } else {
      log.step(`[SS Smart HR] Receipt ${id} opened its job form directly (single employment record)`);
    }
    return { status, effectiveDate: receiptEffectiveDate };
  };
  const matches: TerminationTransactionStatus[] = [];
  const approvedDetailOnly: TerminationTransactionStatus[] = [];
  for (const id of candidates) {
    const receipt = await openReceipt(id);
    if (!hireEffectiveDateMatches(receipt.effectiveDate, effectiveDate)) continue;
    if (receipt.drillInFailed) {
      approvedDetailOnly.push({
        found: true,
        transactionId: id,
        approvalStatus: receipt.status,
        effectiveDate,
      });
      continue;
    }
    const actual = await readTerminationJob(frame);
    if (actual.eid !== eid) throw new Error(`Receipt ${id} belongs to ${actual.eid}, expected ${eid}`);
    if (!matchesSeparationJob(actual, job)) continue;
    if (receipt.status === "Pending" && actual.effectiveDate !== effectiveDate) {
      throw new Error(`Pending termination ${id} for record ${job.emplRecord}, position ${job.positionNumber} has effective date ${actual.effectiveDate}, expected ${effectiveDate}; resolve that transaction before creating another`);
    }
    if (actual.effectiveDate !== effectiveDate) continue;
    if (receipt.status === "Approved" || receipt.status === "Pending") {
      const commVal = await comments.commentsTextarea(frame).inputValue();
      const initVal = await comments.initiatorCommentsTextarea(frame).inputValue();
      const commentsOk =
        commentsMatchTermination(commVal, expectedComments) &&
        commentsMatchTermination(initVal, expectedComments);
      if (!commentsOk) {
        if (receipt.status === "Pending") {
          throw new Error(`Termination ${id} has incorrect Comments or Initiator Comments; correct it before reuse`);
        }
        log.warn(
          `[SS Smart HR] Approved receipt ${id} comments differ from this run — ` +
          `reusing anyway (job + effective date matched)`,
        );
      }
      matches.push({ found: true, transactionId: id, approvalStatus: receipt.status, effectiveDate });
    } else if (!/^(Denied|Cancelled|Canceled|Refused)$/.test(receipt.status)) {
      throw new Error(`Unrecognized termination status ${receipt.status} for ${id}`);
    }
  }
  if (matches.length > 1) {
    throw new Error(
      `Multiple terminations match ${eid}/${job.emplRecord}/${job.positionNumber}/${effectiveDate}: ` +
      `${matches.map((m) => m.transactionId).join(", ")}`,
    );
  }
  if (!matches.length && approvedDetailOnly.length > 1) {
    throw new Error(
      `Multiple Approved terminations match ${eid}/${effectiveDate} but none opened a job form ` +
      `(${approvedDetailOnly.map((m) => m.transactionId).join(", ")}); resolve manually`,
    );
  }
  const match = matches[0] ?? (approvedDetailOnly.length === 1 ? approvedDetailOnly[0] : undefined);
  const matchFromJobForm = Boolean(matches[0] && match && matches[0].transactionId === match.transactionId);
  if (matchFromJobForm && match && match.transactionId !== candidates.at(-1)) {
    const receipt = await openReceipt(match.transactionId);
    if (receipt.drillInFailed) {
      throw new Error(`Termination ${match.transactionId} could not reopen its job form while restoring its audit receipt`);
    }
    const actual = await readTerminationJob(frame);
    const commVal = await comments.commentsTextarea(frame).inputValue();
    const initVal = await comments.initiatorCommentsTextarea(frame).inputValue();
    const commentsOk =
      commentsMatchTermination(commVal, expectedComments) &&
      commentsMatchTermination(initVal, expectedComments);
    if (
      receipt.status !== match.approvalStatus ||
      !hireEffectiveDateMatches(receipt.effectiveDate, effectiveDate) ||
      actual.eid !== eid ||
      actual.effectiveDate !== effectiveDate ||
      !matchesSeparationJob(actual, job) ||
      (match.approvalStatus === "Pending" && !commentsOk)
    ) {
      throw new Error(`Termination ${match.transactionId} changed while restoring its audit receipt`);
    }
  }
  return match ?? { found: false, transactionId: "", approvalStatus: "", effectiveDate: "" };
}
