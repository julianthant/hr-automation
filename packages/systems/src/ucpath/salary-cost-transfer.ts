import type { FrameLocator, Locator, Page } from "playwright";
import { z } from "zod/v4";
import { errorMessage } from "@hr-automation/domain/errors";
import { log } from "@hr-automation/tracker/log";
import { dismissPeopleSoftDialog, readPeopleSoftDialogText, waitForPeopleSoftProcessing } from "./navigate.js";
import { getContentFrame, salaryCostTransfer as sct } from "./selectors.js";

const action = { timeout: 15_000 };
const processing = { timeout: 120_000 };
const applyWorkStudyLabel = "Apply Work-study";
const otherReasonLabel = "Other (Specify in Comments)";
const validationDialog = /There are errors on this page\s*\**\s*\(18112,\s*1032\)/i;
const validationServiceError = /^Combination Code Validation Failed with reason:\s*Communication Error\s*-\s*Web service Error\s*\(31001,\s*94\)$/i;

export async function openSalaryCostTransfer(page: Page): Promise<void> {
  const frame = getContentFrame(page);
  const home = sct.peopleSoftHomepage(page);
  const tile = sct.ledgerTasks(page);
  const picker = sct.homepagePicker(page);
  await home.or(tile).or(picker).first().waitFor({ state: "visible", ...action });
  if (!(await tile.isVisible())) {
    if (!(await picker.isVisible())) await home.click(action);
    await picker.click(action);
    await sct.ledgerHomepage(page).click(action);
  }
  await tile.click(action);

  const process = sct.process(page);
  const folder = sct.costTransfer(page);
  await process.or(folder).first().waitFor({ state: "visible", ...action });
  if (!(await process.isVisible())) await folder.click(action);
  await process.click(action);

  await sct.add(frame).click(action);
  await sct.fromDate(frame).waitFor({ state: "visible", ...action });
}

async function readSctPageErrors(page: Page, frame: FrameLocator): Promise<{ dialog: string; errors: string[] }> {
  await waitForPeopleSoftProcessing(frame, processing.timeout);
  await sct.processing(frame).first().waitFor({ state: "hidden", ...processing });
  const dialog = await readPeopleSoftDialogText(page);
  const errors = (await sct.errors(frame).allTextContents()).map((text) => text.trim()).filter(Boolean);
  return { dialog, errors };
}

async function waitForSctProcessing(page: Page, frame: FrameLocator): Promise<void> {
  const { dialog, errors } = await readSctPageErrors(page, frame);
  if (dialog || errors.length) {
    throw new Error(`UCPath Salary Cost Transfer: ${[dialog, ...errors].filter(Boolean).join(" | ")}`);
  }
}

async function readSctValidationMessage(page: Page, frame: FrameLocator, alwaysRead: boolean): Promise<string> {
  const { dialog, errors } = await readSctPageErrors(page, frame);
  if (dialog && (!validationDialog.test(dialog) || !(await dismissPeopleSoftDialog(page)))) {
    throw new Error(`UCPath SCT: ${dialog}`);
  }
  const messages = sct.validationMessages(frame);
  const onMessages = await messages.isVisible();
  if (!alwaysRead && !dialog && !errors.length && !onMessages) return "";

  if (!onMessages) await sct.validationTab(frame).click(action);
  const message = (await messages.inputValue(action)).trim();
  if ((!message && (dialog || errors.length)) ||
      errors.some((error) => !message.includes(error) && !dialog.includes(error))) {
    throw new Error(`UCPath SCT: ${[dialog, ...errors, message].filter(Boolean).join(" | ")}`);
  }
  if (!message) await sct.reviewTab(frame).click(action);
  return message;
}

async function assertEditableDraft(frame: FrameLocator, draftId: string): Promise<void> {
  const actualId = (await sct.draftId(frame).innerText(action)).trim();
  const status = (await sct.transferStatus(frame).innerText(action)).trim();
  if (actualId !== draftId || status !== "Initiated") {
    throw new Error(`Expected editable draft ${draftId}, found ${actualId} with status "${status}"`);
  }
}

async function validateSctDraft(page: Page, frame: FrameLocator, draftId: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    await assertEditableDraft(frame, draftId);
    await sct.validate(frame).click(action);
    const message = await readSctValidationMessage(page, frame, true);
    if (!message) return;
    if (attempt === 2 || !validationServiceError.test(message)) {
      throw new Error(`UCPath SCT ${draftId} validation requires review: ${message}`);
    }
    log.warn(`UCPath SCT ${draftId}: retrying validation after service error (31001,94)`);
    await sct.reviewTab(frame).click(action);
  }
}

async function fillField(locator: Locator, value: string): Promise<void> {
  await locator.fill(value, action);
  await locator.press("Tab", action);
}

async function readPayrollRows(frame: FrameLocator) {
  const [checkboxes, positions] = await Promise.all([
    sct.payrollCheckboxes(frame).evaluateAll((elements: HTMLInputElement[]) => elements.map((element) => ({
      index: element.id.slice(element.id.lastIndexOf("$") + 1),
      checked: element.checked,
      disabled: element.disabled,
    }))),
    sct.payrollPositions(frame).evaluateAll((elements) => elements.map((element) =>
      [element.id.slice(element.id.lastIndexOf("$") + 1), (element.textContent ?? "").trim()] as const)),
  ]);
  const positionsByIndex = new Map(positions);
  if (positionsByIndex.size !== positions.length ||
      checkboxes.some(({ index }) => !/^\d+$/.test(index) || !positionsByIndex.has(index)) ||
      new Set(checkboxes.map(({ index }) => index)).size !== checkboxes.length) {
    throw new Error("UCPath SCT: could not match each dated payroll checkbox to a single Position Number cell");
  }
  return checkboxes.map((row) => ({ ...row, position: positionsByIndex.get(row.index) }));
}

async function selectPayrollByPosition(page: Page, frame: FrameLocator, positionNumber: string): Promise<number> {
  await sct.showPayrollColumns(frame).click(action);
  await waitForSctProcessing(page, frame);
  const next = sct.payrollNextRow(frame);
  if (await next.isVisible() && await next.getAttribute("alt", action) !== "Show next row (inactive button)") {
    throw new Error("UCPath SCT: payroll results span multiple pages. Position selection requires all rows in one view.");
  }

  let rows = await readPayrollRows(frame);
  const matches = rows.filter((row) => row.position === positionNumber && !row.disabled);
  if (!matches.length) {
    throw new Error(`UCPath SCT: no selectable payroll rows for position ${positionNumber}`);
  }
  if (rows.some((row) => row.checked)) {
    await sct.deselectAll(frame).click(action);
    await waitForSctProcessing(page, frame);
    rows = await readPayrollRows(frame);
    if (rows.some((row) => row.checked)) throw new Error("UCPath SCT: could not clear default payroll selections");
  }

  for (const { index } of matches) {
    const row = rows.find((item) => item.index === index);
    if (row?.position !== positionNumber || row.disabled) {
      throw new Error(`UCPath SCT: payroll row ${index} changed while selecting position ${positionNumber}`);
    }
    if (row.checked) continue;
    await sct.payrollCheckbox(frame, index).click(action);
    await waitForSctProcessing(page, frame);
    rows = await readPayrollRows(frame);
    const otherPositions = rows.filter((item) => item.checked && item.position !== positionNumber)
      .map((item) => item.position || "(blank)");
    if (otherPositions.length) {
      await sct.deselectAll(frame).click(action);
      await waitForSctProcessing(page, frame);
      throw new Error(`UCPath SCT: selecting position ${positionNumber} also selected ${otherPositions.length} payroll row(s) for position(s) ${[...new Set(otherPositions)].join(", ")}. Stopped before Save.`);
    }
  }

  const selected = rows.filter((row) => row.checked);
  if (selected.length !== matches.length ||
      matches.some(({ index }) => !selected.some((row) => row.index === index && row.position === positionNumber))) {
    throw new Error(`UCPath SCT: could not verify all selected payroll rows for position ${positionNumber}`);
  }
  return selected.length;
}

export async function searchSalaryCostTransfer(
  page: Page,
  inputs: { emplId: string; positionNumber: string; fromDate: string; thruDate: string },
): Promise<{ emplRecord: string; selectedRows: number }> {
  const { emplId, positionNumber, fromDate, thruDate } = inputs;
  const frame = getContentFrame(page);
  await sct.earnsEndDate(frame).check(action);
  await fillField(sct.fromDate(frame), fromDate);
  await fillField(sct.thruDate(frame), thruDate);
  await fillField(sct.emplId(frame), emplId);
  await sct.recordLookup(frame).click(action);

  const lookup = sct.lookupFrame(page);
  const rows = sct.positionRow(lookup, positionNumber);
  try {
    await rows.first().waitFor({ state: "visible", ...action });
  } catch (cause) {
    throw new Error(`UCPath SCT employee ${emplId}: position ${positionNumber} was not found in the employment record lookup`, { cause });
  }
  if (await rows.count() !== 1 || !(await rows.evaluate((row, expected) => {
    const element = row as HTMLTableRowElement;
    const table = element.closest("table");
    const headers = Array.from(table?.rows ?? []).find((r) => Array.from(r.cells).some((cell) =>
      cell.textContent?.replace(/\s+/g, " ").trim() === "Position Number"));
    const index = Array.from(headers?.cells ?? []).findIndex((cell) =>
      cell.textContent?.replace(/\s+/g, " ").trim() === "Position Number");
    return index >= 0 && element.cells[index]?.textContent?.trim() === expected;
  }, positionNumber, action))) {
    throw new Error(`UCPath SCT employee ${emplId}: could not identify one employment record for position ${positionNumber}`);
  }
  const record = sct.recordLink(rows);
  const emplRecord = (await record.innerText(action)).trim();
  await record.click(action);
  await lookup.owner().waitFor({ state: "hidden", ...action });
  await waitForSctProcessing(page, frame);

  const fields = [
    [sct.fromDate(frame), fromDate, "From Date"],
    [sct.thruDate(frame), thruDate, "Thru Date"],
    [sct.emplId(frame), emplId, "Empl ID"],
    [sct.emplRecord(frame), emplRecord, "Empl Record"],
  ] as const;
  for (const [locator, expected, label] of fields) {
    const actual = (await locator.inputValue(action)).trim();
    if (actual !== expected) {
      throw new Error(`UCPath SCT employee ${emplId}: expected ${label} "${expected}", found "${actual}"`);
    }
  }
  if (!(await sct.earnsEndDate(frame).isChecked(action))) {
    throw new Error(`UCPath SCT employee ${emplId}: Earns End Date search mode changed`);
  }

  await sct.search(frame).click(action);
  await waitForSctProcessing(page, frame);
  const checkboxes = sct.payrollCheckboxes(frame);
  if (!(await checkboxes.count())) {
    throw new Error(`UCPath SCT employee ${emplId} record ${emplRecord}: no payroll rows with a Pay End Date from ${fromDate} through ${thruDate}`);
  }
  const selectedRows = await selectPayrollByPosition(page, frame, positionNumber);
  return { emplRecord, selectedRows };
}

export async function saveSalaryCostTransfer(page: Page): Promise<string> {
  const frame = getContentFrame(page);
  await sct.save(frame).click(action);
  await waitForSctProcessing(page, frame);
  const draftId = (await sct.draftId(frame).innerText(processing)).trim();
  if (!/^SCT\d+$/.test(draftId)) throw new Error(`UCPath SCT: invalid draft ID "${draftId}"`);
  return draftId;
}

export async function enterSalaryCostTransfer(page: Page, draftId: string): Promise<string[]> {
  const frame = getContentFrame(page);
  await sct.run(frame).click(action);
  await sct.workStudy(frame).first().waitFor({ state: "visible", ...processing });
  if (await sct.viewAll(frame).isVisible()) {
    await sct.viewAll(frame).click(action);
    await waitForSctProcessing(page, frame);
  }

  const dropdowns = sct.workStudy(frame);
  const count = await dropdowns.count();
  if (!count) throw new Error("UCPath SCT: no Work Study groups were displayed");
  for (let i = 0; i < count; i++) {
    await dropdowns.nth(i).selectOption({ label: applyWorkStudyLabel }, action);
    await waitForSctProcessing(page, frame);
  }
  const choices = await dropdowns.evaluateAll((elements) =>
    elements.map((element) => (element as HTMLSelectElement).selectedOptions[0]?.label));
  if (choices.length !== count || choices.some((label) => label !== applyWorkStudyLabel)) {
    throw new Error("UCPath SCT: Apply Work-study did not persist in every group");
  }

  const tables = await sct.payPeriodTables(frame).all();
  const dateGroups = await Promise.all(tables.map(async (table) => {
    const dates = await sct.payPeriodDates(table).allTextContents();
    return dates.map((date) => date.trim());
  }));
  if (dateGroups.length !== count) {
    throw new Error(`UCPath SCT: expected ${count} Pay Period End Date tables, found ${dateGroups.length}`);
  }
  const { dates, comment } = buildSctComment(dateGroups);
  const comments = sct.requesterComments(frame);
  await fillField(comments, comment);
  const reason = sct.reasonCode(frame);
  await reason.selectOption({ label: otherReasonLabel }, action);
  await validateSctDraft(page, frame, draftId);
  const reasonLabel = await reason.evaluate((element) => (element as HTMLSelectElement).selectedOptions[0]?.label);
  if (await comments.inputValue(action) !== comment || reasonLabel !== otherReasonLabel
      || !(await sct.submit(frame).isEnabled(action))) {
    throw new Error("UCPath SCT: validation did not leave the expected comments, reason code, and enabled Submit button");
  }
  return dates;
}

export function buildSctComment(dateGroups: string[][]): { dates: string[]; comment: string } {
  if (!dateGroups.length) throw new Error("UCPath SCT: no Pay Period End Dates found");
  if (dateGroups.some((group) => group.length === 0)) throw new Error("UCPath SCT: empty Pay Period End Date table");
  const dateByIso = new Map<string, string>();
  for (const date of dateGroups.flat()) {
    const match = date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    const iso = match && `${match[3]}-${match[1]}-${match[2]}`;
    if (!iso || !z.iso.date().safeParse(iso).success) {
      throw new Error(`UCPath SCT: invalid Pay Period End Date "${date}"`);
    }
    dateByIso.set(iso, date);
  }
  const dates = [...dateByIso].sort(([left], [right]) => left.localeCompare(right)).map(([, date]) => date);
  const comment = `Retroactively charging Work Study for PPE ${dates.join(", ")}.`;
  if (comment.length > 254) throw new Error("UCPath SCT: pay period dates exceed the 254-character Requester Comments limit");
  return { dates, comment };
}

export async function submitSalaryCostTransfer(page: Page, draftId: string): Promise<string> {
  const frame = getContentFrame(page);
  try {
    for (let attempt = 1; ; attempt++) {
      await assertEditableDraft(frame, draftId);
      await sct.submit(frame).click(action);
      const message = await readSctValidationMessage(page, frame, false);
      if (!message) break;
      if (attempt === 2 || !validationServiceError.test(message)) throw new Error(message);

      log.warn(`UCPath SCT ${draftId}: revalidating the saved draft before retrying Submit after service error (31001,94)`);
      await sct.reviewTab(frame).click(action);
      await validateSctDraft(page, frame, draftId);
    }

    await sct.transferStatus(frame).filter({ hasText: /^Submitted$/ }).waitFor({ state: "visible", ...processing });
    const text = await sct.pendingReceipt(frame).innerText(processing);
    const transactionId = text.match(/Run Cntl:\s*(SCT\d+)\b/i)?.[1];
    if (transactionId === draftId) return transactionId;
    throw new Error(`Unexpected approval receipt "${transactionId}"`);
  } catch (cause) {
    throw new Error(`UCPath SCT ${draftId}: submission could not be confirmed: ${errorMessage(cause)}. Review this draft ID in UCPath before attempting another transfer.`, { cause });
  }
}
