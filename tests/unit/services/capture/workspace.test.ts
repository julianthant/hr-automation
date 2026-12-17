import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { createMobileHtmlReader } from "@hr-automation/services/capture/assets";
import { createSessionStore } from "@hr-automation/services/capture/sessions";

test("each Capture host loads its own mobile client on first use", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "capture-host-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "mobile.html");
  const first = createMobileHtmlReader(path);
  writeFileSync(path, "first client");
  assert.equal(first(), "first client");
  writeFileSync(path, "second client");
  assert.equal(createMobileHtmlReader(path)(), "second client");
  assert.equal(first(), "first client");
  assert.match(createMobileHtmlReader(join(dir, "missing.html"))(), /Capture client not found/);
});

test("Capture stores isolate phone tokens and expiration between hosts", () => {
  let now = 1;
  const first = createSessionStore({ now: () => now });
  const second = createSessionStore({ now: () => 1 });
  const input = { workflow: "fixture", onFinalize: async () => {} };
  const a = first.create(input);
  const b = second.create(input);
  assert.equal(second.getByToken(a.token), undefined);
  assert.equal(first.getByToken(b.token), undefined);
  now = a.expiresAt + 1;
  assert.equal(first.sweepExpired(), 1);
  assert.equal(first.getById(a.sessionId)?.state, "expired");
  assert.equal(second.getByToken(b.token)?.state, "open");
});
