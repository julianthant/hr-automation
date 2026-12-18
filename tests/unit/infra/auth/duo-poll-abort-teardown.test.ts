import { type MockInstance, describe, it, vi, beforeEach, afterEach, afterAll } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pollDuoApproval } from "@hr-automation/browser/auth/duo-poll";
import { armDuoWebAuthn, type DuoWebAuthnCredential } from "@hr-automation/browser/auth/duo-webauthn";
import { log } from "@hr-automation/tracker/log";

const CREDENTIAL: DuoWebAuthnCredential = {
  rpId: "duosecurity.com",
  credentialId: "test-credential-id-internal",
  privateKey: "test-fake-private-key-not-real",
  userHandle: "test-user-handle",
  signCount: 7,
  isResidentCredential: false,
  transport: "internal",
  enrolledAt: "2026-06-03",
};

const tmp = mkdtempSync(join(tmpdir(), "duo-poll-abort-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

interface CdpCall {
  method: string;
  params?: unknown;
}

function makeFakeCdp(): { calls: CdpCall[]; detached: boolean; cdp: import("playwright").CDPSession } {
  const calls: CdpCall[] = [];
  const state = { detached: false };
  const cdp = {
    send: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      if (method === "WebAuthn.addVirtualAuthenticator") {
        return { authenticatorId: "auth-1" };
      }
      if (method === "WebAuthn.getCredentials") {
        return { credentials: [{ credentialId: "test-credential-id-internal", signCount: 7 }] };
      }
      return {};
    },
    detach: async () => {
      state.detached = true;
    },
  } as unknown as import("playwright").CDPSession;
  return { calls, get detached() { return state.detached; }, cdp };
}

function makeFakePage(cdp: import("playwright").CDPSession): import("playwright").Page {
  const empty = {
    count: async () => 0,
    first() { return this; },
    or() { return this; },
    click: async () => {},
    innerText: async () => "UC San Diego\nEnter code in Duo Mobile",
  };
  return {
    url: () => "https://api-prod.duosecurity.com/frame/v4/prompt",
    context: () => ({ newCDPSession: async () => cdp }),
    addInitScript: async () => {},
    evaluate: async () => {},
    locator: () => empty,
    getByRole: () => empty,
    getByText: () => empty,
    waitForTimeout: (ms?: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms ?? 1, 1))),
  } as unknown as import("playwright").Page;
}

describe("pollDuoApproval — WebAuthn teardown on abort", () => {
  let prevFlag: string | undefined;
  let prevCredentialPath: string | undefined;
  let prevLockDir: string | undefined;
  let warnSpy: MockInstance<typeof log.step>;
  let stepSpy: MockInstance<typeof log.step>;

  beforeEach(() => {
    prevFlag = process.env.HR_AUTOMATION_DUO_WEBAUTHN;
    prevCredentialPath = process.env.HR_AUTOMATION_DUO_WEBAUTHN_CREDENTIAL_PATH;
    prevLockDir = process.env.HR_AUTOMATION_DUO_WEBAUTHN_LOCK_DIR;
    process.env.HR_AUTOMATION_DUO_WEBAUTHN = "1";
    process.env.HR_AUTOMATION_DUO_WEBAUTHN_CREDENTIAL_PATH = join(tmp, `credential-${Date.now()}.json`);
    process.env.HR_AUTOMATION_DUO_WEBAUTHN_LOCK_DIR = join(tmp, `lock-${Date.now()}`);
    writeFileSync(
      process.env.HR_AUTOMATION_DUO_WEBAUTHN_CREDENTIAL_PATH,
      JSON.stringify({ credentials: [CREDENTIAL] }),
    );
    warnSpy = vi.spyOn(log, "warn").mockImplementation(() => {});
    stepSpy = vi.spyOn(log, "step").mockImplementation(() => {});
  });

  afterEach(() => {
    if (prevFlag === undefined) delete process.env.HR_AUTOMATION_DUO_WEBAUTHN;
    else process.env.HR_AUTOMATION_DUO_WEBAUTHN = prevFlag;
    if (prevCredentialPath === undefined) delete process.env.HR_AUTOMATION_DUO_WEBAUTHN_CREDENTIAL_PATH;
    else process.env.HR_AUTOMATION_DUO_WEBAUTHN_CREDENTIAL_PATH = prevCredentialPath;
    if (prevLockDir === undefined) delete process.env.HR_AUTOMATION_DUO_WEBAUTHN_LOCK_DIR;
    else process.env.HR_AUTOMATION_DUO_WEBAUTHN_LOCK_DIR = prevLockDir;
    warnSpy.mockRestore();
    stepSpy.mockRestore();
  });

  it("tears down the armed virtual authenticator when the poll is aborted mid-ceremony", async () => {
    const fake = makeFakeCdp();
    const page = makeFakePage(fake.cdp);

    const armed = await armDuoWebAuthn(page);
    assert.equal(armed, true, "expected the fake-CDP page to arm successfully");
    assert.ok(
      fake.calls.some((c) => c.method === "WebAuthn.addVirtualAuthenticator"),
      "arming should have created a virtual authenticator",
    );

    const controller = new AbortController();
    setTimeout(() => controller.abort(new Error("stop requested during Duo")), 30);

    await assert.rejects(
      () =>
        Promise.race([
          pollDuoApproval(page, {
            successUrlMatch: "never-matches",
            timeoutSeconds: 60,
            preCheckMs: 0,
            initialCodeWaitMs: 0,
            pollIntervalMs: 5_000,
            webauthnGraceMs: 20,
            abortSignal: controller.signal,
          }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("poll did not abort")), 1_000),
          ),
        ]),
      /stop requested during Duo|aborted/i,
    );

    assert.ok(
      fake.calls.some((c) => c.method === "WebAuthn.removeVirtualAuthenticator"),
      "abort path must remove the virtual authenticator",
    );
    assert.ok(
      fake.calls.some((c) => c.method === "WebAuthn.getCredentials"),
      "abort path must read back the signCount before teardown",
    );
    assert.equal(fake.detached, true, "abort path must detach the CDP session");
  });
});
