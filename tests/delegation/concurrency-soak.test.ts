import { test } from "vitest";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";

import {
  createDelegationRuntime,
  readQueueStateIncludingTerminals,
  type DelegationRuntime,
} from "./_runtime/index.js";

const SOAK_ITERATIONS = Number(process.env["HR_SOAK_ITERATIONS"] ?? 5);

const REAL_TRACKER_DIR = ".tracker";

function snapshotRealTracker(): string[] | null {
  if (!existsSync(REAL_TRACKER_DIR)) return null;
  return readdirSync(REAL_TRACKER_DIR).sort();
}

async function waitForQueue(
  workflow: string,
  dir: string,
  pred: (st: Awaited<ReturnType<typeof readQueueStateIncludingTerminals>>) => boolean,
  timeoutMs = 15_000,
): Promise<void> {
  const start = Date.now();
  for (;;) {
    const st = await readQueueStateIncludingTerminals(workflow, dir);
    if (pred(st)) return;
    if (Date.now() - start > timeoutMs) {
      throw new Error(`waitForQueue(${workflow}) timed out after ${timeoutMs}ms: ${JSON.stringify(st)}`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

interface IterationResult {
  parentARunId: string;
  parentBRunId: string;
  childA1RunId: string;
  childA2RunId: string;
  childA3RunId: string;
  childB1RunId: string;
  childB2RunId: string;
}

async function runIteration(
  rt: DelegationRuntime,
  iteration: number,
  allPriorParents: Array<{ parentRunId: string; expectedCount: number }>,
): Promise<IterationResult> {
  const tag = `iter${iteration}`;

  rt.holdAll("soak-child", "transaction");

  const parentARunId = randomUUID();
  const parentBRunId = randomUUID();

  const [cA1, cA2, cA3, cB1, cB2] = await Promise.all([
    rt.enqueue(
      "soak-child",
      { id: `${tag}-a1`, name: `Alice-${tag}` },
      { parentRunId: parentARunId, renderAs: "operation" },
    ),
    rt.enqueue(
      "soak-child",
      { id: `${tag}-a2`, name: `Bob-${tag}` },
      { parentRunId: parentARunId, renderAs: "operation" },
    ),
    rt.enqueue(
      "soak-child",
      { id: `${tag}-a3`, name: `Carol-${tag}` },
      { parentRunId: parentARunId, renderAs: "operation" },
    ),
    rt.enqueue(
      "soak-child",
      { id: `${tag}-b1`, name: `Dave-${tag}` },
      { parentRunId: parentBRunId, renderAs: "operation" },
    ),
    rt.enqueue(
      "soak-child",
      { id: `${tag}-b2`, name: `Eve-${tag}` },
      { parentRunId: parentBRunId, renderAs: "operation" },
    ),
  ]);

  await Promise.all([
    rt.waitForEvent("step:start", { step: "transaction", runId: cA1!.runId, timeoutMs: 15_000 }),
    rt.waitForEvent("step:start", { step: "transaction", runId: cA2!.runId, timeoutMs: 15_000 }),
    rt.waitForEvent("step:start", { step: "transaction", runId: cA3!.runId, timeoutMs: 15_000 }),
    rt.waitForEvent("step:start", { step: "transaction", runId: cB1!.runId, timeoutMs: 15_000 }),
    rt.waitForEvent("step:start", { step: "transaction", runId: cB2!.runId, timeoutMs: 15_000 }),
  ]);

  await Promise.all([
    rt.cancel(cA1!.runId),
    rt.cancel(cA2!.runId),
    rt.cancel(cB2!.runId),
  ]);

  rt.release(cA3!.runId, "transaction");
  rt.release(cB1!.runId, "transaction");

  await Promise.all([
    rt.waitForEvent("run:terminal", { runId: cA1!.runId, occasion: "cancelled", timeoutMs: 15_000 }),
    rt.waitForEvent("run:terminal", { runId: cA2!.runId, occasion: "cancelled", timeoutMs: 15_000 }),
    rt.waitForEvent("run:terminal", { runId: cA3!.runId, occasion: "completed", timeoutMs: 15_000 }),
    rt.waitForEvent("run:terminal", { runId: cB1!.runId, occasion: "completed", timeoutMs: 15_000 }),
    rt.waitForEvent("run:terminal", { runId: cB2!.runId, occasion: "cancelled", timeoutMs: 15_000 }),
  ]);

  const allRunIds = [cA1!.runId, cA2!.runId, cA3!.runId, cB1!.runId, cB2!.runId];
  const cancelledRunIds = new Set([cA1!.runId, cA2!.runId, cB2!.runId]);
  const doneRunIds = new Set([cA3!.runId, cB1!.runId]);

  await waitForQueue(
    "soak-child",
    rt.trackerDir,
    (st) => {
      const failedIds = new Set(st.failed.map((i) => i.runId));
      const doneIds = new Set(st.done.map((i) => i.runId));
      return (
        [...cancelledRunIds].every((id) => failedIds.has(id)) &&
        [...doneRunIds].every((id) => doneIds.has(id))
      );
    },
    15_000,
  );

  const finalState = await readQueueStateIncludingTerminals("soak-child", rt.trackerDir);
  const finalFailedIds = new Set(finalState.failed.map((i) => i.runId));
  const finalDoneIds = new Set(finalState.done.map((i) => i.runId));
  const finalClaimedIds = new Set(finalState.claimed.map((i) => i.runId));
  const finalQueuedIds = new Set(finalState.queued.map((i) => i.runId));

  for (const runId of allRunIds) {
    assert.ok(
      finalFailedIds.has(runId) || finalDoneIds.has(runId),
      `[iter ${iteration}] run ${runId} is stuck — not in failed or done (claimed=${finalClaimedIds.has(runId)}, queued=${finalQueuedIds.has(runId)})`,
    );
  }

  const kidsA = await rt.children(parentARunId);
  const kidsB = await rt.children(parentBRunId);

  assert.equal(
    kidsA.length,
    3,
    `[iter ${iteration}] parentA should have exactly 3 children, got ${kidsA.length}`,
  );
  assert.equal(
    kidsB.length,
    2,
    `[iter ${iteration}] parentB should have exactly 2 children, got ${kidsB.length}`,
  );

  const kidsARunIds = new Set(kidsA.map((k) => k.runId));
  const kidsBRunIds = new Set(kidsB.map((k) => k.runId));

  for (const runId of [cA1!.runId, cA2!.runId, cA3!.runId]) {
    assert.ok(kidsARunIds.has(runId), `[iter ${iteration}] ${runId} should be under parentA`);
    assert.ok(!kidsBRunIds.has(runId), `[iter ${iteration}] ${runId} must NOT be under parentB`);
  }
  for (const runId of [cB1!.runId, cB2!.runId]) {
    assert.ok(kidsBRunIds.has(runId), `[iter ${iteration}] ${runId} should be under parentB`);
    assert.ok(!kidsARunIds.has(runId), `[iter ${iteration}] ${runId} must NOT be under parentA`);
  }

  assert.equal(kidsARunIds.size, 3, `[iter ${iteration}] duplicate runIds under parentA`);
  assert.equal(kidsBRunIds.size, 2, `[iter ${iteration}] duplicate runIds under parentB`);

  const allChildRunIds = [...kidsA, ...kidsB].map((k) => k.runId);
  const distinctChildRunIds = new Set(allChildRunIds);

  assert.equal(
    distinctChildRunIds.size,
    5,
    `[iter ${iteration}] expected 5 distinct child runIds across both parents, got ${distinctChildRunIds.size}`,
  );

  const dash = rt.dashboard();

  for (const { runId, parentRunId } of [
    { runId: cA1!.runId, parentRunId: parentARunId },
    { runId: cA2!.runId, parentRunId: parentARunId },
    { runId: cA3!.runId, parentRunId: parentARunId },
    { runId: cB1!.runId, parentRunId: parentBRunId },
    { runId: cB2!.runId, parentRunId: parentBRunId },
  ]) {
    const row = dash.row("soak-child", runId);
    assert.equal(
      row.archetype,
      "operation-member",
      `[iter ${iteration}] run ${runId} must be batch-member, got ${row.archetype}`,
    );
    assert.equal(
      row.parentRunId,
      parentRunId,
      `[iter ${iteration}] run ${runId} parentRunId mismatch`,
    );
  }

  for (const runId of [cA1!.runId, cA2!.runId, cB2!.runId]) {
    const row = dash.row("soak-child", runId);
    assert.equal(
      row.status,
      "failed",
      `[iter ${iteration}] cancelled run ${runId} must have status 'failed', got '${row.status}'`,
    );
    assert.equal(
      row.step,
      "cancelled",
      `[iter ${iteration}] cancelled run ${runId} must have step 'cancelled', got '${row.step}'`,
    );
    assert.equal(
      row.statusLabel,
      "Cancelled",
      `[iter ${iteration}] cancelled run ${runId} statusLabel must be 'Cancelled', got '${row.statusLabel}'`,
    );
  }

  for (const runId of [cA3!.runId, cB1!.runId]) {
    const row = dash.row("soak-child", runId);
    assert.equal(
      row.statusLabel,
      "Done",
      `[iter ${iteration}] done run ${runId} statusLabel must be 'Done', got '${row.statusLabel}'`,
    );
  }

  const anchorA = dash.groupAnchor("soak-child", parentARunId);
  const anchorB = dash.groupAnchor("soak-child", parentBRunId);

  assert.equal(
    anchorA.memberCount,
    3,
    `[iter ${iteration}] parentA anchor memberCount must be 3, got ${anchorA.memberCount}`,
  );
  assert.equal(
    anchorB.memberCount,
    2,
    `[iter ${iteration}] parentB anchor memberCount must be 2, got ${anchorB.memberCount}`,
  );

  for (const { parentRunId: priorParent, expectedCount } of allPriorParents) {
    const priorKids = await rt.children(priorParent);
    assert.equal(
      priorKids.length,
      expectedCount,
      `[iter ${iteration}] prior parent ${priorParent} now has ${priorKids.length} children (drift!) — expected ${expectedCount}`,
    );
  }

  return {
    parentARunId,
    parentBRunId,
    childA1RunId: cA1!.runId,
    childA2RunId: cA2!.runId,
    childA3RunId: cA3!.runId,
    childB1RunId: cB1!.runId,
    childB2RunId: cB2!.runId,
  };
}

test(
  "concurrency/soak — multi-run fan-out, staged cancels, no stall/orphan/drift",
  { timeout: 120_000 },
  async (t) => {
    const before = snapshotRealTracker();

    const rt = await createDelegationRuntime({
      workflows: [
        {
          workflow: {
            name: "soak-child",
            code: "sk",
            stages: ["load", "transaction", "finalize"],
            gatedStages: ["transaction"],
            archetype: "single",
            inputSubject: "name",
          },
          instances: 5,
        },
      ],
      idleTimeoutMs: 30_000,
    });
    t.onTestFinished(() => rt.cleanup());

    const allPriorParents: Array<{ parentRunId: string; expectedCount: number }> = [];

    for (let i = 0; i < SOAK_ITERATIONS; i++) {
      const result = await runIteration(rt, i + 1, allPriorParents);

      allPriorParents.push(
        { parentRunId: result.parentARunId, expectedCount: 3 },
        { parentRunId: result.parentBRunId, expectedCount: 2 },
      );
    }

    for (const { parentRunId, expectedCount } of allPriorParents) {
      const kids = await rt.children(parentRunId);
      assert.equal(
        kids.length,
        expectedCount,
        `final cross-iter check: parent ${parentRunId} has ${kids.length} children, expected ${expectedCount}`,
      );
    }

    await rt.cleanup();

    assert.deepEqual(
      snapshotRealTracker(),
      before,
      "real .tracker/ must be unchanged by the harness",
    );
    assert.equal(
      existsSync(rt.trackerDir),
      false,
      "temp tracker dir must be removed by cleanup",
    );
  },
);
