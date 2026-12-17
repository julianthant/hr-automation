import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, vi } from "vitest";
import { z } from "zod";
import { runWorkflowDaemon } from "@hr-automation/runtime/daemon/daemon";
import { enqueueItems, readQueueStateIncludingTerminals } from "@hr-automation/runtime/daemon/queue";
import { runRegistry } from "@hr-automation/runtime/run-registry";
import { defineWorkflow } from "@hr-automation/workflows/registration";
import { Session } from "@hr-automation/browser/session";

test("a daemon owns SIGTERM throughout an active attempt and settles before releasing its session", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worker-signals-"));
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  const baseline = signals.map(signal => process.listeners(signal));
  const session = Session.forTesting({ systems: [], browsers: new Map(), readyPromises: new Map() });
  const close = vi.spyOn(session, "close");
  const name = "synthetic-signal";
  const counts: number[] = [];
  try {
    const wf = defineWorkflow({
      name, schema: z.object({ id: z.string() }), steps: ["wait"], systems: [], authSteps: false,
      handler: async ctx => {
        const owned = signals.map((signal, i) => process.listeners(signal).filter(fn => !baseline[i].includes(fn)));
        counts.push(...owned.map(handlers => handlers.length));
        owned[1][0]("SIGTERM");
        ctx.signal.throwIfAborted();
      },
    });
    const [queued] = await enqueueItems(name, [{ id: "pending" }], input => input.id, dir);
    await runWorkflowDaemon(wf, { repoRoot: dir, trackerDir: dir, sessionLaunchFn: async () => session });
    assert.deepEqual(counts, [1, 1, 1]);
    const state = await readQueueStateIncludingTerminals(name, dir);
    assert.equal(state.claimed.length, 0);
    assert.deepEqual(state.failed.map(item => item.attemptId), [queued.attemptId]);
    assert.equal(runRegistry.get(queued.runId), undefined);
    assert.equal(close.mock.calls.length, 1);
    assert.deepEqual(signals.map(signal => process.listeners(signal)), baseline);
  } finally {
    close.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});
