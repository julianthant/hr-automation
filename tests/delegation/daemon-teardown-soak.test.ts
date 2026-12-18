import { test } from "vitest";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

import { createDelegationRuntime, type DelegationRuntime } from "./_runtime/index.js";
import { rowFilePath } from "@hr-automation/tracker/paths";
import { dateLocal } from "@hr-automation/tracker/jsonl";
import { isProcessAlive, lockfilePath } from "@hr-automation/runtime/daemon/registry";
import { openControlDb } from "@hr-automation/runtime/control-db";
import { createTaskStore, type TaskState } from "@hr-automation/runtime/task-store";
import { isTerminalTaskState } from "@hr-automation/runtime/task-store/types";

const SOAK_ITERATIONS = Number(process.env["HR_TEARDOWN_SOAK_ITERATIONS"] ?? 3);

const REAL_TRACKER_DIR = ".tracker";
const WF = "td-child";

const TD_CHILD = {
  name: WF,
  code: "td",
  stages: ["load", "transaction", "finalize"],
  gatedStages: ["transaction"],
  archetype: "single" as const,
  inputSubject: "name" as const,
};

function snapshotRealTracker(): string[] | null {
  if (!existsSync(REAL_TRACKER_DIR)) return null;
  return readdirSync(REAL_TRACKER_DIR).sort();
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const jitterMs = (iteration: number): number => (iteration * 13) % 40;

interface RawRow {
  runId?: string;
  status?: string;
  step?: string;
}

function readRows(dir: string): RawRow[] {
  const path = rowFilePath(WF, dateLocal(), dir);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RawRow);
}

function terminalRows(dir: string, runId: string): RawRow[] {
  return readRows(dir).filter(
    (r) => r.runId === runId && (r.status === "done" || r.status === "failed"),
  );
}

function taskStatesByItemId(dir: string): Map<string, TaskState> {
  const control = openControlDb({ trackerDir: dir });
  try {
    const store = createTaskStore(control);
    const byId = new Map<string, TaskState>();
    for (const task of store.listTasksForWorkflow(WF)) {
      byId.set(task.itemId, task.state);
    }
    return byId;
  } finally {
    control.close();
  }
}

function lockfilesOnDisk(dir: string): Array<{ file: string; pid: number; alive: boolean }> {
  const daemonsDir = dirname(lockfilePath(WF, "probe", dir));
  if (!existsSync(daemonsDir)) return [];
  return readdirSync(daemonsDir)
    .filter((f) => f.startsWith(`${WF}-`) && f.endsWith(".lock.json"))
    .map((file) => {
      try {
        const lock = JSON.parse(readFileSync(`${daemonsDir}/${file}`, "utf8")) as { pid?: number };
        const pid = typeof lock.pid === "number" ? lock.pid : -1;
        return { file, pid, alive: pid > 0 && isProcessAlive(pid) };
      } catch {
        return { file, pid: -1, alive: false };
      }
    });
}

async function waitFor(
  pred: () => boolean | Promise<boolean>,
  label: string,
  timeoutMs = 15_000,
): Promise<void> {
  const start = Date.now();
  for (;;) {
    if (await pred()) return;
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor timed out: ${label}`);
    await sleep(25);
  }
}

async function releaseUntilTerminal(
  rt: DelegationRuntime,
  runId: string,
  stage: string,
  occasion: string,
  timeoutMs: number,
): Promise<void> {
  let settled = false;
  const pump = (async () => {
    const start = Date.now();
    while (!settled && Date.now() - start < timeoutMs) {
      rt.release(runId, stage);
      await sleep(25);
    }
  })();
  try {
    await rt.waitForEvent("run:terminal", { runId, occasion, timeoutMs });
  } finally {
    settled = true;
    await pump;
  }
}

async function makeRuntime(): Promise<DelegationRuntime> {
  return createDelegationRuntime({
    workflows: [{ workflow: TD_CHILD, instances: 2 }],
    idleTimeoutMs: 30_000,
  });
}

test(
  "daemon-teardown soak — Stop-All fails in-flight RED, EXACTLY ONE terminal each (VQ-003), no orphan lockfiles",
  { timeout: 180_000 },
  async () => {
    const before = snapshotRealTracker();

    for (let i = 0; i < SOAK_ITERATIONS; i++) {
      const rt = await makeRuntime();
      try {
        rt.holdAll(WF, "transaction");

        const tag = `sa${i}`;
        const c1 = await rt.enqueue(WF, { id: `${tag}-1`, name: `A-${tag}` });
        const c2 = await rt.enqueue(WF, { id: `${tag}-2`, name: `B-${tag}` });
        const runs = [c1, c2];

        await rt.waitForEvent("step:start", { step: "transaction", count: 2, timeoutMs: 15_000 });
        assert.equal(
          (await rt.daemons(WF)).length,
          2,
          `[iter ${i}] expected 2 daemons in flight before Stop-All`,
        );

        await sleep(jitterMs(i));
        await rt.stopAll(WF);

        await waitFor(
          () => {
            const failed = new Set(
              readRows(rt.trackerDir)
                .filter((r) => r.status === "failed")
                .map((r) => r.runId),
            );
            return runs.every((c) => failed.has(c.runId));
          },
          `[iter ${i}] both in-flight runs failed after Stop-All`,
          25_000,
        );

        for (const c of runs) {
          const terms = terminalRows(rt.trackerDir, c.runId);
          assert.equal(
            terms.length,
            1,
            `[iter ${i}] run ${c.runId} must have EXACTLY ONE terminal row (VQ-003), got ${terms.length}: ${JSON.stringify(terms)}`,
          );
          assert.equal(
            terms[0]!.status,
            "failed",
            `[iter ${i}] Stop-All run ${c.runId} terminal must be failed (red), got ${terms[0]!.status}`,
          );
          assert.notEqual(
            terms[0]!.step,
            "cancelled",
            `[iter ${i}] Stop-All run ${c.runId} must NOT carry the cancelled sentinel — red Failed, not orange Cancelled`,
          );
        }

        await waitFor(
          async () => (await rt.daemons(WF)).length === 0 && lockfilesOnDisk(rt.trackerDir).length === 0,
          `[iter ${i}] daemons + lockfiles cleared after Stop-All`,
          10_000,
        );
      } finally {
        await rt.cleanup();
      }
    }

    assert.deepEqual(snapshotRealTracker(), before, "real .tracker/ must be unchanged by the soak");
  },
);

test(
  "daemon-teardown soak — Stop-All terminalizes EVERY never-claimed QUEUED item (E2E-105), none left queued",
  { timeout: 180_000 },
  async () => {
    const before = snapshotRealTracker();

    for (let i = 0; i < SOAK_ITERATIONS; i++) {
      const rt = await makeRuntime();
      try {
        rt.holdAll(WF, "transaction");

        const tag = `oq${i}`;
        const inFlight = [
          await rt.enqueue(WF, { id: `${tag}-1`, name: `A-${tag}` }),
          await rt.enqueue(WF, { id: `${tag}-2`, name: `B-${tag}` }),
        ];
        const queuedOnly = [
          await rt.enqueue(WF, { id: `${tag}-3`, name: `C-${tag}` }),
          await rt.enqueue(WF, { id: `${tag}-4`, name: `D-${tag}` }),
        ];

        await rt.waitForEvent("step:start", { step: "transaction", count: 2, timeoutMs: 15_000 });
        assert.equal(
          (await rt.daemons(WF)).length,
          2,
          `[iter ${i}] expected 2 daemons in flight before Stop-All`,
        );
        const preStates = taskStatesByItemId(rt.trackerDir);
        for (const q of queuedOnly) {
          assert.equal(
            preStates.get(q.itemId),
            "queued",
            `[iter ${i}] precondition: ${q.itemId} must be queued (never claimed) before Stop-All`,
          );
        }

        await sleep(jitterMs(i));
        await rt.stopAll(WF);

        await waitFor(
          async () => (await rt.daemons(WF)).length === 0 && lockfilesOnDisk(rt.trackerDir).length === 0,
          `[iter ${i}] daemons + lockfiles cleared after Stop-All`,
          10_000,
        );

        await waitFor(
          () => {
            const states = taskStatesByItemId(rt.trackerDir);
            return queuedOnly.every((q) => {
              const s = states.get(q.itemId);
              return s !== undefined && isTerminalTaskState(s);
            });
          },
          `[iter ${i}] every never-claimed queued item terminalized at Stop-All (no orphan)`,
          15_000,
        );

        const finalStates = taskStatesByItemId(rt.trackerDir);
        for (const q of queuedOnly) {
          const s = finalStates.get(q.itemId);
          assert.equal(
            s,
            "failed",
            `[iter ${i}] orphaned-candidate ${q.itemId} must terminalize FAILED (red), got ${s}`,
          );
          const terms = terminalRows(rt.trackerDir, q.runId);
          assert.equal(
            terms.length,
            1,
            `[iter ${i}] queued-orphan ${q.itemId} (run ${q.runId}) must have EXACTLY ONE terminal row, got ${terms.length}`,
          );
        }
        for (const c of inFlight) {
          const s = finalStates.get(c.itemId);
          assert.ok(
            s !== undefined && isTerminalTaskState(s),
            `[iter ${i}] in-flight ${c.itemId} must terminalize, got ${s}`,
          );
        }
      } finally {
        await rt.cleanup();
      }
    }

    assert.deepEqual(snapshotRealTracker(), before, "real .tracker/ must be unchanged by the soak");
  },
);

test(
  "daemon-teardown soak — Stop-Instance reassigns the in-flight run to a peer, EXACTLY ONE terminal (done)",
  { timeout: 180_000 },
  async () => {
    const before = snapshotRealTracker();

    for (let i = 0; i < SOAK_ITERATIONS; i++) {
      const rt = await makeRuntime();
      try {
        rt.holdAll(WF, "transaction");

        const tag = `si${i}`;
        const c = await rt.enqueue(WF, { id: `${tag}-1`, name: `A-${tag}` });

        await rt.waitForEvent("step:start", {
          step: "transaction",
          runId: c.runId,
          timeoutMs: 15_000,
        });
        const poolBefore = await rt.daemons(WF);
        assert.equal(poolBefore.length, 2, `[iter ${i}] expected 2 daemons before Stop-Instance`);

        await sleep(jitterMs(i));
        const stopped = await rt.stopInstance(WF, { reassign: true, holdingRunId: c.runId });

        await rt.waitForEvent("step:start", {
          step: "transaction",
          runId: c.runId,
          count: 2,
          timeoutMs: 25_000,
        });
        await releaseUntilTerminal(rt, c.runId, "transaction", "completed", 25_000);

        const terms = terminalRows(rt.trackerDir, c.runId);
        assert.equal(
          terms.length,
          1,
          `[iter ${i}] reassigned run ${c.runId} must have EXACTLY ONE terminal row (no double settle), got ${terms.length}: ${JSON.stringify(terms)}`,
        );
        assert.equal(
          terms[0]!.status,
          "done",
          `[iter ${i}] reassigned run ${c.runId} must complete done on the peer, got ${terms[0]!.status}`,
        );

        await waitFor(
          async () => {
            const pool = await rt.daemons(WF);
            return pool.length === 1 && !pool.some((d) => d.instanceId === stopped.instanceId);
          },
          `[iter ${i}] stopped instance ${stopped.instanceId} gone, one peer survives`,
          10_000,
        );
      } finally {
        await rt.cleanup();
      }
    }

    assert.deepEqual(snapshotRealTracker(), before, "real .tracker/ must be unchanged by the soak");
  },
);
