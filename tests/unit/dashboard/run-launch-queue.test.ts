import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, vi } from "vitest";
import { openControlDb } from "@hr-automation/runtime/control-db";
import { createTaskStore } from "@hr-automation/runtime/task-store";
import { closeStateDbForTests } from "@hr-automation/tracker/state/db";
import { readEntriesForRetryItem } from "@hr-automation/runtime/find-input";
import { emitTrackerRow } from "@hr-automation/tracker/jsonl";
import { dashboardControl } from "../../../src/control/dashboard.js";
import { createRunLauncher } from "../../../src/tracker/dashboard/run-launch.js";
import { readRunSource } from "../../../src/tracker/dashboard/run-source.js";

import { __setSpawnDaemonImplForTests } from "@hr-automation/runtime/daemon/client";
import { ensureDaemonsDir, lockfilePath, writeLockfile } from "@hr-automation/runtime/daemon/registry";

test("a planned run and rerun each commit a distinct task and preserve the source and lineage", async () => {
  const dir = mkdtempSync(join(tmpdir(), "run-queue-"));
  const workflow = "separations";
  const instanceId = "sep-test";
  // Register a synthetic live worker before discovery. The spawn hook guards
  // against accidental process startup even if discovery stops recognizing it.
  __setSpawnDaemonImplForTests(async () => { throw new Error("Unexpected worker startup"); });
  const fetchStub = vi.fn(async (url: string) => Response.json({
    workflow, instanceId: url.includes(":2/") ? "hidden" : instanceId,
  }));
  vi.stubGlobal("fetch", fetchStub);
  try {
    ensureDaemonsDir(dir);
    writeLockfile({ workflow, instanceId, pid: process.pid, version: 1, hostname: "test", port: 1, browserMode: "headed",
      startedAt: new Date().toISOString() }, lockfilePath(workflow, instanceId, dir));
    writeLockfile({ workflow, instanceId: "hidden", pid: process.pid, version: 1, hostname: "test", port: 2,
      startedAt: new Date().toISOString(), browserMode: "headless" }, lockfilePath(workflow, "hidden", dir));
    const id = "4127";
    const service = createRunLauncher(dir, dashboardControl(dir).retry);
    const control = openControlDb({ trackerDir: dir });
    const store = createTaskStore(control);
    const draft = { kind: "new", workflow, text: id, preset: "full", dryRun: true, priority: false } as const;
    const plan = await service.plan(draft);
    await service.start(draft, plan.token, false);
    assert.equal(store.claimNextTask({ workflow, workerId: "hidden", browserMode: "headless" }), null);
    const original = store.claimNextTask({ workflow, workerId: "test" });
    assert.ok(original);
    assert.deepEqual(original.input, { docId: id, dryRun: true });
    const source = { workflow, id, runId: original.runId };
    store.markTaskFailed({ ...original, error: "fixture" });
    emitTrackerRow({ ...source, status: "failed", timestamp: new Date().toISOString(),
      step: "kronos-search:failed:fixture", data: { archetype: "single" } }, dir);
    const { version, outcomes } = readRunSource(dir, source).source;
    assert.equal(outcomes["kronos-search"], "Failed");
    const rerun = { kind: "rerun", source, version, priority: true, browserMode: "headless", preset: "transactions-only" } as const;
    const again = await service.plan(rerun);
    assert.equal(again.confirmRepeat, false);
    await service.start(rerun, again.token, false);
    await service.start(rerun, again.token, false);
    assert.equal(store.claimNextTask({ workflow, workerId: "test" }), null);
    const current = store.claimNextTask({ workflow, workerId: "hidden", browserMode: "headless" });
    assert.ok(current);
    assert.notEqual(current.runId, original.runId);
    assert.notEqual(current.taskId, original.taskId);
    assert.equal(store.getTaskByRunId(original.runId)?.state, "failed");
    assert.deepEqual(store.findOriginalInputForRunId(original.runId), original.input);
    assert.deepEqual(current.input, { docId: id, dryRun: true, __runtimeOptions: {
      browserMode: "headless", preset: "transactions-only", skipSteps: ["kronos-search", "ucpath-job-summary"],
    } });
    assert.equal(readEntriesForRetryItem(workflow, id, current.runId, dir).scoped[0].data?.__retriedFrom, original.runId);
    assert.equal(store.claimNextTask({ workflow, workerId: "test" }), null);
    assert.deepEqual(fetchStub.mock.calls.map(([url]) => url).filter(url => url.endsWith("/wake")),
      ["http://127.0.0.1:1/wake", "http://127.0.0.1:2/wake"]);
  } finally {
    __setSpawnDaemonImplForTests(null);
    vi.unstubAllGlobals();
    closeStateDbForTests(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});
