import type { Page } from "playwright";
import { setTimeout as sleep } from "node:timers/promises";
import { log } from "@hr-automation/tracker/log";
import { errorMessage } from "@hr-automation/domain/errors";
import type { I9EmployeeInput, I9Result } from "./types.js";
import { profile, remoteI9, dashboard } from "./selectors.js";
import {
  clickWithKendoRecovery,
  closeAllKendoWindows,
  snapshotKendoWindows,
} from "./navigate.js";
import { I9_APP_URL } from "@hr-automation/services/config";
import { safeClick, safeFill } from "../common/index.js";

export function classifyI9CreateSignals(
  errorVisible: boolean,
  successVisible: boolean,
): "error" | "success" | "pending" {
  if (errorVisible) return "error";
  if (successVisible) return "success";
  return "pending";
}

export function isI9PostCreateRoute(rawUrl: string, expectedProfileId: string): boolean {
  if (!URL.canParse(rawUrl)) return false;
  const url = new URL(rawUrl);
  if (url.origin !== new URL(I9_APP_URL).origin) return false;
  if (url.pathname !== `/employee/profile/${encodeURIComponent(expectedProfileId)}`) return false;
  if (url.hash) return false;
  if (url.search === "") return true;
  return (
    url.searchParams.size === 1 &&
    url.searchParams.get("isNewProfileCreated") === "true"
  );
}

async function waitForI9CreateOutcome(
  page: Page,
  timeoutMs = 15_000,
): Promise<"error" | "success" | "timeout"> {
  const errorLocator = remoteI9.createErrorMessage(page);
  const successLocator = remoteI9.createSuccessConfirmation(page);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const signal = classifyI9CreateSignals(
      await errorLocator.isVisible(),
      await successLocator.isVisible(),
    );
    if (signal !== "pending") return signal;
    await sleep(250);
  }
  return "timeout";
}

export async function fillI9EmployeeProfileWithoutSaving(
  page: Page,
  input: I9EmployeeInput,
): Promise<{ filled: true }> {
  log.step("DRY RUN: opening the I-9 Employee Profile form (will fill, then abandon without saving)...");
  await closeAllKendoWindows(page);
  await clickWithKendoRecovery(page, dashboard.createNewI9Link(page), "create new I-9");
  await page.waitForURL("**/employee/profile", { timeout: 10_000 });
  log.step("Employee Profile form loaded");

  await fillEmployeeProfile(page, input);
  log.success("DRY RUN: I-9 Employee Profile form filled (Save & Continue deliberately NOT clicked)");

  return { filled: true };
}

export async function abandonI9ProfileForm(page: Page): Promise<void> {
  await page.goBack({ waitUntil: "domcontentloaded", timeout: 20_000 });
  const url = page.url();
  if (/\/employee\/profile/.test(url)) {
    throw new Error(
      `I-9 profile form was not abandoned — still on ${url} after going back. `
      + `The browser is parked on a filled, unsaved profile form; the next item's `
      + `"Create New I-9" click would fail.`,
    );
  }
  log.step(`DRY RUN: I-9 profile form abandoned, back on ${url} (no profile created)`);
}

export async function createI9Employee(
  page: Page,
  input: I9EmployeeInput,
): Promise<I9Result> {
  try {
    log.step("Clicking 'Create New I-9 : New Employee'...");
    await closeAllKendoWindows(page);
    log.debug(`I9 create — pre-click state: ${await snapshotKendoWindows(page)}`);
    await clickWithKendoRecovery(page, dashboard.createNewI9Link(page), "create new I-9");
    await page.waitForURL("**/employee/profile", { timeout: 10_000 });
    log.step("Employee Profile form loaded");

    await fillEmployeeProfile(page, input);

    log.step("Clicking Save & Continue...");
    await safeClick(profile.saveContinueButton(page), {
      timeout: 10_000,
      label: "i9 save and continue button",
    });

    await profile
      .loaderOverlay(page)
      .waitFor({ state: "hidden", timeout: 15_000 })
      .catch(() => {});
    await page.waitForTimeout(1_000);

    const errorSummary = profile.errorSummary(page);
    const hasError = await errorSummary.isVisible({ timeout: 3_000 }).catch(() => false);
    if (hasError) {
      const errorText = await errorSummary.locator("..").locator("div").textContent().catch(() => "Unknown validation error");
      return { success: false, profileId: null, error: `Validation error: ${errorText}` };
    }

    const okBtn = profile.okButtonFirst(page);
    const duplicateDialog = profile.duplicateDialog(page);

    let isOk = false;
    let isDuplicate = false;
    let savedRouteId: string | null = null;
    {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        if (await errorSummary.isVisible().catch(() => false)) {
          const errorText = await errorSummary.locator("..").locator("div").textContent().catch(() => "Unknown validation error");
          return { success: false, profileId: null, error: `Validation error: ${errorText}` };
        }
        if (await duplicateDialog.isVisible().catch(() => false)) { isDuplicate = true; break; }
        if (await okBtn.isVisible().catch(() => false)) { isOk = true; break; }
        const routeId = extractProfileId(page.url());
        if (routeId && routeId !== "0") { savedRouteId = routeId; break; }
        await sleep(500);
      }
    }

    let profileId: string | null = null;

    if (isDuplicate) {
      log.step("Duplicate employee found — selecting existing record...");
      await safeClick(profile.duplicateFirstRow(page), {
        timeout: 5_000,
        label: "i9 duplicate first row",
      });
      await safeClick(profile.viewEditSelectedButton(page), {
        timeout: 5_000,
        label: "i9 view edit selected button",
      });
      await page.waitForURL("**/employee/profile/*", { timeout: 10_000 });
      profileId = extractProfileId(page.url());
      if (!profileId) {
        return { success: false, profileId: null, error: "Could not extract profile ID after duplicate selection" };
      }
      await page.goto(`${I9_APP_URL}/employee/profile/${profileId}?saveAndContinue=true`, { timeout: 10_000 });
      await page.waitForTimeout(1_000);
      log.step(`Using existing profile: ${profileId}`);
    } else if (isOk) {
      await safeClick(okBtn, { timeout: 5_000, label: "i9 profile ok button" });
      await page.waitForURL("**/employee/profile/*", { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(1_000);
      profileId = extractProfileId(page.url());
      if (!profileId) {
        return { success: false, profileId: null, error: "Could not extract profile ID from URL" };
      }
      log.step(`Profile saved: ${profileId}`);
    } else if (savedRouteId) {
      log.warn(
        `I-9 profile route resolved (${page.url()}) without a confirmation dialog — treating the `
        + `saved route as the confirmation (profile ${savedRouteId}).`,
      );
      await sleep(1_000);
      profileId = savedRouteId;
      log.step(`Profile saved: ${profileId}`);
    } else {
      return {
        success: false,
        profileId: null,
        error:
          "No confirmation dialog, duplicate dialog, validation error, or saved-profile route appeared "
          + `within 15 s after Save & Continue (still at ${page.url()}). The save outcome is unknown — `
          + "a retry is safe because the next run searches by SSN/name before creating.",
      };
    }

    log.step("Selecting 'Remote - Section 1 Only'...");
    await safeClick(remoteI9.remoteSection1OnlyRadio(page), {
      timeout: 5_000,
      label: "i9 remote section 1 only radio",
    });

    log.step("Filling start date...");
    await safeFill(remoteI9.startDateInput(page), input.startDate, {
      timeout: 5_000,
      label: "i9 start date",
    });

    log.step("Clicking Create I-9...");
    await safeClick(remoteI9.createI9Button(page), {
      timeout: 10_000,
      label: "i9 create i9 button",
    });

    const createOutcome = await waitForI9CreateOutcome(page);
    if (createOutcome === "error") {
      const detail = (await remoteI9.createErrorMessage(page).innerText()).trim();
      return {
        success: false,
        profileId,
        error:
          `I-9 creation failed for profile ${profileId}: ` +
          (detail || "the remote-create error surface was visible but blank"),
      };
    }
    if (createOutcome === "timeout") {
      return {
        success: false,
        profileId,
        error:
          `I-9 creation outcome is unknown for profile ${profileId} — neither the exact success ` +
          `alert nor the remote-create error surface appeared. Refusing to retry or report success.`,
      };
    }

    await safeClick(remoteI9.createI9OkButton(page), {
      timeout: 10_000,
      label: "i9 remote create success ok button",
    });

    try {
      await page.waitForURL(
        (url) => isI9PostCreateRoute(url.href, profileId),
        { timeout: 15_000 },
      );
    } catch {
      return {
        success: false,
        profileId,
        error:
          `I-9 success alert appeared for profile ${profileId}, but the app did not return to ` +
          `that profile's post-create route. Outcome requires operator review; refusing to retry.`,
      };
    }

    log.success(`I-9 created for profile ${profileId}`);

    return { success: true, profileId };
  } catch (error) {
    const msg = errorMessage(error);
    log.error(`I-9 creation failed: ${msg}`);
    return { success: false, profileId: null, error: msg };
  }
}

async function fillEmployeeProfile(page: Page, input: I9EmployeeInput): Promise<void> {
  await safeFill(profile.firstName(page), input.firstName, {
    timeout: 5_000,
    label: "i9 first name",
  });
  log.step(`First Name: filled`);

  if (input.middleName) {
    await safeFill(profile.middleName(page), input.middleName, {
      timeout: 5_000,
      label: "i9 middle name",
    });
    log.step(`Middle Name: filled`);
  }

  await safeFill(profile.lastName(page), input.lastName, {
    timeout: 5_000,
    label: "i9 last name",
  });
  log.step(`Last Name: filled`);

  const ssnDigits = input.ssn ? input.ssn.replace(/-/g, "") : "";
  if (!ssnDigits) {
    log.step("SSN: none on file — leaving the I-9 SSN field blank");
  } else {
  await safeFill(profile.ssn(page), ssnDigits, {
    timeout: 5_000,
    label: "i9 ssn",
  });
  log.step(`SSN: filled`);
  }

  await safeFill(profile.dob(page), input.dob, {
    timeout: 5_000,
    label: "i9 dob",
  });
  log.step(`DOB: filled`);

  await page.evaluate(() => {
    const dp = document.getElementById("ui-datepicker-div");
    if (dp) dp.style.display = "none";
  });

  await safeFill(profile.email(page), input.email, {
    timeout: 5_000,
    label: "i9 email",
  });
  log.step(`Email: filled`);

  await selectWorksite(page, input.departmentNumber);
}

export async function selectWorksite(page: Page, departmentNumber: string): Promise<void> {
  if (!/^\d{6}$/.test(departmentNumber)) throw new Error(`Invalid I-9 department number: ${departmentNumber}`);
  const optionPattern = new RegExp(`^6-${departmentNumber}(?:\\s|$)`);

  const attempts = 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const worksiteDropdown = profile.worksiteListbox(page);
    await safeClick(worksiteDropdown, { timeout: 5_000, label: "i9 worksite dropdown" });

    const option = profile.worksiteOption(page, optionPattern);
    const target = option.first();
    try {
      await target.waitFor({ state: "visible", timeout: 5_000 });
      const count = await option.count();
      if (count !== 1) throw new Error(`Expected one worksite for department ${departmentNumber}, found ${count}`);
      await target.scrollIntoViewIfNeeded({ timeout: 3_000 });
      await target.click({ timeout: 8_000 });
      const selected = (await worksiteDropdown.innerText()).trim();
      if (!optionPattern.test(selected)) {
        throw new Error(`Worksite readback does not match department ${departmentNumber}`);
      }
      log.step(`Worksite selected and verified: dept ${departmentNumber}`);
      return;
    } catch (err) {
      if (attempt === attempts) {
        throw new Error(
          `Worksite option "6-${departmentNumber}" could not be uniquely selected and verified after `
          + `${attempts} attempts: ${errorMessage(err)}`,
          { cause: err },
        );
      }
      log.warn(
        `Worksite option click failed (attempt ${attempt}/${attempts}) — reopening the dropdown and retrying: `
        + errorMessage(err),
      );
      await page.keyboard.press("Escape").catch(() => {});
      await sleep(750);
    }
  }
}

function extractProfileId(url: string): string | null {
  const match = url.match(/\/employee\/profile\/(\d+)/);
  return match ? match[1] : null;
}
