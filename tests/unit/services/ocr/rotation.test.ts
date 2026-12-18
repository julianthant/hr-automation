import { z } from "zod";
import { describe, it, beforeEach, afterEach } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  KeyRotation,
  __resetKeyRotationCacheForTests,
  getOrCreateKeyRotation,
} from "@hr-automation/services/ocr/rotation";

describe("KeyRotation", () => {
  let tmp: string;
  beforeEach(() => {
    __resetKeyRotationCacheForTests();
    tmp = mkdtempSync(join(tmpdir(), "ocr-rot-"));
  });
  afterEach(() => {
    __resetKeyRotationCacheForTests();
    rmSync(tmp, { recursive: true, force: true });
  });

  it("returns the first key when none have been used", () => {
    const r = new KeyRotation("gemini", ["k1", "k2", "k3"], tmp);
    const k = r.pickNext();
    assert.equal(k.value, "k1");
  });

  it("rotates past a 429-throttled key", () => {
    const r = new KeyRotation("gemini", ["k1", "k2"], tmp);
    const k1 = r.pickNext();
    r.markRateLimited(k1, Date.now() + 60_000);
    const k = r.pickNext();
    assert.equal(k.value, "k2");
  });

  it("rotates past a quota-exhausted key", () => {
    const r = new KeyRotation("gemini", ["k1", "k2"], tmp);
    const k1 = r.pickNext();
    r.markQuotaExhausted(k1, Date.now() + 24 * 3600_000);
    const k = r.pickNext();
    assert.equal(k.value, "k2");
  });

  it("rotates past a dead key", () => {
    const r = new KeyRotation("gemini", ["k1", "k2"], tmp);
    const k1 = r.pickNext();
    r.markDead(k1);
    const k = r.pickNext();
    assert.equal(k.value, "k2");
  });

  it("throws when all keys are exhausted", () => {
    const r = new KeyRotation("gemini", ["k1"], tmp);
    const k1 = r.pickNext();
    r.markDead(k1);
    assert.throws(() => r.pickNext(), /exhausted/i);
  });

  it("re-enables a throttled key after its until time passes", () => {
    const r = new KeyRotation("gemini", ["k1"], tmp);
    const k1 = r.pickNext();
    r.markRateLimited(k1, Date.now() - 1_000);
    const k = r.pickNext();
    assert.equal(k.value, "k1");
  });

  it("persists state to file on flush(), restores on next instance", () => {
    const r1 = new KeyRotation("gemini", ["k1", "k2"], tmp);
    const k1 = r1.pickNext();
    r1.markRateLimited(k1, Date.now() + 60_000);
    r1.flush();
    const r2 = new KeyRotation("gemini", ["k1", "k2"], tmp);
    const k = r2.pickNext();
    assert.equal(k.value, "k2");
  });

  it("clears quota-exhausted state on new UTC day even when untilMs is still in the future", () => {
    const r1 = new KeyRotation("gemini", ["k1"], tmp);
    const k1 = r1.pickNext();
    r1.markQuotaExhausted(k1, Date.now() + 24 * 3600_000);
    r1.flush();

    const statePath = join(tmp, "rotation-state-gemini.json");
    const key = z.looseObject({ dailyEpochDay: z.number() });
    const schema = z.looseObject({ keys: z.record(z.string(), key) });
    const state = schema.parse(JSON.parse(readFileSync(statePath, "utf-8")));
    for (const entry of Object.values(state.keys)) {
      entry.dailyEpochDay -= 1;
    }
    writeFileSync(statePath, JSON.stringify(state));

    const r2 = new KeyRotation("gemini", ["k1"], tmp);
    const freed = r2.pickNext();
    assert.equal(freed.value, "k1");
  });

  it("picks key with smallest dailyCount when multiple are available", () => {
    const r = new KeyRotation("gemini", ["k1", "k2", "k3"], tmp);
    const a = r.pickNext();
    const b = r.pickNext();
    const c = r.pickNext();
    assert.equal(a.value, "k1");
    assert.equal(b.value, "k2");
    assert.equal(c.value, "k3");
    const d = r.pickNext();
    assert.equal(d.value, "k1");
  });

  it("returns the cached rotation for the same provider and cache directory", () => {
    const r1 = getOrCreateKeyRotation("gemini", ["k1", "k2"], tmp);
    const k1 = r1.pickNext();
    r1.markRateLimited(k1, Date.now() + 60_000);

    const r2 = getOrCreateKeyRotation("gemini", ["k1", "k2"], tmp);

    assert.equal(r2, r1);
    assert.equal(r2.pickNext().value, "k2");
  });

  it("refreshes cached rotation keys while preserving known key state", () => {
    const r1 = getOrCreateKeyRotation("gemini", ["k1"], tmp);
    const k1 = r1.pickNext();
    r1.markRateLimited(k1, Date.now() + 60_000);

    const r2 = getOrCreateKeyRotation("gemini", ["k1", "k2"], tmp);

    assert.equal(r2, r1);
    assert.equal(r2.pickNext().value, "k2");
  });
});
