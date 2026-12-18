import type { Page, FrameLocator } from "playwright";
import { ONBASE_URL } from "@hr-automation/services/config";
import { log } from "@hr-automation/tracker/log";
import { safeClick, safeFill } from "../common/index.js";
import { onbaseSelectors } from "./selectors.js";
import {
  classifyOnbasePage,
  onbaseStateNeedsReauth,
  OnbasePageStateError,
} from "./page-state.js";

export const ONBASE_EC_DOCUMENT_TYPE = "X_HR_Emergency Contact";
export const ONBASE_PDF_FILE_TYPE = "PDF (.pdf)";
export const ONBASE_EMPLOYEE_LOOKUP_KEYSET = "Employee Lookup";
export const ONBASE_EC_DOCUMENT_NAME = "EMERGENCY CONTACT INFORMATION";

export const ONBASE_REQUIRED_KEYWORDS = [
  "UCPath ID",
  "Last Name",
  "First Name",
  "Document Name",
  "Department Name",
  "Department Code",
  "Vice Chancellor",
  "Vice Chancellor Code",
] as const;

const COMBOBOX_KEYWORDS = new Set<string>([
  "Department Name",
  "Department Code",
  "Vice Chancellor",
  "Vice Chancellor Code",
]);

function importFrame(page: Page): FrameLocator {
  return onbaseSelectors.importForm.frame(page);
}

const NAV_PANEL_RECOVERY_ATTEMPTS = 3;

const NAV_PANEL_RECOVERY_BACKOFF_MS = [0, 2_000, 5_000] as const;

const dialogGuardedPages = new WeakSet<Page>();

export function installOnbaseDialogGuard(page: Page): void {
  if (dialogGuardedPages.has(page)) return;
  dialogGuardedPages.add(page);
  page.on("dialog", (dialog) => {
    if (dialog.type() === "beforeunload") {
      dialog.accept().catch(() => undefined);
    } else {
      dialog.dismiss().catch(() => undefined);
    }
  });
}

async function ensureNavPanelReady(page: Page): Promise<void> {
  const mainMenu = onbaseSelectors.nav.mainMenuButton(page);

  for (let attempt = 1; attempt <= NAV_PANEL_RECOVERY_ATTEMPTS; attempt++) {
    const state = await classifyOnbasePage(page);
    if (state === "authenticated") return;
    if (onbaseStateNeedsReauth(state)) {
      throw new OnbasePageStateError(state, "openImportDocument");
    }

    const backoff =
      NAV_PANEL_RECOVERY_BACKOFF_MS[attempt - 1] ??
      NAV_PANEL_RECOVERY_BACKOFF_MS[NAV_PANEL_RECOVERY_BACKOFF_MS.length - 1];
    if (backoff > 0) await page.waitForTimeout(backoff);

    log.step(
      `OnBase: NavPanel not ready (${state}) — reloading NavPanel.aspx (${attempt}/${NAV_PANEL_RECOVERY_ATTEMPTS})`,
    );
    await page
      .goto(ONBASE_URL, { waitUntil: "domcontentloaded", timeout: 15_000 })
      .catch(() => undefined);
    await mainMenu
      .waitFor({ state: "visible", timeout: 15_000 })
      .catch(() => undefined);
  }

  const finalState = await classifyOnbasePage(page);
  if (finalState !== "authenticated") {
    throw new OnbasePageStateError(finalState, "openImportDocument");
  }
}

const IMPORT_MENU_ATTEMPTS = 3;

export async function openImportDocument(page: Page): Promise<void> {
  log.step("OnBase: opening Import Document...");
  installOnbaseDialogGuard(page);
  await ensureNavPanelReady(page);

  const frame = importFrame(page);
  const formField = onbaseSelectors.importForm.ucpathIdInput(frame);
  const menuItem = onbaseSelectors.nav.importDocumentMenuItem(page);

  for (let attempt = 1; attempt <= IMPORT_MENU_ATTEMPTS; attempt++) {
    if (!(await menuItem.isVisible().catch(() => false))) {
      await safeClick(onbaseSelectors.nav.mainMenuButton(page), {
        label: "onbase.nav.mainMenuButton",
        timeout: 10_000,
      });
      await page.waitForTimeout(600);
    }
    await safeClick(menuItem, {
      label: "onbase.nav.importDocumentMenuItem",
      timeout: 10_000,
    });

    const rendered = await formField
      .waitFor({ state: "visible", timeout: attempt === IMPORT_MENU_ATTEMPTS ? 15_000 : 7_000 })
      .then(() => true)
      .catch(() => false);
    if (rendered) {
      await clearLeftoverQueuedDocuments(page);
      log.step("OnBase: Import Document form ready");
      return;
    }
    log.warn(
      `OnBase: Import Document form did not render after the menu click (attempt ${attempt}/${IMPORT_MENU_ATTEMPTS}) — re-clicking`,
    );
  }
  throw new Error(
    "OnBase: Import Document form did not render after repeated Main Menu clicks",
  );
}

async function clearLeftoverQueuedDocuments(page: Page): Promise<void> {
  const queueFrame = onbaseSelectors.documentQueue.frame(page);
  const removeButtons = onbaseSelectors.documentQueue.removeButtons(queueFrame);
  let leftover: number;
  try {
    leftover = await removeButtons.count();
  } catch (err) {
    throw new Error(
      `OnBase: could not read the Document Queue to check for leftover documents — refusing to attach (duplicate-import risk): ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  if (leftover === 0) return;

  log.warn(
    `OnBase: ${leftover} document(s) left queued by a prior attempt — removing before attach`,
  );
  for (let i = 0; i < leftover + 2; i++) {
    if ((await removeButtons.count().catch(() => 0)) === 0) return;
    await removeButtons.first().click({ timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
  }
  if ((await removeButtons.count().catch(() => 0)) > 0) {
    throw new Error(
      "OnBase: could not clear leftover queued document(s) — refusing to attach (duplicate-import risk)",
    );
  }
}

export async function selectDocumentType(page: Page, label: string): Promise<void> {
  const frame = importFrame(page);
  await onbaseSelectors.importForm.documentTypesSelect(frame).selectOption({ label });
  await onbaseSelectors.importForm.ucpathIdInput(frame).waitFor({
    state: "visible",
    timeout: 10_000,
  });
  log.step(`OnBase: document type → ${label}`);
}

export async function selectFileType(page: Page, label: string): Promise<void> {
  const frame = importFrame(page);
  await onbaseSelectors.importForm.fileTypeSelect(frame).selectOption({ label });
  log.step(`OnBase: file type → ${label}`);
}

export async function ensureKeyset(
  page: Page,
  keyset: string = ONBASE_EMPLOYEE_LOOKUP_KEYSET,
): Promise<void> {
  const frame = importFrame(page);
  const select = onbaseSelectors.importForm.keysetLookupSelect(frame);
  const current = await select.inputValue().catch(() => "");
  if (current !== keyset) {
    await select.selectOption({ label: keyset }).catch(async () => {
      await select.selectOption(keyset);
    });
    log.step(`OnBase: keyset → ${keyset}`);
  }
}

export interface OnbaseFilePayload {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export async function chooseFile(
  page: Page,
  file: string | OnbaseFilePayload,
): Promise<void> {
  const frame = importFrame(page);
  const fileName = typeof file === "string" ? (file.split("/").pop() ?? file) : file.name;
  await onbaseSelectors.importForm.fileInput(frame).setInputFiles(file);

  const queueFrame = onbaseSelectors.documentQueue.frame(page);
  const queuedRow = onbaseSelectors.documentQueue.queuedRow(queueFrame, fileName);
  try {
    await queuedRow.first().waitFor({ state: "visible", timeout: 15_000 });
  } catch {
    throw new Error(
      `OnBase: attached ${fileName} but it never appeared in the Document Queue — upload did not land`,
    );
  }
  log.step(`OnBase: attached file ${fileName} (queued Pending Import)`);
}

async function closeKeysetDialog(page: Page, dismissNoMatch: boolean): Promise<void> {
  if (dismissNoMatch) {
    await onbaseSelectors.keysetLookup
      .noMatchOkButton(page)
      .click({ timeout: 3_000 })
      .catch(() => undefined);
  }
  await onbaseSelectors.keysetLookup
    .closeButton(page)
    .click({ timeout: 3_000 })
    .catch(() => undefined);
}

export type KeysetLookupResult = "selected" | "no-match";

const SELECT_EMPLOYEE_CLICK_ATTEMPTS = 3;

export async function lookupEmployeeViaKeyset(
  page: Page,
  ucpathId: string,
  timeoutMs = 20_000,
): Promise<KeysetLookupResult> {
  const frame = importFrame(page);
  await safeFill(onbaseSelectors.importForm.ucpathIdInput(frame), ucpathId, {
    label: "onbase.importForm.ucpathIdInput",
    timeout: 10_000,
  });

  await safeClick(onbaseSelectors.importForm.keysetApplyButton(frame), {
    label: "onbase.importForm.keysetApplyButton",
    timeout: 10_000,
  });
  await onbaseSelectors.keysetLookup
    .dialog(page)
    .waitFor({ state: "visible", timeout: 10_000 });

  const modal = onbaseSelectors.keysetLookup.frame(page);
  await safeFill(onbaseSelectors.keysetLookup.ucpathIdInput(modal), ucpathId, {
    label: "onbase.keysetLookup.ucpathIdInput",
    timeout: 10_000,
  });
  await safeClick(onbaseSelectors.keysetLookup.findButton(modal), {
    label: "onbase.keysetLookup.findButton",
    timeout: 10_000,
  });
  log.step(`OnBase: Employee Lookup Find for UCPath ID ${ucpathId}`);

  const selectBtn = onbaseSelectors.keysetLookup.selectEmployeeButton(page);
  const noMatch = onbaseSelectors.keysetLookup.noMatchMessage(page);
  const lastName = onbaseSelectors.importForm.keywordInput(frame, "Last Name");

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await noMatch.isVisible({ timeout: 400 }).catch(() => false)) {
      log.warn(`OnBase: Employee Lookup found no match for UCPath ID ${ucpathId}`);
      await closeKeysetDialog(page, true);
      return "no-match";
    }
    if (await selectBtn.isEnabled({ timeout: 400 }).catch(() => false)) {
      const dialog = onbaseSelectors.keysetLookup.dialog(page);
      let dialogClosed = false;
      for (let attempt = 1; attempt <= SELECT_EMPLOYEE_CLICK_ATTEMPTS; attempt++) {
        await safeClick(selectBtn, {
          label: "onbase.keysetLookup.selectEmployeeButton",
          timeout: 10_000,
        });
        dialogClosed = await dialog
          .waitFor({ state: "hidden", timeout: 4_000 })
          .then(
            () => true,
            () => false,
          );
        if (dialogClosed) break;
        log.warn(
          `OnBase: Select Employee click did not close the Employee Lookup dialog for UCPath ID ${ucpathId} (attempt ${attempt}/${SELECT_EMPLOYEE_CLICK_ATTEMPTS}) — re-clicking`,
        );
      }
      if (!dialogClosed) {
        await closeKeysetDialog(page, false);
        throw new Error(
          `OnBase: Select Employee for UCPath ID ${ucpathId} never closed the Employee Lookup dialog after ${SELECT_EMPLOYEE_CLICK_ATTEMPTS} clicks — selection postback did not fire`,
        );
      }
      const settle = Date.now() + Math.min(8_000, timeoutMs);
      while (Date.now() < settle) {
        const v = await lastName.inputValue().catch(() => "");
        if (v.trim()) {
          log.step(`OnBase: keyset selected employee (Last Name = ${v.trim()})`);
          return "selected";
        }
        await page.waitForTimeout(400);
      }
      throw new Error(
        `OnBase: selected employee for UCPath ID ${ucpathId} but keywords did not populate — retrying from a fresh form`,
      );
    }
    await page.waitForTimeout(400);
  }

  await closeKeysetDialog(page, false);
  throw new Error(
    `OnBase: Employee Lookup returned neither a match nor no-match for UCPath ID ${ucpathId} within ${Math.round(timeoutMs / 1000)}s — keyset postback stalled`,
  );
}

export async function readRequiredKeywordValues(
  page: Page,
): Promise<Record<string, string>> {
  const frame = importFrame(page);
  const out: Record<string, string> = {};
  for (const label of ONBASE_REQUIRED_KEYWORDS) {
    const locator = COMBOBOX_KEYWORDS.has(label)
      ? onbaseSelectors.importForm.keywordCombobox(frame, label)
      : onbaseSelectors.importForm.keywordInput(frame, label);
    out[label] = (await locator.inputValue().catch(() => "")).trim();
  }
  return out;
}

export async function fillKeyword(page: Page, label: string, value: string): Promise<void> {
  const frame = importFrame(page);
  const locator = COMBOBOX_KEYWORDS.has(label)
    ? onbaseSelectors.importForm.keywordCombobox(frame, label)
    : onbaseSelectors.importForm.keywordInput(frame, label);
  await safeFill(locator, value, {
    label: `onbase.importForm.keyword:${label}`,
    timeout: 10_000,
  });
}

export async function setDocumentName(
  page: Page,
  value: string = ONBASE_EC_DOCUMENT_NAME,
): Promise<void> {
  const frame = importFrame(page);
  await safeFill(onbaseSelectors.importForm.documentNameInput(frame), value, {
    label: "onbase.importForm.documentNameInput",
    timeout: 10_000,
  });
  log.step(`OnBase: document name → ${value}`);
}

export async function isImportEnabled(page: Page): Promise<boolean> {
  const frame = importFrame(page);
  return onbaseSelectors.importForm.importButton(frame).isEnabled().catch(() => false);
}

export async function waitForImportEnabled(
  page: Page,
  timeoutMs = 10_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isImportEnabled(page)) return true;
    await page.waitForTimeout(400);
  }
  return isImportEnabled(page);
}

export async function clickImport(page: Page): Promise<void> {
  const frame = importFrame(page);
  await safeClick(onbaseSelectors.importForm.importButton(frame), {
    label: "onbase.importForm.importButton",
    timeout: 15_000,
  });
  log.step("OnBase: Import clicked");
}
