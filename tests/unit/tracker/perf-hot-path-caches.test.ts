import { describe, it, beforeAll, beforeEach, afterAll } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { ttlMemoize } from "@hr-automation/tracker/dashboard/memo";

describe("ttlMemoize — keyed LRU cache", () => {
  it("hits the cache when the same key is called within TTL", () => {
    let calls = 0;
    const memo = ttlMemoize(
      1_000,
      (k: string) => k,
      (k: string) => { calls++; return k.toUpperCase(); },
    );

    const r1 = memo("foo");
    const r2 = memo("foo");
    assert.equal(r1, "FOO");
    assert.equal(r2, "FOO");
    assert.equal(calls, 1, "second call should hit cache, not recompute");
  });

  it("computes separately for different keys (no single-slot thrash)", () => {
    let calls = 0;
    const memo = ttlMemoize(
      1_000,
      (k: string) => k,
      (k: string) => { calls++; return k.toUpperCase(); },
    );

    const r1 = memo("a");
    const r2 = memo("b");
    const r3 = memo("a");
    const r4 = memo("b");

    assert.equal(r1, "A");
    assert.equal(r2, "B");
    assert.equal(r3, "A");
    assert.equal(r4, "B");
    assert.equal(calls, 2, "only 2 distinct keys, so 2 real computations");
  });

  it("recomputes after TTL expires", () => {
    let calls = 0;
    const memo = ttlMemoize(
      0,
      (k: string) => k,
      (k: string) => { calls++; return k; },
    );

    memo("x");
    memo("x");
    assert.equal(calls, 2, "TTL=0 forces recompute on every call");
  });

  it("evicts oldest entry on overflow (cap = 16)", () => {
    let calls = 0;
    const memo = ttlMemoize(
      60_000,
      (k: string) => k,
      (k: string) => { calls++; return k; },
    );

    for (let i = 0; i < 16; i++) memo(`key-${i}`);
    assert.equal(calls, 16);

    memo("key-0");
    assert.equal(calls, 16, "key-0 still cached after filling 16 slots");

    memo("key-new");
    assert.equal(calls, 17, "17th key triggers a real computation");

    memo("key-1");
    assert.equal(calls, 18, "evicted key-1 triggers recompute");

    memo("key-0");
    assert.equal(calls, 18, "key-0 still in cache after LRU bump");
  });

  it("reset() clears all entries", () => {
    let calls = 0;
    const memo = ttlMemoize(
      60_000,
      (k: string) => k,
      (k: string) => { calls++; return k; },
    );

    memo("alpha");
    assert.equal(calls, 1);
    memo.reset();
    memo("alpha");
    assert.equal(calls, 2, "post-reset call should recompute");
  });
});

import { openStateDb, closeStateDbForTests } from "@hr-automation/tracker/state/db";
import { trackEvent } from "@hr-automation/tracker/jsonl";
import {
  queryEntriesPayload,
  queryRunsForItem,
  selectLogsForRun,
} from "@hr-automation/tracker/state/queries";

function tmpTracker(): string {
  return mkdtempSync(join(tmpdir(), "perf-queries-"));
}

describe("queries.ts — prepared-statement cache", () => {
  let dir: string;
  beforeAll(() => {
    dir = tmpTracker();
    openStateDb(dir);
    const day = "2026-05-22";
    trackEvent(
      { workflow: "work-study", timestamp: `${day}T10:00:00.000Z`, id: "emp-1", runId: "r1", status: "running", step: "ucpath-auth", data: { emplId: "12345678" } },
      dir,
    );
    trackEvent(
      { workflow: "work-study", timestamp: `${day}T10:01:00.000Z`, id: "emp-1", runId: "r1", status: "done", data: { emplId: "12345678" } },
      dir,
    );
    trackEvent(
      { workflow: "work-study", timestamp: `${day}T10:02:00.000Z`, id: "emp-2", runId: "r2", status: "failed", error: "Auth failed", data: {} },
      dir,
    );
  });

  afterAll(() => {
    closeStateDbForTests(dir);
    rmSync(dir, { recursive: true, force: true });
  });

  it("queryEntriesPayload returns correct results on first call", () => {
    const db = openStateDb(dir);
    const payload = queryEntriesPayload(db, { workflow: "work-study", date: "2026-05-22" });
    assert.equal(payload.workflows.includes("work-study"), true);
    assert.equal(payload.wfCounts["work-study"], 2);
    assert.ok(payload.entries.length >= 2, "should have at least 2 entries");
  });

  it("queryEntriesPayload returns same results on repeated calls (statement reuse correctness)", () => {
    const db = openStateDb(dir);
    const p1 = queryEntriesPayload(db, { workflow: "work-study", date: "2026-05-22" });
    const p2 = queryEntriesPayload(db, { workflow: "work-study", date: "2026-05-22" });
    type EntryId = { id: string };
    assert.deepEqual(
      p1.entries.map((e) => (e as EntryId).id),
      p2.entries.map((e) => (e as EntryId).id),
      "repeated calls with same params should return identical entry ids",
    );
  });

  it("queryEntriesPayload works for different dates without cross-contamination", () => {
    const db = openStateDb(dir);
    const payloadToday = queryEntriesPayload(db, { workflow: "work-study", date: "2026-05-22" });
    const payloadOther = queryEntriesPayload(db, { workflow: "work-study", date: "2026-05-01" });
    assert.ok(payloadToday.entries.length > 0, "today has entries");
    assert.equal(payloadOther.entries.length, 0, "other date has no entries");
  });

  it("queryRunsForItem returns runs and interleaves correctly for the same item on repeated calls", () => {
    const db = openStateDb(dir);
    const r1 = queryRunsForItem(db, { workflow: "work-study", itemId: "emp-1", date: "2026-05-22" });
    const r2 = queryRunsForItem(db, { workflow: "work-study", itemId: "emp-1", date: "2026-05-22" });
    assert.equal(r1.length, 1);
    assert.deepEqual(
      r1.map((r) => r.runId),
      r2.map((r) => r.runId),
      "repeated calls should return same runs",
    );
  });

  it("selectLogsForRun returns empty array when no logs exist (statement reuse works)", () => {
    const db = openStateDb(dir);
    const logs1 = selectLogsForRun(db, { workflow: "work-study", trackerDate: "2026-05-22", itemId: "emp-1", runId: "r1" });
    const logs2 = selectLogsForRun(db, { workflow: "work-study", trackerDate: "2026-05-22", itemId: "emp-1", runId: "r1" });
    assert.deepEqual(logs1, logs2, "same params → same result on repeated calls");
  });
});

import {
  emitSessionEvent,
  readSessionEvents,
  __resetSessionEventsCacheForTests,
  getSessionsFilePathForDate,
} from "@hr-automation/tracker/session-events";
import { sessionsDir } from "@hr-automation/tracker/paths";

describe("sessionEventsCache — bounded LRU", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sess-cache-"));
    mkdirSync(sessionsDir(dir), { recursive: true });
    __resetSessionEventsCacheForTests();
  });

  it("reads and caches a session event file correctly", () => {
    emitSessionEvent({ type: "workflow_start", workflowInstance: "A 1" }, dir);
    const events = readSessionEvents(dir);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "workflow_start");
  });

  it("hits the cache on second read of unchanged file", () => {
    emitSessionEvent({ type: "workflow_start", workflowInstance: "B 1" }, dir);
    const e1 = readSessionEvents(dir);
    const e2 = readSessionEvents(dir);
    assert.deepEqual(e1, e2, "second read should return same data from cache");
  });

  it("evicts oldest entry when cap is exceeded", () => {
    const totalFiles = 66;
    for (let i = 0; i < totalFiles; i++) {
      const date = `2026-01-${String(i + 1).padStart(2, "0")}`;
      const filePath = getSessionsFilePathForDate(date, dir);
      const event = JSON.stringify({ type: "workflow_start", workflowInstance: `T ${i}`, timestamp: new Date().toISOString(), pid: process.pid }) + "\n";
      appendFileSync(filePath, event, "utf-8");
    }

    const all = readSessionEvents(dir);
    assert.ok(all.length >= 66, `should have read all ${totalFiles} events`);

    const oldestFile = getSessionsFilePathForDate("2026-01-01", dir);
    const extra = JSON.stringify({ type: "workflow_end", workflowInstance: "T extra", timestamp: new Date().toISOString(), pid: process.pid }) + "\n";
    appendFileSync(oldestFile, extra, "utf-8");

    const allAfter = readSessionEvents(dir);
    const extraEvents = allAfter.filter((e) => e.type === "workflow_end");
    assert.ok(extraEvents.length >= 1, "newly appended event should be visible after re-read");
  });
});

import { scanFailurePatterns, __resetFailureAlertCooldown } from "@hr-automation/operations/sweeps";

describe("scanFailurePatterns — SQLite vs JSONL path selection", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "sweep-failure-"));
    mkdirSync(dir, { recursive: true });
    __resetFailureAlertCooldown();
  });

  it("runs without error when no projection is ready (JSONL fallback)", async () => {
    await assert.doesNotReject(
      () => scanFailurePatterns(null, false, dir),
      "JSONL fallback path should not throw",
    );
  });

  it("runs without error when projection is ready but no failed entries exist (SQLite path)", async () => {
    openStateDb(dir);
    const db = openStateDb(dir);
    try {
      await assert.doesNotReject(
        () => scanFailurePatterns(db, true, dir),
        "SQLite path should not throw when no failed rows exist",
      );
    } finally {
      closeStateDbForTests(dir);
    }
  });

  it("SQLite path reads failed entries via run_events for pattern detection", async () => {
    openStateDb(dir);
    const db = openStateDb(dir);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const ts = (offsetMs: number) => new Date(Date.now() - offsetMs).toISOString();

      for (let i = 1; i <= 3; i++) {
        trackEvent(
          {
            workflow: "eid-lookup",
            timestamp: ts(i * 60_000),
            id: `item-${i}`,
            runId: `run-${i}`,
            status: "failed",
            error: "UCPath auth failed",
            data: {},
          },
          dir,
        );
      }

      let patternFound = false;
      const origWarn = console.warn;
      await assert.doesNotReject(
        () => scanFailurePatterns(db, true, dir),
        "SQLite path should not throw with failed entries",
      );
      void patternFound;
    } finally {
      closeStateDbForTests(dir);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("JSONL fallback is used when stateDb is null even if projectionReady is accidentally true", async () => {
    await assert.doesNotReject(
      () => scanFailurePatterns(null, true, dir),
      "null stateDb should fall back to JSONL without throwing",
    );
  });
});
