import type { Page } from "playwright";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import { I9_URL } from "@hr-automation/services/config";
import { login as loginSelectors } from "./selectors.js";
import { safeClick } from "../common/index.js";
import {
  fillSsoCredentials,
  clickSsoSubmit,
  isSsoFormReady,
  waitForSsoForm,
} from "@hr-automation/browser/auth/sso-fields";
import { pollDuoApproval } from "@hr-automation/browser/auth/duo-poll";
import { requestDuoApproval } from "@hr-automation/browser/auth/duo-queue";

export async function loginToI9(
  page: Page,
  instance?: string,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  log.step("Navigating to I-9 Complete (UCOP portal)...");
  await page.goto(I9_URL, { waitUntil: "domcontentloaded", timeout: 15_000 });
  log.step(`Landing page loaded | URL: ${page.url()}`);

  if (page.url().includes("i9complete.com")) {
    log.success("I-9 Complete already authenticated");
    return true;
  }

  await safeClick(loginSelectors.appLaunchLink(page), {
    timeout: 10_000,
    label: "i9 application launch link",
  });
  log.step(`After launch click | URL: ${page.url()}`);

  const idpSelect = loginSelectors.idpSelect(page);
  if (await idpSelect.isVisible({ timeout: 10_000 }).catch(() => false)) {
    await idpSelect.selectOption(
      { label: "University of California, San Diego" },
      { timeout: 10_000 },
    );
    await safeClick(loginSelectors.idpSelectButton(page), {
      timeout: 10_000,
      label: "i9 WAYF campus select",
    });
    log.step(`Selected UC San Diego | URL: ${page.url()}`);
  }

  if (!(await isSsoFormReady(page)) && !(await waitForSsoForm(page, 15_000))) {
    log.error(`I-9 SSO form did not render (URL: ${page.url()})`);
    return false;
  }
  try {
    await fillSsoCredentials(page);
    await clickSsoSubmit(page, { abortSignal });
  } catch (err) {
    if (abortSignal?.aborted) throw err;
    log.error(
      `I-9 SSO field fill/submit failed: ${errorMessage(err)}`,
    );
    return false;
  }
  log.step(`After I-9 SSO submit | URL: ${page.url()}`);

  const duoOptions = {
    timeoutSeconds: 180,
    successUrlMatch: (url: string) =>
      url.includes("i9complete.com") && !url.includes("duosecurity"),
    systemLabel: "I9",
    abortSignal,
  };
  const approved = instance
    ? await requestDuoApproval(page, { ...duoOptions, system: "I9", instance })
    : await pollDuoApproval(page, duoOptions);
  if (!approved) {
    log.error("I-9 Complete Duo approval failed/timed out");
    return false;
  }
  log.step(`Logged in | URL: ${page.url()}`);

  await dismissTrainingNotification(page);

  log.success("I-9 Complete authenticated");
  return true;
}

export async function dismissTrainingNotification(page: Page): Promise<void> {
  const isTrainingUrl = page.url().toLowerCase().includes("training");
  const dismissBtn = loginSelectors.dismissNotificationButton(page);

  if (isTrainingUrl) {
    try {
      await dismissBtn.waitFor({ state: "visible", timeout: 10_000 });
    } catch (ignored) { void ignored; }
  }

  const isVisible = await dismissBtn.isVisible().catch(() => false);
  if (!isVisible && !isTrainingUrl) {
    log.step("No training notification — continuing");
    return;
  }

  if (isVisible) {
    log.step("Dismissing training notification...");
    try {
      await safeClick(dismissBtn, {
        timeout: 5_000,
        label: "i9 training dismiss button",
      });
      const confirmBtn = loginSelectors.confirmYesButton(page);
      await confirmBtn.waitFor({ state: "visible", timeout: 5_000 }).catch(() => {});
      await safeClick(confirmBtn, {
        timeout: 5_000,
        label: "i9 confirm yes button",
      });
      log.step("Training notification dismissed");

      await page.waitForURL(
        (url) => !url.pathname.toLowerCase().includes("training"),
        { timeout: 15_000 },
      );
    } catch (err) {
      log.warn(
        `I9 training notification was present but dismissal did not complete (confirm click or dashboard navigation failed) — page may still show the modal: ${errorMessage(err)}`,
      );
    }
  }
}
