import { test, vi } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanOrphanedQueueItems as recover } from "@hr-automation/runtime/orphan-recovery";
import { claimNextItem, enqueueItems, readQueueState, readQueueStateIncludingTerminals } from "@hr-automation/runtime/daemon/queue";
import { scanOrphanedQueueItems } from "../../../../src/tracker/dashboard/sweeps.js";
import { trackEvent, readLatestTrackerEntriesByRunKey } from "@hr-automation/tracker/jsonl";

function tmpTracker(): string {
  return mkdtempSync(join(tmpdir(), "tracker-sweeps-"));
}

test("scanOrphanedQueueItems leaves fresh queued items alone while daemon spawn may still be in flight", async () => {
  const dir = tmpTracker();
  try {
    const [queued] = await enqueueItems("eid-lookup", [{ name: "Barahona Martell, Carlos D" }], () => "lookup-1", dir);
    assert.ok(queued);
    trackEvent(
      {
        workflow: "eid-lookup",
        timestamp: new Date().toISOString(),
        id: queued.id,
        runId: queued.runId,
        status: "pending",
        data: { name: "Barahona Martell, Carlos D" },
      },
      dir,
    );

    await scanOrphanedQueueItems(dir);

    const state = await readQueueState("eid-lookup", dir);
    assert.deepEqual(state.queued.map((item) => item.id), ["lookup-1"]);
    assert.equal(state.failed.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("orphan recovery fails only stale queued attempts and preserves concurrent claims", async () => {
  const dir = tmpTracker();
  const workflow = "synthetic-recovery";
  const clock = vi.spyOn(Date, "now");
  try {
    const items = await enqueueItems(workflow, [{ id: "owned" }, { id: "stale" }], input => String(input.id), dir);
    for (const { id, runId } of items) {
      trackEvent({ workflow, timestamp: new Date().toISOString(), id, runId, status: "pending", data: {} }, dir);
    }
    clock.mockReturnValue(Date.now() + 360_000);
    await recover(async () => {
      const claim = await claimNextItem(workflow, "synthetic-worker", dir);
      assert.equal(claim?.attemptId, items[0].attemptId);
      return null;
    }, dir);
    const { claimed, failed } = await readQueueStateIncludingTerminals(workflow, dir);
    const rows = [...readLatestTrackerEntriesByRunKey(workflow, dir).values()];
    assert.deepEqual(rows.filter(row => row.status === "failed").map(row => row.runId), [items[1].runId]);
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].claimedBy, "synthetic-worker");
    assert.equal(claimed[0].taskId, items[0].taskId);
    assert.equal(claimed[0].runId, items[0].runId);
    assert.equal(failed.length, 1);
    assert.equal(failed[0].attemptId, items[1].attemptId);
    assert.equal(failed[0].runId, items[1].runId);
  } finally {
    clock.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});
