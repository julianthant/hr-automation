import { describe, it, beforeEach, afterEach } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { openControlDb } from "@hr-automation/runtime/control-db";
import { createTaskStore } from "@hr-automation/runtime/task-store";
import { closeStateDbForTests } from "@hr-automation/tracker/state/db";
import { trackEvent, readEntries } from "@hr-automation/tracker/jsonl";
import { buildRetryHandler } from "@hr-automation/operations/control/ops/retry";
import { emitTrackerRow } from "@hr-automation/tracker/jsonl-io";
import {
  resetDaemonSpawnStubs,
  stubDaemonSpawn,
} from "../../_utils/stub-daemon-spawn.js";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "retry-original-"));
});
afterEach(async () => {
  await resetDaemonSpawnStubs();
  closeStateDbForTests(tmp);
  if (tmp && existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
});

describe("retry uses pristine original input (Contract 2)", () => {
  it("re-enqueues with the original input even when later tracker rows carry mutated data", async () => {
    stubDaemonSpawn(tmp, { instanceIdPrefix: "retry" });
    const control = openControlDb({ trackerDir: tmp });
    const taskStore = createTaskStore(control);

    const [enqueued] = taskStore.enqueueTasks({
      workflow: "work-study",
      inputs: [{ emplId: "1234", effectiveDate: "2026-05-01" }],
      deriveItemId: (input) => input.emplId,
      runIds: ["original-run"],
    });

    trackEvent(
      {
        workflow: "work-study",
        timestamp: "2026-05-23T12:00:00.000Z",
        id: "1234",
        runId: "original-run",
        status: "pending",
        data: {
          archetype: "single",
          emplId: "1234",
          effectiveDate: "2026-05-01",
          __name: "Some Person",
          __id: "1234",
          __subject: "Some Person",
          __queueTitle: "Some Person — work-study",
        },
        input: { emplId: "1234", effectiveDate: "2026-05-01" },
      },
      tmp,
    );
    trackEvent(
      {
        workflow: "work-study",
        timestamp: "2026-05-23T12:00:30.000Z",
        id: "1234",
        runId: "original-run",
        status: "running",
        step: "transaction",
        data: {
          archetype: "single",
          emplId: "1234",
          lookedUpEid: "00000099",
          effectiveDate: "2026-05-01",
          __name: "Some Person",
          __id: "1234",
          __subject: "Some Person",
          __queueTitle: "Some Person — work-study",
        },
      },
      tmp,
    );
    trackEvent(
      {
        workflow: "work-study",
        timestamp: "2026-05-23T12:01:00.000Z",
        id: "1234",
        runId: "original-run",
        status: "failed",
        step: "transaction:failed",
        data: {
          archetype: "single",
          emplId: "1234",
          lookedUpEid: "00000099",
          name: "Some Person",
          effectiveDate: "2026-05-01",
          __name: "Some Person",
          __id: "1234",
          __subject: "Some Person",
          __queueTitle: "Some Person — work-study",
        },
        error: "submit timeout",
      },
      tmp,
    );

    taskStore.claimNextTask({ workflow: "work-study", workerId: "w1" });
    taskStore.markTaskFailed({
      taskId: enqueued.taskId,
      attemptId: enqueued.attemptId,
      error: "submit timeout",
    });

    const result = await buildRetryHandler(tmp)({
      workflow: "work-study",
      id: "1234",
      runId: "original-run",
    });
    assert.equal(result.ok, true);

    const pendingRows = readEntries("work-study", tmp).filter((e) => e.status === "pending");
    const newPending = pendingRows[pendingRows.length - 1];
    assert.ok(newPending, "expected a new pending row after retry");
    assert.notEqual(newPending.runId, "original-run", "retry must use a fresh runId");
    assert.deepEqual(
      newPending.input,
      { emplId: "1234", effectiveDate: "2026-05-01" },
      "retry pending row carries pristine input — no leaked lookedUpEid / name",
    );

    assert.equal(newPending.data?.__retriedFrom, "original-run");

    assert.equal(newPending.data?.__name, "Some Person", "preserve __name on retry pending row");
    assert.equal(newPending.data?.__id, "1234", "preserve __id on retry pending row");
    assert.equal(newPending.data?.__subject, "Some Person", "preserve __subject on retry pending row");
    assert.equal(
      newPending.data?.__queueTitle,
      "Some Person — work-study",
      "preserve __queueTitle on retry pending row",
    );

    const reread = taskStore.getTask(enqueued.taskId);
    assert.deepEqual(reread?.input, { emplId: "1234", effectiveDate: "2026-05-01" });

    const originalAfterRetry = taskStore.findOriginalInputForRunId(newPending.runId!);
    assert.deepEqual(originalAfterRetry, { emplId: "1234", effectiveDate: "2026-05-01" });
  });

  it("starts a daemon when retry requeues a failed task and no daemon is alive", async () => {
    const control = openControlDb({ trackerDir: tmp });
    const taskStore = createTaskStore(control);

    const [enqueued] = taskStore.enqueueTasks({
      workflow: "work-study",
      inputs: [{ emplId: "9876", effectiveDate: "2026-05-03" }],
      deriveItemId: (input) => input.emplId,
      runIds: ["failed-run-no-daemon"],
    });

    taskStore.claimNextTask({ workflow: "work-study", workerId: "w1" });
    taskStore.markTaskFailed({
      taskId: enqueued.taskId,
      attemptId: enqueued.attemptId,
      error: "transient failure",
    });

    emitTrackerRow(
      {
        workflow: "work-study",
        timestamp: new Date().toISOString(),
        id: "9876",
        runId: "failed-run-no-daemon",
        status: "failed",
        data: { archetype: "single", emplId: "9876" },
      },
      tmp,
    );

    const { getSpawnCalls } = stubDaemonSpawn(tmp, { instanceIdPrefix: "retry" });

    const result = await buildRetryHandler(tmp)({
      workflow: "work-study",
      id: "9876",
      runId: "failed-run-no-daemon",
    });

    assert.equal(result.ok, true);
    assert.equal(getSpawnCalls(), 1, "retry must spawn one daemon when none is alive");
  });

  it("returns a structured error when both original and current task inputs are missing", async () => {
    const control = openControlDb({ trackerDir: tmp });
    const taskStore = createTaskStore(control);

    const [enqueued] = taskStore.enqueueTasks({
      workflow: "work-study",
      inputs: [{ emplId: "5678", effectiveDate: "2026-05-02" }],
      deriveItemId: (input) => input.emplId,
      runIds: ["corrupt-run"],
    });

    taskStore.claimNextTask({ workflow: "work-study", workerId: "w1" });
    taskStore.markTaskFailed({
      taskId: enqueued.taskId,
      attemptId: enqueued.attemptId,
      error: "submit timeout",
    });

    control.db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE tasks_corrupt AS SELECT * FROM tasks;
      DROP TABLE tasks;
      ALTER TABLE tasks_corrupt RENAME TO tasks;
    `);
    control.db.prepare(`
      UPDATE tasks
      SET original_input_json = NULL,
          input_json = NULL
      WHERE id = @taskId
    `).run({ taskId: enqueued.taskId });

    const result = await buildRetryHandler(tmp)({
      workflow: "work-study",
      id: "5678",
      runId: "corrupt-run",
    });

    assert.equal(result.ok, false);
    assert.match(result.error, /no original_input_json AND no current input_json/);
  });
});
