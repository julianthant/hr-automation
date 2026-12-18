import { test, describe } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { defineWorkflow } from "@hr-automation/workflows/registration";
import { runOneItem } from "@hr-automation/runtime/kernel/workflow";
import { Session } from "@hr-automation/browser/session";
import { readEntries } from "@hr-automation/tracker/jsonl";
import { closeStateDbForTests } from "@hr-automation/tracker/state/db";
import { openControlDb } from "@hr-automation/runtime/control-db";
import { createTaskStore } from "@hr-automation/runtime/task-store";
import { emitTrackerRow } from "@hr-automation/tracker/jsonl-io";

interface RetryInput {
  emplId: string;
  shouldFail?: boolean;
}

const retryTestWorkflow = defineWorkflow({
  name: "int-retry-test",
  label: "Integration Retry Test",
  archetype: "single",
  systems: [],
  authSteps: false,
  steps: ["lookup", "submit"] as const,
  schema: z.object({
    emplId: z.string(),
    shouldFail: z.boolean().optional(),
  }),
  detailFields: [{ key: "emplId", label: "EID" }],
  getName: (d) => d.emplId ?? "",
  getId: (d) => d.emplId ?? "",
  handler: async (ctx, input) => {
    await ctx.step("lookup", async () => {
      ctx.updateData({ emplId: input.emplId, lookedUpEid: "ENRICHED-" + input.emplId });
    });
    await ctx.step("submit", async () => {
      if (input.shouldFail) {
        throw new Error("submit failed — simulated transient error");
      }
      ctx.updateData({ submitted: "true" });
    });
  },
});

function makeSession() {
  return Session.forTesting({
    systems: [],
    browsers: new Map(),
    readyPromises: new Map(),
  });
}

describe("retry replays pristine original input (Contract 2) via real runOneItem", () => {
  test("failed run then retry-from-original both coexist in JSONL with correct status + input", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "retry-int-"));
    t.onTestFinished(() => {
      closeStateDbForTests(dir);
      rmSync(dir, { recursive: true, force: true });
    });

    const itemId = "retry-eid-001";
    const originalInput: RetryInput = { emplId: itemId };
    const failingInput: RetryInput = { ...originalInput, shouldFail: true };

    const failRunId = randomUUID();
    const retryRunId = randomUUID();

    const session = makeSession();
    (session as unknown as { captureAll: () => Promise<unknown[]> }).captureAll = async () => [];

    const failResult = await runOneItem({
      wf: retryTestWorkflow,
      session,
      item: failingInput,
      itemId,
      runId: failRunId,
      trackerDir: dir,
      callerPreEmits: false,
    });

    assert.equal(
      failResult.ok,
      false,
      `first run should fail; got: ${JSON.stringify(failResult)}`,
    );

    const retryResult = await runOneItem({
      wf: retryTestWorkflow,
      session: makeSession(),
      item: originalInput,
      itemId,
      runId: retryRunId,
      trackerDir: dir,
      callerPreEmits: false,
    });

    assert.equal(
      retryResult.ok,
      true,
      `retry run should succeed; got: ${JSON.stringify(retryResult)}`,
    );

    const allRows = readEntries("int-retry-test", dir);

    const failRows = allRows.filter((r) => r.runId === failRunId);
    const retryRows = allRows.filter((r) => r.runId === retryRunId);

    assert.ok(
      failRows.find((r) => r.status === "pending"),
      "failed run must have a pending row",
    );
    const failedRow = failRows.find((r) => r.status === "failed");
    assert.ok(failedRow, "failed run must have a failed row");

    assert.ok(
      retryRows.find((r) => r.status === "pending"),
      "retry run must have a pending row",
    );
    const retryDone = retryRows.find((r) => r.status === "done");
    assert.ok(retryDone, "retry run must have a done row");

    assert.equal(
      retryDone.data?.submitted,
      "true",
      "retry done row must have submitted=true",
    );

    const retryPending = retryRows.find((r) => r.status === "pending");
    assert.ok(retryPending, "retry pending row must exist");
    assert.deepEqual(
      retryPending.input,
      originalInput,
      `retry pending row must carry pristine input — not accumulated data from failed run; got: ${JSON.stringify(retryPending.input)}`,
    );

    assert.equal(
      (retryPending.input as Record<string, unknown>)?.shouldFail,
      undefined,
      "retry input must not carry shouldFail from the failing run's input",
    );
  });

  test("SQLite original_input_json preserves pristine input across retry cycle", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "retry-sqlite-"));
    t.onTestFinished(() => {
      closeStateDbForTests(dir);
      rmSync(dir, { recursive: true, force: true });
    });

    const control = openControlDb({ trackerDir: dir });
    const taskStore = createTaskStore(control);

    const emplId = "sqlite-retry-001";
    const pristineInput = { emplId, shouldFail: false };

    const [enqueued] = taskStore.enqueueTasks({
      workflow: "int-retry-test",
      inputs: [pristineInput],
      deriveItemId: (input) => input.emplId,
      runIds: ["first-run-sqlite"],
    });

    emitTrackerRow(
      {
        workflow: "int-retry-test",
        timestamp: new Date().toISOString(),
        id: emplId,
        runId: "first-run-sqlite",
        status: "pending",
        data: {
          archetype: "single",
          emplId,
          __name: emplId,
          __id: emplId,
        },
        input: pristineInput,
      },
      dir,
    );

    emitTrackerRow(
      {
        workflow: "int-retry-test",
        timestamp: new Date().toISOString(),
        id: emplId,
        runId: "first-run-sqlite",
        status: "running",
        step: "lookup",
        data: {
          archetype: "single",
          emplId,
          lookedUpEid: "ENRICHED-" + emplId,
        },
      },
      dir,
    );

    emitTrackerRow(
      {
        workflow: "int-retry-test",
        timestamp: new Date().toISOString(),
        id: emplId,
        runId: "first-run-sqlite",
        status: "failed",
        step: "submit",
        data: {
          archetype: "single",
          emplId,
          lookedUpEid: "ENRICHED-" + emplId,
        },
        error: "submit failed",
      },
      dir,
    );

    taskStore.claimNextTask({ workflow: "int-retry-test", workerId: "w1" });
    taskStore.markTaskFailed({
      taskId: enqueued.taskId,
      attemptId: enqueued.attemptId,
      error: "submit failed",
    });

    const task = taskStore.getTask(enqueued.taskId);
    assert.ok(task, "task must exist in SQLite");

    const originalInput = taskStore.findOriginalInputForRunId("first-run-sqlite");
    assert.deepEqual(
      originalInput,
      pristineInput,
      `original_input_json must match pristine input; got: ${JSON.stringify(originalInput)}`,
    );

    const retryRunId = randomUUID();
    const session = Session.forTesting({ systems: [], browsers: new Map(), readyPromises: new Map() });
    (session as unknown as { captureAll: () => Promise<unknown[]> }).captureAll = async () => [];

    const retryResult = await runOneItem({
      wf: retryTestWorkflow,
      session,
      item: pristineInput,
      itemId: emplId,
      runId: retryRunId,
      trackerDir: dir,
      callerPreEmits: false,
    });

    assert.equal(retryResult.ok, true, `retry must succeed; got: ${JSON.stringify(retryResult)}`);

    const allRows = readEntries("int-retry-test", dir);
    const retryDone = allRows.find((r) => r.runId === retryRunId && r.status === "done");
    assert.ok(retryDone, "retry done row must exist");

    const retryPending = allRows.find((r) => r.runId === retryRunId && r.status === "pending");
    assert.ok(retryPending, "retry pending row must exist");
    assert.deepEqual(
      retryPending.input,
      pristineInput,
      "retry pending row must carry the pristine original input",
    );
  });

  test("retry input isolation: accumulated tracker data does not bleed into next run", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "retry-isolation-"));
    t.onTestFinished(() => {
      closeStateDbForTests(dir);
      rmSync(dir, { recursive: true, force: true });
    });

    const emplId = "isolate-001";
    const session = Session.forTesting({ systems: [], browsers: new Map(), readyPromises: new Map() });
    (session as unknown as { captureAll: () => Promise<unknown[]> }).captureAll = async () => [];

    await runOneItem({
      wf: retryTestWorkflow,
      session,
      item: { emplId, shouldFail: true } as RetryInput,
      itemId: emplId,
      runId: "iso-run-1",
      trackerDir: dir,
      callerPreEmits: false,
    });

    const session2 = Session.forTesting({ systems: [], browsers: new Map(), readyPromises: new Map() });
    (session2 as unknown as { captureAll: () => Promise<unknown[]> }).captureAll = async () => [];

    const retryResult = await runOneItem({
      wf: retryTestWorkflow,
      session: session2,
      item: { emplId },
      itemId: emplId,
      runId: "iso-run-2",
      trackerDir: dir,
      callerPreEmits: false,
    });

    assert.equal(retryResult.ok, true, "retry must succeed with pristine input");

    const allRows = readEntries("int-retry-test", dir);
    const retryPending = allRows.find((r) => r.runId === "iso-run-2" && r.status === "pending");
    assert.ok(retryPending, "retry pending row must exist");

    assert.equal(
      (retryPending.input as Record<string, unknown>)?.lookedUpEid,
      undefined,
      "retry pending row must NOT carry lookedUpEid leaked from the failed run's accumulated data",
    );
    assert.equal(
      (retryPending.input as Record<string, unknown>)?.shouldFail,
      undefined,
      "retry pending row must NOT carry shouldFail from failed run's input",
    );
  });
});
