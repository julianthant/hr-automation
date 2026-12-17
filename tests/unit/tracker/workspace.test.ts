import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it, vi } from "vitest";
import { historyQueries } from "@hr-automation/tracker/dashboard/history";
import { inbox } from "@hr-automation/tracker/dashboard/inbox";
import { liveQueries, projectionQueries } from "@hr-automation/tracker/dashboard/live-queries";
import { prepareTracker } from "@hr-automation/tracker/dashboard/maintenance";
import { dateLocal, emitTrackerRow } from "@hr-automation/tracker/jsonl";
import { operatorSettingsFile } from "@hr-automation/tracker/paths";
import { closeStateDb, openStateDb, stateDbPath } from "@hr-automation/tracker/state/db";
import { rebuildProjectionForAllDates } from "@hr-automation/tracker/state/rebuild";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tracker-workspace-"));
});

afterEach(() => {
  vi.useRealTimers();
  closeStateDb(dir);
  rmSync(dir, { recursive: true, force: true });
});

it("refreshes cached live entries and run timelines when the projection is replaced", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const date = dateLocal();
  const workflow = "onboarding";
  const scope = { dir, projectionReady: true, stateDb: openStateDb(dir) };
  const live = liveQueries(scope);
  const history = historyQueries(scope);
  const entry = { workflow, id: "sample", runId: "first", timestamp: new Date().toISOString(),
    status: "running", data: { archetype: "single" } } as const;
  emitTrackerRow(entry, dir);
  assert.partialDeepStrictEqual(live.entries(workflow, date).entries, [{ id: "sample" }]);
  assert.equal(history.runs(workflow, "sample", date).length, 1);
  closeStateDb(dir);
  renameSync(stateDbPath(dir), stateDbPath(dir) + ".previous");
  assert.deepEqual(projectionQueries(scope)?.entries({ workflow, date }).entries, []);
  assert.deepEqual(live.entries(workflow, date).entries, []);
  assert.deepEqual(history.runs(workflow, "sample", date), []);
  assert.equal(history.search("sample")[0]?.runId, "first");
});

it("retains read and dismissed notifications through projection loss and JSONL replay", () => {
  const item = { id: "one", title: "Sample", kind: "test", severity: "info", ts: 1 } as const;
  const other = { ...item, id: "two", ts: 2 };
  inbox(dir, { action: "record", items: [item, other] });
  inbox(dir, { action: "read", items: [item] });
  inbox(dir, { action: "dismiss", items: [other] });
  openStateDb(dir);
  closeStateDb(dir);
  rmSync(stateDbPath(dir));
  rebuildProjectionForAllDates(openStateDb(dir), { dir, includeDates: [dateLocal()] });
  inbox(dir, { action: "record", items: [item, other] });
  assert.deepEqual(inbox(dir), [
    { key: "two", state: "dismiss", item: null },
    { key: "one", state: "read", item },
  ]);
});

it("gates recovery and scheduling on current profile validity and stops all timers", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const calls: string[] = [];
  let allowed: (() => boolean) | undefined;
  const tracker = prepareTracker({ dir, repoRoot: dir, noClean: true }, {
    sweepStuckOcrRows() { assert.fail(); },
    sweepStuckOathUploadRows() { assert.fail(); },
    async resumeRecoverableOcrApprovals() { calls.push("resume"); return 0; },
    async scanFailurePatterns() { calls.push("scan"); },
    async scanOrphanedQueueItems() { calls.push("queue"); },
    sweepExpired() { calls.push("expire"); },
    startDependencyScheduler(options) {
      assert.equal(options.trackerDir, dir);
      allowed = () => options.canRun();
      return { stop() { calls.push("stop"); } };
    },
    errorMessage: String,
  });
  const stop = tracker.startMaintenance();
  assert.equal(allowed?.(), true);
  mkdirSync(join(dir, "config"));
  writeFileSync(operatorSettingsFile(dir), "{");
  assert.equal(allowed?.(), false);
  vi.advanceTimersByTime(15_000);
  assert.deepEqual(calls, ["resume", "scan", "expire"]);
  writeFileSync(operatorSettingsFile(dir), "{}");
  assert.equal(allowed?.(), true);
  vi.advanceTimersByTime(15_000);
  stop();
  stop();
  assert.equal(vi.getTimerCount(), 0);
  assert.deepEqual(calls, ["resume", "scan", "expire", "scan", "queue", "resume", "expire", "stop"]);
});
