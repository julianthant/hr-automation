import type { Page } from "playwright";
import { errorMessage } from "@hr-automation/domain/errors";
import { log } from "@hr-automation/tracker/log";
import { continuePastTrainingReminder, pollDuoApproval } from "@hr-automation/browser/auth/duo-poll";
import { requestDuoApproval } from "@hr-automation/browser/auth/duo-queue";
import { currentAccount } from "@hr-automation/platform/account";
import { rememberDuoCheck } from "@hr-automation/tracker/duo-check";
import { PATHS as signInPaths } from "@hr-automation/services/config";
import { validateEnv } from "@hr-automation/platform/credentials";
import { UKG_URL, ONBASE_URL } from "@hr-automation/services/config";
import { fillSsoCredentials, clickSsoSubmit, isSsoFormReady, waitForSsoForm } from "@hr-automation/browser/auth/sso-fields";
import { gotoWithRetry } from "@hr-automation/browser/launch";
import { debugScreenshot } from "@hr-automation/browser/screenshot";
import { hrInquiry } from "../servicenow/selectors.js";
import { HR_INQUIRY_FORM_URL } from "../servicenow/navigate.js";
import { onbaseSelectors } from "../onbase/selectors.js";
import {
  isOnbaseForbidden,
  isOnbaseViewstateError,
  isOnbaseSessionClosed,
  isOnbaseSessionContention,
} from "../onbase/page-state.js";

type SsoPrepareResult = boolean | "already_logged_in";

type SsoLoginConfig<TArgs extends unknown[]> = {
  id: string;
  prepare?: (page: Page, ...args: TArgs) => Promise<SsoPrepareResult>;
  submit: (page: Page, ...args: TArgs) => Promise<boolean>;
};

export function defineSsoLogin<TArgs extends unknown[]>(
  cfg: SsoLoginConfig<TArgs>,
): (page: Page, ...args: TArgs) => Promise<boolean> {
  return async (page, ...args) => {
    const prep = cfg.prepare ? await cfg.prepare(page, ...args) : true;
    if (prep === "already_logged_in") return true;
    if (!prep) return false;
    return await cfg.submit(page, ...args);
  };
}

async function selectUcSanDiegoCampus(page: Page, label: string): Promise<void> {
  log.step(`${label}: selecting UC San Diego...`);
  await page.getByRole("link", { name: "University of California, San Diego" }).click({ timeout: 10_000 });
  log.step(`${label}: after campus select | URL: ${page.url()}`);
}

async function retrySelectCampus(
  page: Page,
  label: string,
  onChromeErrorRetry: () => Promise<void>,
  attempts = 3,
): Promise<boolean> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    await selectUcSanDiegoCampus(page, `${label} (attempt ${attempt})`);
    try {
      await page.waitForURL((url) => url.hostname.includes("a5.ucsd.edu"), { timeout: 15_000 });
      return true;
    } catch {
      if (page.url().includes("chrome-error") && attempt < attempts) {
        log.step("SSO redirect failed (chrome-error) — retrying navigation...");
        await onChromeErrorRetry();
        continue;
      }
      return false;
    }
  }
  return false;
}

export function isAuthenticatedUcpathAppUrl(rawUrl: string): boolean {
  const url = rawUrl.toLowerCase();
  return (
    url.includes("universityofcalifornia.edu") &&
    !url.includes("ucpathdiscovery/disco") &&
    !url.includes("duosecurity.com") &&
    !url.includes("a5.ucsd.edu") &&
    !url.includes("/login") &&
    !url.includes("cmd=login") &&
    !url.includes("cmd=expire") &&
    !url.includes("shibboleth") &&
    !url.startsWith("chrome-error")
  );
}

export async function ucpathNavigateAndFill(page: Page): Promise<SsoPrepareResult> {
  if (isAuthenticatedUcpathAppUrl(page.url())) {
    log.success("UCPath already authenticated — reusing existing session");
    return "already_logged_in";
  }

  log.step("Navigating to UCPath...");
  await page.goto("https://ucpath.ucsd.edu", {
    waitUntil: "domcontentloaded",
    timeout: 15_000,
  });
  log.step(`Login page loaded | URL: ${page.url()}`);

  const loginButton =
    page.getByRole("button", { name: /log in to ucpath/i }).or(
      page.getByRole("link", { name: /log in to ucpath/i }),
    );
  await loginButton.first().click({ timeout: 10_000 });
  log.step(`After "Log in" click | URL: ${page.url()}`);

  const selected = await retrySelectCampus(page, "UCPath", async () => {
    await page.goto("https://ucpath.ucsd.edu", { waitUntil: "domcontentloaded", timeout: 15_000 });
    await loginButton.first().click({ timeout: 10_000 });
  });
  if (!selected) return false;
  log.step(`SSO login page loaded | URL: ${page.url()}`);

  const account = currentAccount();
  if (account && !account.autofill) {
    log.step("UCPath autofill is off. Complete sign-in in the browser.");
    await page.waitForURL(url => isAuthenticatedUcpathAppUrl(url.href), { timeout: 300_000 });
    return "already_logged_in";
  }
  try {
    if (account?.password) {
      const destination = new URL(page.url());
      if (destination.protocol !== "https:" || !destination.hostname.endsWith(".ucsd.edu")) {
        throw new Error("Unexpected UCPath sign-in host");
      }
      await fillSsoCredentials(page, { userId: account.username, password: account.password });
    } else {
      await fillSsoCredentials(page);
    }
  } catch {
    log.error("Could not find UCPath SSO login fields after navigation");
    return false;
  }
  log.step("UCPath: credentials filled (not submitted yet)");
  return true;
}

export async function ucpathSubmitAndWaitForDuo(
  page: Page,
  instance?: string,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  if (!(await isSsoFormReady(page))) {
    log.warn("UCPath SSO form gone stale — re-preparing before submit");
    const ok = await ucpathNavigateAndFill(page);
    if (ok === "already_logged_in") return true;
    if (!ok) return false;
  }

  const navListener = (frame: import("playwright").Frame) => {
    if (frame === page.mainFrame()) log.step(`[NAV] ${frame.url()}`);
  };
  page.on("framenavigated", navListener);

  await clickSsoSubmit(page, { abortSignal });
  log.step(`After login click | URL: ${page.url()}`);

  const duoOptions = {
    successUrlMatch: (url: string) =>
      url.includes("universityofcalifornia.edu") && !url.includes("duosecurity"),
    systemLabel: "UCPath",
    abortSignal,
  };
  const approved = instance
    ? await requestDuoApproval(page, { ...duoOptions, system: "UCPath", instance })
    : await pollDuoApproval(page, duoOptions);

  page.off("framenavigated", navListener);

  if (!approved) {
    return false;
  }

  rememberDuoCheck(signInPaths.trackerDir);
  log.step("Waiting for post-Duo redirects to settle...");
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  log.step(`Post-Duo URL: ${page.url()}`);

  for (let attempt = 0; attempt < 3; attempt++) {
    if (page.url().includes("ucpathdiscovery/disco")) {
      log.step(`Campus discovery page detected (attempt ${attempt + 1}) -- re-selecting UC San Diego...`);
      await selectUcSanDiegoCampus(page, "UCPath rediscovery");
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      log.step(`After re-selection settle | URL: ${page.url()}`);
    } else {
      break;
    }
  }

  log.step(`Final auth URL: ${page.url()}`);
  log.success("UCPath authenticated");
  return true;
}

export const loginToUCPath = defineSsoLogin<[instance?: string, abortSignal?: AbortSignal]>({
  id: "UCPath",
  prepare: (page) => ucpathNavigateAndFill(page),
  submit: ucpathSubmitAndWaitForDuo,
});

async function loginToACTCrmFlow(
  page: Page,
  instance?: string,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  log.step("Navigating to ACT CRM onboarding portal...");
  await page.goto("https://crm.ucsd.edu/hr", {
    waitUntil: "domcontentloaded",
    timeout: 15_000,
  });
  await page.waitForLoadState("networkidle", { timeout: 15_000 });
  await debugScreenshot(page, "debug-01-after-navigate", { fullPage: true });

  const currentUrl = page.url();
  if (currentUrl.includes("act-crm.my.site.com") && !currentUrl.includes("login")) {
    log.success("ACT CRM already authenticated");
    return true;
  }

  log.step("Checking Active Directory selection...");
  try {
    const adDropdown = page.locator("select");
    const dropdownCount = await adDropdown.count();
    if (dropdownCount > 0) {
      const currentValue = await adDropdown.first().inputValue();
      if (!currentValue.includes("Active Directory")) {
        await adDropdown.first().selectOption({ label: "Active Directory" });
        log.step("Selected Active Directory from dropdown");
      } else {
        log.step("Active Directory already selected");
      }
    }
  } catch {
    log.step("No login type dropdown found -- proceeding");
  }

  const onSsoPage = page.url().includes("a5.ucsd.edu");
  if (!onSsoPage) {
    try {
      await page.waitForURL(
        (url) => url.hostname.includes("a5.ucsd.edu"),
        { timeout: 10_000 },
      );
    } catch {
      log.step(`Current page: ${page.url()} -- attempting login`);
    }
  }
  await debugScreenshot(page, "debug-02-sso-page", { fullPage: true });

  await fillSsoCredentials(page);
  await debugScreenshot(page, "debug-03-credentials-filled", { fullPage: true });
  await clickSsoSubmit(page, { abortSignal });

  await debugScreenshot(page, "debug-04-after-login-click", { fullPage: true });

  const duoOptions = {
    timeoutSeconds: 60,
    successUrlMatch: (url: string) =>
      (url.includes("act-crm.my.site.com") || url.includes("crm.ucsd.edu")) &&
      !url.includes("login"),
    systemLabel: "CRM",
    abortSignal,
  };
  const approved = instance
    ? await requestDuoApproval(page, { ...duoOptions, system: "CRM", instance })
    : await pollDuoApproval(page, duoOptions);

  if (!approved) {
    await debugScreenshot(page, "debug-06-duo-timeout", { fullPage: true });
    log.error("ACT CRM Duo approval timed out");
    return false;
  }

  await debugScreenshot(page, "debug-07-authenticated", { fullPage: true });
  log.success("ACT CRM authenticated");
  return true;
}

export const loginToACTCrm = defineSsoLogin<[instance?: string, abortSignal?: AbortSignal]>({
  id: "CRM",
  submit: loginToACTCrmFlow,
});

async function isOnbaseAuthenticated(page: Page): Promise<boolean> {
  if (page.url().includes("Login.aspx")) return false;
  return onbaseSelectors.nav
    .mainMenuButton(page)
    .isVisible({ timeout: 5_000 })
    .catch(() => false);
}

async function waitForOnbaseAuthLanding(page: Page, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const url = page.url();
    if (new URL(url).hostname === "a5.ucsd.edu") {
      if (!(await continuePastTrainingReminder(page))) return;
      await page.waitForURL((next) => next.hostname !== "a5.ucsd.edu", { timeout: 15_000 });
      continue;
    }
    if (url.includes("duosecurity.com")) return;
    if (await isOnbaseForbidden(page)) return;
    if (await isOnbaseAuthenticated(page)) return;
    if (await isSsoFormReady(page)) return;
    if (await isOnbaseViewstateError(page)) return;
    if (await isOnbaseSessionClosed(page)) return;
    if (await isOnbaseSessionContention(page)) return;
    await page.waitForTimeout(400);
  }
}

async function clearOnbaseActiveSession(page: Page, reason: string): Promise<void> {
  log.step(`OnBase: ${reason} — clearing the stale app session via Logout.aspx`);
  await page
    .goto(ONBASE_URL.replace(/NavPanel\.aspx$/i, "Logout.aspx"), {
      waitUntil: "domcontentloaded",
      timeout: 15_000,
    })
    .catch(() => undefined);
  await page.waitForTimeout(1_000);
  await page
    .goto(ONBASE_URL.replace(/NavPanel\.aspx$/i, "Login.aspx"), {
      waitUntil: "domcontentloaded",
      timeout: 15_000,
    })
    .catch(() => undefined);
  await waitForOnbaseAuthLanding(page);
}

async function reloadOnbaseNavPanelAfterError(
  page: Page,
  reason: string,
  attempt: number,
): Promise<void> {
  log.step(
    `OnBase NavPanel returned ${reason} after SSO — reloading NavPanel.aspx (${attempt}/2)`,
  );
  await page.reload({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(async () => {
    await page.goto(ONBASE_URL, { waitUntil: "domcontentloaded", timeout: 15_000 });
  });
  await waitForOnbaseAuthLanding(page, 5_000);
}

function buildOnbaseSuccessCheck(): (page: Page) => Promise<boolean> {
  let recoveryReloads = 0;
  let logoutHops = 0;
  return async (page: Page): Promise<boolean> => {
    if (await isOnbaseAuthenticated(page)) return true;

    const contention = await isOnbaseSessionContention(page);
    if (logoutHops < 1 && (contention || recoveryReloads >= 2)) {
      const forbidden = contention ? false : await isOnbaseForbidden(page);
      if (contention || forbidden) {
        logoutHops += 1;
        await clearOnbaseActiveSession(
          page,
          contention ? "another session is active post-Duo" : "NavPanel 403 persists post-Duo",
        );
        return await isOnbaseAuthenticated(page);
      }
    }

    if (recoveryReloads < 2) {
      const forbidden = await isOnbaseForbidden(page);
      const viewstate = forbidden ? false : await isOnbaseViewstateError(page);
      if (forbidden || viewstate) {
        recoveryReloads += 1;
        await reloadOnbaseNavPanelAfterError(
          page,
          forbidden ? "403" : "a ViewState MAC error",
          recoveryReloads,
        );
        return await isOnbaseAuthenticated(page);
      }
    }
    return false;
  };
}

async function loginToOnBaseFlow(
  page: Page,
  instance?: string,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  log.step("Navigating to OnBase...");
  const navResponse = await page.goto(ONBASE_URL, {
    waitUntil: "domcontentloaded",
    timeout: 15_000,
  });
  await waitForOnbaseAuthLanding(page);

  if (await isOnbaseForbidden(page, navResponse?.status())) {
    log.step("OnBase NavPanel returned 403 — retrying via Login.aspx");
    await page.goto(ONBASE_URL.replace(/NavPanel\.aspx$/i, "Login.aspx"), {
      waitUntil: "domcontentloaded",
      timeout: 15_000,
    });
    await waitForOnbaseAuthLanding(page);
  } else if (await isOnbaseViewstateError(page)) {
    log.step("OnBase NavPanel returned a ViewState MAC error — re-navigating NavPanel.aspx");
    await page.goto(ONBASE_URL, { waitUntil: "domcontentloaded", timeout: 15_000 });
    await waitForOnbaseAuthLanding(page);
  }

  if (await isOnbaseSessionContention(page)) {
    await clearOnbaseActiveSession(page, "another session is currently active");
  }

  if (await isOnbaseAuthenticated(page)) {
    log.success("OnBase already authenticated");
    return true;
  }

  if (!(await waitForSsoForm(page, 15_000)) || !(await isSsoFormReady(page))) {
    log.error(`OnBase SSO form did not render (URL: ${page.url()})`);
    return false;
  }
  await fillSsoCredentials(page);
  await clickSsoSubmit(page, { abortSignal });

  const duoOptions = {
    timeoutSeconds: 180,
    successUrlMatch: (url: string) =>
      url.includes("hylandcloud.com") &&
      !url.includes("Login.aspx") &&
      !url.includes("duosecurity"),
    successCheck: buildOnbaseSuccessCheck(),
    systemLabel: "OnBase",
    abortSignal,
  };
  const approved = instance
    ? await requestDuoApproval(page, { ...duoOptions, system: "OnBase", instance })
    : await pollDuoApproval(page, duoOptions);

  if (!approved) {
    log.error("OnBase Duo approval timed out");
    return false;
  }

  if (!(await isOnbaseAuthenticated(page))) {
    log.warn(`OnBase post-Duo landing verification failed; URL=${page.url()}`);
    return false;
  }

  log.success("OnBase authenticated");
  return true;
}

export const loginToOnBase = defineSsoLogin<[instance?: string, abortSignal?: AbortSignal]>({
  id: "OnBase",
  submit: loginToOnBaseFlow,
});

export const loginToUKG = defineSsoLogin<[instance?: string, abortSignal?: AbortSignal]>({
  id: "OldKronos",
  prepare: (page) => ukgNavigateAndFill(page),
  submit: ukgSubmitAndWaitForDuo,
});

export async function ukgNavigateAndFill(page: Page): Promise<boolean | "already_logged_in"> {
  log.step("Navigating to UKG...");

  await gotoWithRetry(page, UKG_URL, undefined, 3, 60_000);
  await page.waitForTimeout(2_000);

  if (await page.locator("text=Manage My Department").count() > 0) {
    log.success("UKG already authenticated (persistent session)");
    return "already_logged_in";
  }

  log.step("Filling SSO credentials...");
  const { userId, password } = validateEnv();

  try {
    await page.locator("#ssousername").fill(userId, { timeout: 10_000 });
    await page.locator("#ssopassword").fill(password, { timeout: 5_000 });
  } catch {
    log.error("Could not find UKG SSO login fields");
    return false;
  }

  log.step("Credentials filled (not submitted yet)");
  return true;
}

export async function ukgSubmitAndWaitForDuo(
  page: Page,
  instance?: string,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  await clickSsoSubmit(page, { abortSignal });
  log.step("Credentials submitted — waiting for Duo MFA...");

  const duoOptions = {
    successUrlMatch: () => true,
    successCheck: async (p: Page) =>
      (await p.locator("text=Manage My Department").count()) > 0,
    systemLabel: "OldKronos",
    abortSignal,
  };
  const approved = instance
    ? await requestDuoApproval(page, { ...duoOptions, system: "OldKronos", instance })
    : await pollDuoApproval(page, duoOptions);

  if (!approved) {
    log.error("UKG authentication timed out waiting for dashboard");
    return false;
  }

  log.success("UKG authenticated — dashboard loaded");
  return true;
}

export async function kualiNavigateAndFill(
  page: Page,
  url: string,
): Promise<boolean | "already_logged_in"> {
  log.step("Navigating to Kuali Build...");
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});

  if (page.url().includes("kualibuild")) {
    log.success("Kuali Build already authenticated");
    return "already_logged_in";
  }

  log.step("Kuali: filling SSO credentials...");
  try {
    await fillSsoCredentials(page);
  } catch {
    if (page.url().includes("duosecurity.com")) {
      log.step("Kuali SSO auto-forwarded to Duo during prepare — treat as ready");
      return true;
    }
    log.error(`Kuali: could not find SSO login fields (URL: ${page.url()})`);
    return false;
  }
  log.step("Kuali: credentials filled (not submitted yet)");
  return true;
}

export async function kualiSubmitAndWaitForDuo(
  page: Page,
  url: string,
  instance?: string,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  if (page.url().includes("kualibuild")) {
    log.success("Kuali Build authenticated (auto-login detected before submit)");
    return true;
  }
  if (!(await isSsoFormReady(page))) {
    log.warn("Kuali SSO form gone stale — re-preparing before submit");
    const prep = await kualiNavigateAndFill(page, url);
    if (prep === "already_logged_in") return true;
    if (!prep) return false;
  }

  try {
    await clickSsoSubmit(page, { abortSignal });
    log.step("Kuali: credentials submitted — waiting for Duo MFA...");
  } catch (err) {
    if (abortSignal?.aborted) throw err;
    if (page.url().includes("duosecurity.com")) {
      log.step("Kuali SSO auto-forwarded to Duo — waiting for approval...");
    } else if (page.url().includes("kualibuild")) {
      log.success("Kuali Build authenticated (SSO auto-login)");
      return true;
    } else {
      log.error(`Kuali: submit click failed (URL: ${page.url()})`);
      return false;
    }
  }

  const duoOptions = {
    successUrlMatch: "kualibuild" as const,
    recovery: async (p: Page) => {
      const currentUrl = p.url();
      if (currentUrl.includes("SAML") || currentUrl.includes("saml")) {
        log.step("SAML error detected — re-navigating to Kuali...");
        await p.goto(url, { waitUntil: "domcontentloaded", timeout: 10_000 }).catch(() => {});
        await p.waitForTimeout(1_500);
      }
    },
    systemLabel: "Kuali",
    abortSignal,
  };
  const approved = instance
    ? await requestDuoApproval(page, { ...duoOptions, system: "Kuali", instance })
    : await pollDuoApproval(page, duoOptions);

  if (!approved) {
    log.error("Kuali Build authentication timed out");
    return false;
  }
  log.success("Kuali Build authenticated");
  return true;
}

export const loginToKuali = defineSsoLogin<[
  url: string,
  instance?: string,
  abortSignal?: AbortSignal,
]>({
  id: "Kuali",
  prepare: kualiNavigateAndFill,
  submit: kualiSubmitAndWaitForDuo,
});

const NEW_KRONOS_WFD_URL = "https://ucsd-sso.prd.mykronos.com/wfd/home";

export async function newKronosNavigateAndFill(
  page: Page,
): Promise<boolean | "already_logged_in"> {
  log.step("Navigating to new Kronos (WFD)...");
  await page.goto(NEW_KRONOS_WFD_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(2_000);

  if (page.url().includes("mykronos.com/wfd")) {
    log.success("New Kronos (WFD) already authenticated");
    return "already_logged_in";
  }

  log.step("New Kronos: filling SSO credentials...");
  try {
    await fillSsoCredentials(page);
  } catch {
    log.error("Could not find new Kronos SSO login fields");
    return false;
  }
  log.step("New Kronos: credentials filled (not submitted yet)");
  return true;
}

export async function newKronosSubmitAndWaitForDuo(
  page: Page,
  instance?: string,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  if (page.url().includes("mykronos.com/wfd")) {
    log.success("New Kronos (WFD) authenticated (auto-login detected before submit)");
    return true;
  }
  if (!(await isSsoFormReady(page))) {
    log.warn("New Kronos SSO form gone stale — re-preparing before submit");
    const prep = await newKronosNavigateAndFill(page);
    if (prep === "already_logged_in") return true;
    if (!prep) return false;
  }

  await clickSsoSubmit(page, { abortSignal });
  log.step("New Kronos: credentials submitted — waiting for Duo MFA...");

  const duoOptions = {
    successUrlMatch: "mykronos.com/wfd" as const,
    recovery: async (p: Page) => {
      if (p.url().includes("#failedLogin")) {
        log.step("Session timeout detected — re-navigating...");
        await p.goto(NEW_KRONOS_WFD_URL, { waitUntil: "domcontentloaded", timeout: 10_000 }).catch(() => {});
        await p.waitForTimeout(1_500);
      }
    },
    systemLabel: "NewKronos",
    abortSignal,
  };
  const approved = instance
    ? await requestDuoApproval(page, { ...duoOptions, system: "NewKronos", instance })
    : await pollDuoApproval(page, duoOptions);

  if (!approved) {
    log.error("New Kronos (WFD) authentication timed out");
    return false;
  }
  log.success("New Kronos (WFD) authenticated");
  return true;
}

export const loginToNewKronos = defineSsoLogin<[instance?: string, abortSignal?: AbortSignal]>({
  id: "NewKronos",
  prepare: (page) => newKronosNavigateAndFill(page),
  submit: newKronosSubmitAndWaitForDuo,
});

async function loginToServiceNowFlow(
  page: Page,
  instance?: string,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  log.step("Navigating to support.ucsd.edu HR Inquiry form...");
  await page.goto(HR_INQUIRY_FORM_URL, { waitUntil: "domcontentloaded", timeout: 15_000 });

  if (
    await hrInquiry
      .subjectInput(page)
      .isVisible({ timeout: 2_000 })
      .catch(() => false)
  ) {
    log.success("ServiceNow already authenticated");
    return true;
  }

  if (!(await isSsoFormReady(page))) {
    if (!(await waitForSsoForm(page, 15_000))) {
      log.warn(`[Auth: servicenow] SSO form not ready; URL=${page.url()}`);
      return false;
    }
  }

  try {
    await fillSsoCredentials(page);
    await clickSsoSubmit(page, { abortSignal });
  } catch (err) {
    if (abortSignal?.aborted) throw err;
    log.warn(
      `[Auth: servicenow] SSO field fill failed: ${errorMessage(err)}`,
    );
    return false;
  }
  log.step(`After ServiceNow SSO submit | URL: ${page.url()}`);

  const duoOptions = {
    timeoutSeconds: 300,
    successUrlMatch: (url: string) =>
      url.includes("support.ucsd.edu") && !url.includes("duosecurity"),
    successCheck: async (p: Page) =>
      hrInquiry.subjectInput(p).isVisible({ timeout: 5_000 }).catch(() => false),
    systemLabel: "ServiceNow",
    abortSignal,
  };

  const approved = instance
    ? await requestDuoApproval(page, { ...duoOptions, system: "ServiceNow", instance })
    : await pollDuoApproval(page, duoOptions);

  if (!approved) {
    log.warn("[Auth: servicenow] Duo approval failed/timed out");
    return false;
  }

  if (
    !(await hrInquiry
      .subjectInput(page)
      .isVisible({ timeout: 5_000 })
      .catch(() => false))
  ) {
    log.warn(
      `[Auth: servicenow] post-Duo landing verification failed; URL=${page.url()}`,
    );
    return false;
  }

  log.success("ServiceNow authenticated");
  return true;
}

export const loginToServiceNow = defineSsoLogin<[instance?: string, abortSignal?: AbortSignal]>({
  id: "ServiceNow",
  submit: loginToServiceNowFlow,
});
