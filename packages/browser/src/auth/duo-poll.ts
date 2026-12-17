import type { Page } from "playwright";
import { setTimeout as sleep } from "node:timers/promises";
import { log } from "@hr-automation/tracker/log";
import { cueDuo } from "./voice-cue.js";
import {
  beginDuoWebAuthn,
  finishDuoWebAuthn,
  isDuoWebAuthnEnabled,
  resyncDuoWebAuthnSignCounts,
} from "./duo-webauthn.js";

export function extractDuoVerificationCode(text: string): string | undefined {
  const normalized = text.replace(/\s+/g, " ").trim();
  const marker = normalized.search(/enter code in duo mobile/i);
  if (marker < 0) return undefined;
  return normalized.slice(marker).match(/\b(\d{4,8})\b/)?.[1];
}

export function buildDuoWaitingDetail(code: string | undefined): string {
  return code ? `Enter Duo code ${code} in Duo Mobile` : "Approve on your phone";
}

export function buildDuoResentDetail(
  currentCode: string | undefined,
  previousCode: string | undefined,
): string {
  const code = currentCode?.trim() || previousCode?.trim();
  return code ? buildDuoWaitingDetail(code) : "Push resent";
}

async function readDuoVerificationCode(page: Page): Promise<string | undefined> {
  const bodyText = await page.locator("body").innerText({ timeout: 1_000 }).catch(() => "");
  return extractDuoVerificationCode(bodyText);
}

export const DUO_INITIAL_CODE_WAIT_MS = 3_000;
export const DUO_CODE_WAIT_INTERVAL_MS = 250;

export async function readDuoVerificationCodeWhenVisible(
  page: Page,
  opts: {
    timeoutMs?: number;
    intervalMs?: number;
    previousCode?: string;
    abortSignal?: AbortSignal;
  } = {},
): Promise<string | undefined> {
  const timeoutMs = opts.timeoutMs ?? DUO_INITIAL_CODE_WAIT_MS;
  const intervalMs = opts.intervalMs ?? DUO_CODE_WAIT_INTERVAL_MS;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let lastVisibleCode: string | undefined;

  do {
    opts.abortSignal?.throwIfAborted();
    const code = await readDuoVerificationCode(page);
    if (code) {
      lastVisibleCode = code;
      if (!opts.previousCode || code !== opts.previousCode) return code;
    }
    if (Date.now() >= deadline) break;
    await waitForDuoPoll(intervalMs, opts.abortSignal);
  } while (Date.now() < deadline);

  return lastVisibleCode;
}

async function readDuoVerificationCodeAfterResend(
  page: Page,
  previousCode: string | undefined,
  abortSignal?: AbortSignal,
): Promise<string | undefined> {
  return readDuoVerificationCodeWhenVisible(page, {
    previousCode,
    timeoutMs: DUO_INITIAL_CODE_WAIT_MS,
    intervalMs: DUO_CODE_WAIT_INTERVAL_MS,
    abortSignal,
  });
}

async function waitForDuoPoll(ms: number, abortSignal?: AbortSignal): Promise<void> {
  await sleep(ms, undefined, { signal: abortSignal });
}

export const DUO_POLL_INTERVAL_MS = 5_000;

export const DUO_PRE_CHECK_MS = 2_000;
export const DUO_PRE_CHECK_INTERVAL_MS = 500;

export const DUO_WEBAUTHN_GRACE_MS = 25_000;

export const DUO_WEBAUTHN_FALLBACK_MANUAL_SECONDS = 30;

export async function continuePastTrainingReminder(page: Page): Promise<boolean> {
  if (!page.url().startsWith("https://a5.ucsd.edu/tritON/")) return false;
  const heading = page.getByRole("heading", { name: "Required Training Reminder", exact: true });
  if (await heading.count() !== 1) return false;
  await page.getByRole("button", { name: "Continue Log In", exact: true }).click({ timeout: 5_000 });
  log.step("SSO: continued past required training reminder");
  return true;
}

async function waitForApproval(
  page: Page,
  opts: {
    urlMatches: (url: string) => boolean;
    successCheck?: (page: Page) => Promise<boolean>;
    timeoutMs: number;
    intervalMs?: number;
    abortSignal?: AbortSignal;
  },
): Promise<boolean> {
  const interval = opts.intervalMs ?? 1_000;
  const deadline = Date.now() + opts.timeoutMs;
  while (Date.now() < deadline) {
    opts.abortSignal?.throwIfAborted();
    try {
      await continuePastTrainingReminder(page);
      const trust = page.getByText("Yes, this is my device");
      if ((await trust.count()) > 0) {
        await trust.click({ timeout: 5_000 }).catch(() => {});
      }
      if (opts.urlMatches(page.url())) {
        if (!opts.successCheck || (await opts.successCheck(page).catch(() => false))) {
          return true;
        }
      }
    } catch { log.debug("Duo approval probe unavailable") }
    await waitForDuoPoll(interval, opts.abortSignal);
  }
  return false;
}

export interface DuoPollOptions {
  timeoutSeconds?: number;

  pollIntervalMs?: number;

  preCheckMs?: number;

  preCheckIntervalMs?: number;

  initialCodeWaitMs?: number;

  initialCodeWaitIntervalMs?: number;

  abortSignal?: AbortSignal;

  webauthnGraceMs?: number;

  webauthnFallbackSeconds?: number;

  successUrlMatch: string | ((url: string) => boolean);

  successCheck?: (page: Page) => Promise<boolean>;

  postApproval?: (page: Page) => Promise<void>;

  recovery?: (page: Page) => Promise<void>;

  systemLabel?: string;

  instance?: string;
}

async function triggerDuoPushFromFactorScreen(page: Page, abortSignal?: AbortSignal): Promise<boolean> {
  try {
    abortSignal?.throwIfAborted();
    const pushPending =
      (await page
        .getByText(/pushed a (login )?request|check for a duo push|sent a request|enter code/i)
        .filter({ visible: true })
        .count()
        .catch(() => 0)) > 0;
    if (pushPending) return false;

    const pushLink = page
      .getByRole("link", { name: /duo push|send me a push/i })
      .or(page.getByRole("button", { name: /duo push|send me a push/i }))
      .filter({ visible: true }).first();
    if (await pushLink.isVisible()) {
      await pushLink.click({ timeout: 5_000 });
      return true;
    }

    const onFactorScreen =
      (await page
        .getByText(/use touch id|use your security key|verify your identity using this device/i)
        .count()
        .catch(() => 0)) > 0;
    if (!onFactorScreen) return false;

    const onSecurityKeyScreen =
      (await page
        .getByText(/insert your security key|use your security key/i)
        .count()
        .catch(() => 0)) > 0;
    if (onSecurityKeyScreen) {
      await page.keyboard.press("Escape").catch(() => {});
      await page.waitForTimeout(500);
    }

    if (await pushLink.isVisible()) {
      await pushLink.click({ timeout: 5_000 });
      return true;
    }

    const other = page
      .getByRole("link", { name: /other options|other methods/i })
      .or(page.getByRole("button", { name: /other options|other methods/i }))
      .first();
    if ((await other.count()) > 0) {
      await other.click({ timeout: 3_000 }).catch(() => {});
      await page.waitForTimeout(1_500);
      if (await pushLink.isVisible()) {
        await pushLink.click({ timeout: 5_000 });
        return true;
      }
    }
  } catch (err) {
    if (abortSignal?.aborted) throw err;
  }
  return false;
}

export async function pollDuoApproval(
  page: Page,
  options: DuoPollOptions,
): Promise<boolean> {
  const { successUrlMatch } = options;
  const preCheckMs = options.preCheckMs ?? DUO_PRE_CHECK_MS;
  const preCheckIntervalMs = options.preCheckIntervalMs ?? DUO_PRE_CHECK_INTERVAL_MS;

  const urlMatches = (url: string): boolean => {
    if (typeof successUrlMatch === "string") {
      return url.includes(successUrlMatch);
    }
    return successUrlMatch(url);
  };

  try {
    if (preCheckMs > 0 && await checkCachedTrust(page, options, urlMatches, preCheckMs, preCheckIntervalMs)) return true;
    const result = isDuoWebAuthnEnabled() ? await checkWebAuthn(page, options, urlMatches) : "manual";
    if (result === "approved") return true;
    return await manualApproval(page, options, urlMatches, result === "fallback");
  } catch (err) {
    await finishDuoWebAuthn(page);
    throw err;
  }
}

type UrlCheck = (url: string) => boolean;

async function checkCachedTrust(
  page: Page, options: DuoPollOptions, urlMatches: UrlCheck, preCheckMs: number, preCheckIntervalMs: number,
) {
  const { successCheck, postApproval } = options;
  const preCheckDeadline = Date.now() + preCheckMs;
  while (Date.now() < preCheckDeadline) {
    options.abortSignal?.throwIfAborted();
    try {
      if (urlMatches(page.url())) {
        const verified =
          !successCheck || (await successCheck(page).catch(() => false));
        if (verified) {
          log.step(`Duo skipped (cached trust) | URL: ${page.url()}`);
          await finishDuoWebAuthn(page);
          if (postApproval) await postApproval(page);
          return true;
        }
      }
    } catch { log.debug("Duo trust probe unavailable") }
    await waitForDuoPoll(preCheckIntervalMs, options.abortSignal);
  }
  return false;
}

async function checkWebAuthn(page: Page, options: DuoPollOptions, urlMatches: UrlCheck) {
  const { successCheck, postApproval } = options;
  const handle = await beginDuoWebAuthn(page, { abortSignal: options.abortSignal }).catch((err) => {
    if (options.abortSignal?.aborted) throw err;
    log.warn(
      `Duo WebAuthn unavailable (${err instanceof Error ? err.message : String(err)}) — falling back to manual approval`,
    );
    return undefined;
  });
  if (handle) {
    log.step(`Duo: asserting via WebAuthn (${handle.factorLabel}) — no phone push expected`);
    const approved = await waitForApproval(page, {
      urlMatches,
      ...(successCheck ? { successCheck } : {}),
      timeoutMs: options.webauthnGraceMs ?? DUO_WEBAUTHN_GRACE_MS,
      abortSignal: options.abortSignal,
    });
    if (approved) {
      await handle.finish({ approved: true });
      log.step(`Duo approved via WebAuthn (${handle.factorLabel}) | URL: ${page.url()}`);
      if (postApproval) await postApproval(page);
      return "approved";
    }
    await handle.finish({ approved: false });
    const resynced = resyncDuoWebAuthnSignCounts();
    log.warn(
      resynced
        ? "Duo WebAuthn signed but did not complete — bumped counter; sending a Duo Push for phone approval, else auto-retry"
        : "Duo WebAuthn did not complete within grace window — sending a Duo Push for phone approval, else auto-retry",
    );
    return "fallback";
  }
  return "manual";
}

async function manualApproval(page: Page, options: DuoPollOptions, urlMatches: UrlCheck, webauthnFellBack: boolean) {
  const { timeoutSeconds = 180, systemLabel } = options;
  const pollIntervalMs = options.pollIntervalMs ?? DUO_POLL_INTERVAL_MS;
  const pollIntervalSec = pollIntervalMs / 1000;
  const initialCodeWaitMs = options.initialCodeWaitMs ?? DUO_INITIAL_CODE_WAIT_MS;
  const initialCodeWaitIntervalMs = options.initialCodeWaitIntervalMs ?? DUO_CODE_WAIT_INTERVAL_MS;
  await cueDuo(systemLabel ?? "system").catch(() => {});

  const initialDuoCode = await readDuoVerificationCodeWhenVisible(page, {
    timeoutMs: initialCodeWaitMs,
    intervalMs: initialCodeWaitIntervalMs,
    abortSignal: options.abortSignal,
  });
  const state = { lastDuoCode: initialDuoCode, pushTriggered: false };

  log.waiting(
    initialDuoCode
      ? `Waiting for Duo approval (enter code ${initialDuoCode} in Duo Mobile)...`
      : "Waiting for Duo approval (approve on your phone)...",
  );

  let effectiveTimeoutSeconds = webauthnFellBack
    ? Math.min(timeoutSeconds, options.webauthnFallbackSeconds ?? DUO_WEBAUTHN_FALLBACK_MANUAL_SECONDS)
    : timeoutSeconds;

  for (let elapsed = 0; elapsed < effectiveTimeoutSeconds; elapsed += pollIntervalSec) {
    options.abortSignal?.throwIfAborted();
    try {
      const result = await checkPhonePrompt(page, options, state);
      if (result === "sent") effectiveTimeoutSeconds = timeoutSeconds;
      if (result !== "waiting") {
        await waitForDuoPoll(pollIntervalMs, options.abortSignal);
        continue;
      }
      const approved = await checkPhoneApproval(page, options, urlMatches);
      if (approved === "retry") {
        await waitForDuoPoll(pollIntervalMs, options.abortSignal);
        continue;
      }
      if (approved !== undefined) return approved;
    } catch { log.debug("Duo poll interrupted") }

    await waitForDuoPoll(pollIntervalMs, options.abortSignal);
  }

  log.error(
    webauthnFellBack
      ? "Duo WebAuthn fallback window elapsed without manual rescue — returning false so the kernel retries (re-arms from the resynced counter)"
      : "Duo approval timed out",
  );
  await finishDuoWebAuthn(page);
  return false;
}

async function checkPhonePrompt(
  page: Page, options: DuoPollOptions, state: { lastDuoCode: string | undefined; pushTriggered: boolean },
) {
  const { recovery } = options;
  await continuePastTrainingReminder(page);
  if (recovery) {
    log.step("Duo: running mid-auth recovery check...");
    await recovery(page).catch(() => {});
  }

  if (!state.pushTriggered && process.env.HR_AUTOMATION_DUO_EXTENSION !== "1") {
    const sent = await triggerDuoPushFromFactorScreen(page, options.abortSignal);
    if (sent) {
      state.pushTriggered = true;
      log.waiting("Duo defaulted to a device prompt — sent a Duo Push; approve on your phone...");
      return "sent";
    }
  }

  const tryAgainBtn = page.getByRole("button", { name: /try again/i })
    .or(page.locator('button:has-text("Try Again")'));
  if ((await tryAgainBtn.count()) > 0) {
    log.step("Duo push timed out — clicking Try Again...");
    await tryAgainBtn.first().click({ timeout: 5_000 });
    const resentDuoCode = await readDuoVerificationCodeAfterResend(
      page,
      state.lastDuoCode,
      options.abortSignal,
    );
    const codeForResend = resentDuoCode?.trim() || state.lastDuoCode;
    state.lastDuoCode = codeForResend;
    log.waiting(
      codeForResend
        ? `Duo prompt resent — enter code ${codeForResend} in Duo Mobile...`
        : "Duo push resent — approve on your phone...",
    );
    return "resent";
  }
  return "waiting";
}

async function checkPhoneApproval(page: Page, options: DuoPollOptions, urlMatches: UrlCheck) {
  const { successCheck, postApproval, systemLabel } = options;
  const trustButton = page.getByText("Yes, this is my device");
  if ((await trustButton.count()) > 0) {
    log.step('Clicking "Yes, this is my device"...');
    await trustButton.click({ timeout: 5_000 });
    log.step('Duo: clicked "Yes, this is my device" trust button');
  }

  const currentUrl = page.url();
  if (currentUrl.includes("a5.ucsd.edu")) {
    const staleCount = await page
      .getByText("Web Login Service - Stale Request")
      .count()
      .catch(() => 0);
    if (staleCount > 0) {
      log.error(
        `[Auth${systemLabel ? `: ${systemLabel}` : ""}] SSO Stale Request page detected at ${currentUrl} — SAML execution expired during Duo. Returning false so loginWithRetry can restart with a fresh navigation.`,
      );
      return false;
    }
  }

  if (urlMatches(page.url())) {
    if (successCheck) {
      const verified = await successCheck(page);
      if (!verified) {
        return "retry" as const;
      }
    }

    log.step(`Duo approved | URL: ${page.url()}`);
    await finishDuoWebAuthn(page);

    if (postApproval) {
      await postApproval(page);
    }

    return true;
  }
}
