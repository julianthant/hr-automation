import type { CDPSession, Page } from "playwright";
import { log } from "@hr-automation/tracker/log";

import {
  acquireDuoWebAuthnLock, duoWebAuthnCredentialPath, factorPatternForTransport, isDuoWebAuthnEnabled,
  loadDuoWebAuthnCredentials, numericEnv, persistSignCounts, reserveDuoWebAuthnSignCounts,
  type DuoWebAuthnCredential, type DuoWebAuthnLock, type DuoWebAuthnTransport,
} from "./duo-credentials.js";

export {
  DUO_WEBAUTHN_CREDENTIAL_PATH,
  DUO_WEBAUTHN_LOCK_DIR,
  DUO_WEBAUTHN_SIGNCOUNT_RESERVE,
  type DuoWebAuthnTransport,
  type DuoWebAuthnCredential,
  isDuoWebAuthnEnabled,
  parseDuoWebAuthnCredential,
  parseDuoWebAuthnCredentials,
  factorPatternForTransport,
  mergeDuoWebAuthnCredential,
  DUO_WEBAUTHN_SIGNCOUNT_JUMP_LIMIT,
  nextSignCount,
  type DuoWebAuthnLock,
  acquireDuoWebAuthnLock,
  reserveDuoWebAuthnSignCounts,
  DUO_WEBAUTHN_SIGNCOUNT_RESYNC,
  resyncDuoWebAuthnSignCounts,
  loadDuoWebAuthnCredential,
  loadDuoWebAuthnCredentials,
} from "./duo-credentials.js";

export function ctap2SupportShim(): void {
  try {
    const pkc = (globalThis as unknown as { PublicKeyCredential?: Record<string, unknown> }).PublicKeyCredential;
    if (pkc) {
      pkc.isExternalCTAP2SecurityKeySupported = () => Promise.resolve(true);
    }
  } catch { return }
}

export interface DuoWebAuthnHandle {
  factorLabel: string;
  finish(opts: { approved: boolean }): Promise<void>;
}

interface GetCredentialsResult {
  credentials: Array<{ credentialId: string; signCount: number }>;
}

async function addVirtualAuthenticator(cdp: CDPSession, transport: DuoWebAuthnTransport): Promise<string> {
  const res = (await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport,
      hasResidentKey: transport === "usb",
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  }));
  return res.authenticatorId;
}

const DUO_FACTOR_TIMEOUT_MS = numericEnv("HR_DUO_FACTOR_TIMEOUT_MS", 20_000);

const DUO_FACTOR_PROMPT_RENDER_GRACE_MS = numericEnv("HR_DUO_PROMPT_RENDER_GRACE_MS", 25_000);

export async function selectDuoFactor(
  page: Page,
  factorRes: RegExp[],
  timeoutMs: number,
  abortSignal?: AbortSignal,
  hasSigned?: () => Promise<boolean>,
  now: () => number = Date.now,
): Promise<string | undefined> {
  const deadline = now() + timeoutMs;
  const navigation = { revealedList: false, steppedBack: false, listFirstSeenAt: 0 };
  if (hasSigned && await waitForAutomaticFactor(page, deadline, now, hasSigned, abortSignal)) return "auto";

  const promptRenderCap = now() + Math.max(timeoutMs, 20_000) + DUO_FACTOR_PROMPT_RENDER_GRACE_MS;
  let factorDeadline = deadline;
  let extendedForRender = false;
  while (now() < promptRenderCap) {
    abortSignal?.throwIfAborted();
    try {
      const factor = await checkFactorList(page, factorRes, navigation, now, hasSigned);
      if (factor !== null) return factor;
    } catch { log.debug("Duo factor probe unavailable") }

    if (now() >= factorDeadline) {
      if (!(await duoPromptRendered(page, hasSigned)) && now() < promptRenderCap) {
        if (!extendedForRender) {
          log.step(
            "Duo: prompt not rendered within the factor window — waiting for the SSO→Duo transition (ISS-005 guard)",
          );
          extendedForRender = true;
        }
        factorDeadline = Math.min(promptRenderCap, now() + timeoutMs);
      } else {
        break;
      }
    }
    await page.waitForTimeout(600);
  }
  await snapshotDuoPromptState(
    page,
    extendedForRender
      ? "hard cap reached before a matching factor rendered (ISS-005 guard exhausted)"
      : "deadline elapsed before any factor matched (the ISS-005 first-attempt flake)",
  );
  return undefined;
}

async function checkFactorList(
  page: Page, factorRes: RegExp[], navigation: { revealedList: boolean; steppedBack: boolean; listFirstSeenAt: number },
  now: () => number, hasSigned?: () => Promise<boolean>,
): Promise<string | null | undefined> {
  if (hasSigned && !page.url().includes("duosecurity.com") && (await hasSigned())) {
    return "auto";
  }

  if ((await page.getByText(/yes, this is my device/i).count().catch(() => 0)) > 0) {
    return "auto";
  }

  const onMethodList =
    (await page.getByText(/other options to log in/i).count().catch(() => 0)) > 0 ||
    (await page
      .getByRole("link", { name: /duo push|duo mobile passcode|bypass code/i })
      .count()
      .catch(() => 0)) > 0;

  const preferred = await clickFactor(page, factorRes[0]);
  if (preferred) return preferred;

  if (onMethodList || navigation.revealedList) {
    for (const re of factorRes.slice(1)) {
      const clicked = await clickFactor(page, re);
      if (clicked) return clicked;
    }
    if (!navigation.listFirstSeenAt) navigation.listFirstSeenAt = now();
    else if (now() - navigation.listFirstSeenAt > 3_000) {
      await snapshotDuoPromptState(page, "method list open but none of our factors present");
      return undefined;
    }
  } else if (!navigation.revealedList) {
    await revealMethods(page, navigation);
  }
  return null;
}

async function waitForAutomaticFactor(
  page: Page, deadline: number, now: () => number, hasSigned: () => Promise<boolean>, abortSignal?: AbortSignal,
) {
  const graceDeadline = Math.min(deadline, now() + 12_000);
  while (now() < graceDeadline) {
    abortSignal?.throwIfAborted();
    try {
      if (await hasSigned()) return true;
      if ((await page.getByText(/yes, this is my device/i).count().catch(() => 0)) > 0) return true;
    } catch { log.debug("Duo automatic approval probe unavailable") }
    await page.waitForTimeout(400);
  }
  return false;
}

async function clickFactor(page: Page, re: RegExp): Promise<string | undefined> {
  const factor = page.getByRole("link", { name: re }).first();
  if ((await factor.count()) > 0) {
    const label = (await factor.innerText().catch(() => "")).split("\n")[0]?.trim() || "WebAuthn";
    await factor.click({ timeout: 5_000 });
    return label;
  }
  return undefined;
}

async function duoPromptRendered(page: Page, hasSigned?: () => Promise<boolean>) {
  if (hasSigned && (await hasSigned().catch(() => false))) return true;
  const counts = await Promise.all([
    page.getByText(/other options to log in|other options|other methods/i).count().catch(() => 0),
    page.getByText(/use touch id|verify your identity using this device/i).count().catch(() => 0),
    page.getByText(/insert your security key|use your security key/i).count().catch(() => 0),
    page.getByText(/yes, this is my device/i).count().catch(() => 0),
    page
      .getByRole("link", { name: /duo push|passcode|bypass code|touch id|security key/i })
      .count()
      .catch(() => 0),
  ]);
  return counts.some((c) => c > 0);
}

async function revealMethods(page: Page, navigation: { revealedList: boolean; steppedBack: boolean }) {
  const stuckOnSecurityKey =
    (await page.getByText(/insert your security key|use your security key/i).count().catch(() => 0)) > 0;
  if (stuckOnSecurityKey) {
    log.step("Duo: dismissing native security-key dialog before the click path");
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(500);
  }

  const other = page
    .getByRole("link", { name: /other options|other methods/i })
    .or(page.getByRole("button", { name: /other options|other methods/i }))
    .first();
  if ((await other.count()) > 0) {
    await other.click({ timeout: 3_000 }).catch(() => {});
    navigation.revealedList = true;
    await page.waitForTimeout(1_500);
  } else if (!navigation.steppedBack) {
    const back = page.getByRole("button", { name: /back/i }).first();
    if ((await back.count()) > 0) {
      await back.click({ timeout: 3_000 }).catch(() => {});
      navigation.steppedBack = true;
    }
  }
}

async function snapshotDuoPromptState(page: Page, reason: string): Promise<void> {
  try {
    const url = page.url();
    const seen = async (re: RegExp): Promise<boolean> =>
      (await page.getByText(re).count().catch(() => 0)) > 0;
    const [onMethodList, useTouchId, useSecurityKey, trustScreen, otherOptions] = await Promise.all([
      seen(/other options to log in/i),
      seen(/use touch id|verify your identity using this device/i),
      seen(/insert your security key|use your security key/i),
      seen(/yes, this is my device/i),
      seen(/other options|other methods/i),
    ]);
    let linkLabels: string[] = [];
    try {
      const links = await page.getByRole("link").all();
      const texts = await Promise.all(links.slice(0, 25).map((l) => l.innerText().catch(() => "")));
      linkLabels = texts.map((t) => t.split("\n")[0]?.trim() ?? "").filter(Boolean);
    } catch { log.debug("Duo link labels unavailable") }
    log.warn(
      `Duo WebAuthn factor-detection diagnostic — ${reason} | url=${url} ` +
        `onMethodList=${onMethodList} useTouchId=${useTouchId} useSecurityKey=${useSecurityKey} ` +
        `trustScreen=${trustScreen} otherOptions=${otherOptions} | links=[${linkLabels.join(" | ")}]`,
    );
  } catch (err) {
    log.warn(
      `Duo WebAuthn factor-detection diagnostic failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

interface ArmedDuoWebAuthn {
  cdp: CDPSession;
  authByTransport: Map<DuoWebAuthnTransport, string>;
  setups: Array<{ cred: DuoWebAuthnCredential; authenticatorId: string }>;
  lock: DuoWebAuthnLock;
}

const armedByPage = new WeakMap<Page, ArmedDuoWebAuthn>();

async function reuseAuthenticator(page: Page, existing: ArmedDuoWebAuthn) {
  try {
    await existing.cdp.send("WebAuthn.enable");
    return true;
  } catch {
    log.warn("Duo WebAuthn: cached CDP authenticator is stale (page likely reloaded) — re-arming fresh.");
    armedByPage.delete(page);
    try {
      await existing.cdp.detach().catch(() => {});
    } catch { log.debug("Stale authenticator detach failed") }
    existing.lock.release();
  }
  return false;
}

export async function armDuoWebAuthn(page: Page, opts: { abortSignal?: AbortSignal } = {}): Promise<boolean> {
  const existing = armedByPage.get(page);
  if (existing && await reuseAuthenticator(page, existing)) return true;
  let creds = loadDuoWebAuthnCredentials();
  if (creds.length === 0) return false;

  let cdp: CDPSession | undefined;
  let lock: DuoWebAuthnLock | undefined;
  const authByTransport = new Map<DuoWebAuthnTransport, string>();
  const setups: Array<{ cred: DuoWebAuthnCredential; authenticatorId: string }> = [];
  try {
    lock = await acquireDuoWebAuthnLock({ abortSignal: opts.abortSignal });

    creds = loadDuoWebAuthnCredentials();
    if (creds.length === 0) throw new Error("no Duo WebAuthn credentials available after lock acquisition");
    if (!reserveDuoWebAuthnSignCounts(creds)) {
      throw new Error("could not reserve Duo WebAuthn signCount before arming");
    }

    const transports = [...new Set(creds.map((c) => c.transport))].sort((a, b) =>
      a === "internal" ? -1 : b === "internal" ? 1 : 0,
    );

    cdp = await page.context().newCDPSession(page);

    await registerCredentials(page, cdp, creds, transports, authByTransport, setups);
  } catch (err) {
    for (const authenticatorId of authByTransport.values()) {
      await cdp?.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId }).catch(() => {});
    }
    await cdp?.send("WebAuthn.disable").catch(() => {});
    await cdp?.detach().catch(() => {});
    log.warn(
      `Duo WebAuthn virtual authenticator setup failed (${err instanceof Error ? err.message : String(err)}) — falling back to manual Duo.`,
    );
    lock?.release();
    if (opts.abortSignal?.aborted) throw err;
    return false;
  }

  if (!cdp || !lock) {
    lock?.release();
    return false;
  }

  armedByPage.set(page, { cdp, authByTransport, setups, lock });
  log.step(`Duo WebAuthn armed (${[...authByTransport.keys()].join(", ")}) — hands-off approval enabled`);
  return true;
}

async function registerCredentials(
  page: Page, cdp: CDPSession, creds: DuoWebAuthnCredential[], transports: DuoWebAuthnTransport[],
  authByTransport: ArmedDuoWebAuthn["authByTransport"], setups: ArmedDuoWebAuthn["setups"],
) {
  if (transports.includes("usb")) {
    await page.addInitScript(ctap2SupportShim).catch(() => {});
    await page.evaluate(ctap2SupportShim).catch(() => {});
  }

  await cdp.send("WebAuthn.enable").catch(() => {});
  await cdp.send("WebAuthn.disable").catch(() => {});
  await cdp.send("WebAuthn.enable");

  for (const transport of transports) {
    let authenticatorId: string;
    try {
      authenticatorId = await addVirtualAuthenticator(cdp, transport);
    } catch {
      if (transport !== "internal") throw new Error(`addVirtualAuthenticator(${transport}) failed`);
      await cdp.send("WebAuthn.disable").catch(() => {});
      await cdp.send("WebAuthn.enable");
      authenticatorId = await addVirtualAuthenticator(cdp, transport);
    }
    authByTransport.set(transport, authenticatorId);
  }

  for (const cred of creds) {
    const authenticatorId = authByTransport.get(cred.transport);
    if (!authenticatorId) continue;
    const discoverable = cred.transport === "usb" && Boolean(cred.userHandle);
    await cdp.send("WebAuthn.addCredential", {
      authenticatorId,
      credential: {
        credentialId: cred.credentialId,
        isResidentCredential: discoverable || cred.isResidentCredential,
        rpId: cred.rpId,
        privateKey: cred.privateKey,
        ...(cred.userHandle ? { userHandle: cred.userHandle } : {}),
        signCount: cred.signCount,
      },
    });
    setups.push({ cred, authenticatorId });
  }
  if (setups.length === 0) throw new Error("no credential could be registered to an authenticator");
}

export async function armDuoBeforeSsoNavigation(
  page: Page,
  opts: { label: string; abortSignal?: AbortSignal },
): Promise<void> {
  if (!isDuoWebAuthnEnabled()) return;
  try {
    const armed = await armDuoWebAuthn(page, { abortSignal: opts.abortSignal });
    if (!armed) {
      log.warn(
        `Duo WebAuthn arm returned false at ${opts.label} — falling back to manual Duo (check credential file / prior arm logs)`,
      );
    }
  } catch (err) {
    if (opts.abortSignal?.aborted) throw err;
    log.warn(
      `Duo WebAuthn arm threw at ${opts.label} (${err instanceof Error ? err.message : String(err)}) — falling back to manual Duo`,
    );
  }
}

export async function finishDuoWebAuthn(page: Page): Promise<void> {
  const armed = armedByPage.get(page);
  if (!armed) return;
  armedByPage.delete(page);
  const { cdp, authByTransport, setups, lock } = armed;

  lock.release();

  const observed = new Map<string, number>();
  for (const { cred, authenticatorId } of setups) {
    try {
      const got = (await cdp.send("WebAuthn.getCredentials", { authenticatorId })) as GetCredentialsResult;
      const sc = got.credentials.find((c) => c.credentialId === cred.credentialId)?.signCount;
      if (typeof sc === "number") observed.set(cred.credentialId, sc);
    } catch { continue }
  }
  persistSignCounts(observed, duoWebAuthnCredentialPath());

  try {
    for (const authenticatorId of authByTransport.values()) {
      await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId }).catch(() => {});
    }
    await cdp.send("WebAuthn.disable").catch(() => {});
    await cdp.detach().catch(() => {});
  } catch { return }
}

export async function beginDuoWebAuthn(
  page: Page,
  opts: { abortSignal?: AbortSignal; factorTimeoutMs?: number } = {},
): Promise<DuoWebAuthnHandle | undefined> {
  if (!(await armDuoWebAuthn(page, { abortSignal: opts.abortSignal }))) return undefined;
  const armed = armedByPage.get(page)!;

  const preferenceOrder = [...new Set(armed.setups.map((s) => s.cred.transport))].sort((a, b) =>
    a === "internal" ? -1 : b === "internal" ? 1 : 0,
  );

  const initialSignCount = new Map(armed.setups.map((s) => [s.cred.credentialId, s.cred.signCount]));
  const hasSigned = async (): Promise<boolean> => {
    for (const { cred, authenticatorId } of armed.setups) {
      try {
        const got = (await armed.cdp.send("WebAuthn.getCredentials", {
          authenticatorId,
        })) as GetCredentialsResult;
        const sc = got.credentials.find((c) => c.credentialId === cred.credentialId)?.signCount;
        if (typeof sc === "number" && sc > (initialSignCount.get(cred.credentialId) ?? 0)) {
          return true;
        }
      } catch { continue }
    }
    return false;
  };

  const factorLabel = await selectDuoFactor(
    page,
    preferenceOrder.map(factorPatternForTransport),
    opts.factorTimeoutMs ?? DUO_FACTOR_TIMEOUT_MS,
    opts.abortSignal,
    hasSigned,
  );
  if (!factorLabel) {
    log.warn("Duo WebAuthn factor not found at the prompt — falling back to manual Duo.");
    await finishDuoWebAuthn(page);
    return undefined;
  }

  return {
    factorLabel,
    finish: async (_opts) => {
      await finishDuoWebAuthn(page);
    },
  };
}
