import type { Locator, Page } from "playwright";
import { validateEnv } from "@hr-automation/platform/credentials";
import { log } from "@hr-automation/tracker/log";
import { armDuoBeforeSsoNavigation } from "./duo-webauthn.js";

async function firstPresent(candidates: Locator[], label: string): Promise<Locator> {
  const seen: string[] = [];
  for (const candidate of candidates) {
    const count = await candidate.count().catch(() => 0);
    seen.push(String(count));
    if (count === 1) return candidate;
    if (count > 1) return candidate.first();
  }
  throw new Error(
    `${label} field not found on the SSO form — none of the ${candidates.length} known anchors matched `
    + `(match counts: ${seen.join(", ")}). The login form markup has changed; re-map it before retrying.`,
  );
}

export async function fillSsoCredentials(page: Page, account = validateEnv()): Promise<void> {
  const { userId, password } = account;

  log.step("Entering credentials...");

  const usernameCandidates: Locator[] = [
    page.locator("#ssousername"),
    page.locator('input[name="urn:mace:ucsd.edu:sso:username"]'),
    page.getByLabel("Account ID or email address"),
    page.getByLabel("User name (or email address)"),
    page.getByLabel("Username"),
    page.locator('input[name="j_username"]'),
  ];
  const passwordCandidates: Locator[] = [
    page.locator("#ssopassword"),
    page.locator('input[name="urn:mace:ucsd.edu:sso:password"]'),
    page.locator('input[type="password"]'),
    page.getByLabel("Password:"),
    page.locator('input[name="j_password"]'),
  ];

  const usernameField = await firstPresent(usernameCandidates, "SSO username");
  const passwordField = await firstPresent(passwordCandidates, "SSO password");

  const passwordType = await passwordField.getAttribute("type").catch(() => null);
  if (passwordType !== "password") {
    throw new Error(
      `SSO password field resolved to an input of type '${passwordType ?? "unknown"}', not 'password' `
      + `— refusing to type the password into it.`,
    );
  }
  const [userId_, passId] = await Promise.all([
    usernameField.evaluate((el) => el.id || el.getAttribute("name") || "").catch(() => ""),
    passwordField.evaluate((el) => el.id || el.getAttribute("name") || "").catch(() => ""),
  ]);
  if (userId_ && passId && userId_ === passId) {
    throw new Error(
      `SSO username and password resolved to the SAME field ('${userId_}') — refusing to type both `
      + `into one box (this leaves the password empty and sends it as the username).`,
    );
  }

  await usernameField.fill(userId, { timeout: 5_000 });
  await passwordField.fill(password, { timeout: 5_000 });
  await page.waitForTimeout(500);

  const filledUser = await usernameField.inputValue().catch(() => "");
  const filledPassLen = (await passwordField.inputValue().catch(() => "")).length;
  if (filledUser !== userId || filledPassLen === 0) {
    throw new Error(
      `SSO credential fill did not take: username field reads '${filledUser}' (expected the configured `
      + `user id) and the password field holds ${filledPassLen} character(s).`,
    );
  }
  log.step(`SSO: credentials filled (username='${userId_ || "?"}', password='${passId || "?"}')`);
}

const SSO_SUBMIT_SELECTOR = 'button[name="_eventId_proceed"]';

export async function clickSsoSubmit(page: Page, opts: { abortSignal?: AbortSignal } = {}): Promise<void> {
  opts.abortSignal?.throwIfAborted();
  await armDuoBeforeSsoNavigation(page, {
    label: "SSO submit",
    ...(opts.abortSignal ? { abortSignal: opts.abortSignal } : {}),
  });
  opts.abortSignal?.throwIfAborted();
  await page.locator(SSO_SUBMIT_SELECTOR).click({ timeout: 5_000 });
  log.step("SSO submit clicked");
}

export async function isSsoFormReady(page: Page): Promise<boolean> {
  try {
    const count = await page.locator(SSO_SUBMIT_SELECTOR).count();
    return count > 0;
  } catch {
    return false;
  }
}

export async function waitForSsoForm(page: Page, timeoutMs = 15_000): Promise<boolean> {
  try {
    await page
      .locator(SSO_SUBMIT_SELECTOR)
      .first()
      .waitFor({ state: "visible", timeout: timeoutMs });
    return true;
  } catch {
    return false;
  }
}
