import { test, vi } from "vitest";
import assert from "node:assert/strict";
import { runDependencySchedulerTick, startDependencyScheduler, type Continuations } from "@hr-automation/runtime/scheduler";
import { createTaskDependencyBatch, getDependencySummary, openTaskStoreForTests } from "@hr-automation/tracker/tasks/store";

test("a rejected continuation leaves the exact dependency available for another tick", async () => {
  const store = openTaskStoreForTests(":memory:");
  const now = "2026-03-01T12:00:00.000Z";
  const parent = { workflow: "fixture-parent", itemId: "parent", runId: "run-parent" };
  const child = { workflow: "fixture-child", itemId: "child", runId: "run-child" };
  try {
    const batch = createTaskDependencyBatch(store, {
      parent: { ...parent, taskKind: "ocr", status: "waiting_on_children", data: {} },
      children: [{
        ...child, taskKind: "workflow_item", status: "queued", dependencyKind: "ocr-active-check",
        failurePolicy: "record_unresolved", metadata: {},
      }],
      now,
    });
    const handled: string[] = [];
    const handlers: Continuations = {
      "ocr-eid-lookup": async () => assert.fail("wrong dependency handler"),
      "ocr-active-check": async ({ childRun, parentRun }) => {
        handled.push(parentRun.runId + "/" + childRun.runId);
        return handled.length === 1 ? { ok: false, reason: "deferred" } : { ok: true };
      },
    };
    const projection = {
      getLatestRun: async () => ({ ...child, id: child.itemId, status: "done" as const, timestamp: now }),
      getLatestParentRun: async () => ({ ...parent, id: parent.itemId, status: "running" as const, timestamp: now }),
    };
    const tick = () => runDependencySchedulerTick(handlers, { store, projection, now });
    const first = await tick();
    assert.match(first.errors[0], /deferred/);
    assert.equal(first.dependenciesResolved, 0);
    const next = await tick();
    assert.equal(next.continuationsApplied, 1);
    assert.equal(getDependencySummary(store, batch.parentTaskId).satisfied, 1);
    assert.equal((await tick()).dependenciesScanned, 0);
    assert.deepEqual(handled, ["run-parent/run-child", "run-parent/run-child"]);
  } finally {
    store.db.close();
  }
});

test("stopping a gated scheduler removes its interval without opening storage", () => {
  vi.useFakeTimers();
  try {
    const before = vi.getTimerCount();
    const canRun = vi.fn(() => false);
    const unexpected = async () => assert.fail("disabled scheduler ran a continuation");
    const handle = startDependencyScheduler(
      { "ocr-active-check": unexpected, "ocr-eid-lookup": unexpected },
      { canRun, intervalMs: 50 },
    );
    vi.advanceTimersByTime(50);
    handle.stop();
    handle.stop();
    vi.advanceTimersByTime(500);
    assert.equal(canRun.mock.calls.length, 2);
    assert.equal(vi.getTimerCount(), before);
  } finally {
    vi.useRealTimers();
  }
});
