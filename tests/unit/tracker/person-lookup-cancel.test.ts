import { parseTrackerRow } from "../../_utils/observed-events.js";
import { describe, it, beforeEach, afterEach } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { readLogEntries } from "@hr-automation/tracker/jsonl";
import { rowsDir } from "@hr-automation/tracker/paths";
import { emitTrackerRow } from "@hr-automation/tracker/jsonl-io";
import { openControlDb } from "@hr-automation/runtime/control-db";
import { createTaskStore } from "@hr-automation/runtime/task-store";
import { createWorkerStore } from "@hr-automation/runtime/daemon/worker-store";
import { buildCancelQueuedHandler, buildCancelRunningHandler } from "@hr-automation/runtime/control/cancel";
import { queueFilePath } from "@hr-automation/runtime/daemon/queue";
import {
  workflowNameFromInstance,
  INSTANCE_LABELS,
} from "@hr-automation/tracker/session-events";
import type { QueueEvent } from "@hr-automation/contracts/daemon";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "pl-cancel-"));
});
afterEach(() => {
  if (tmp && existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
});

describe("Test A: workflowNameFromInstance — person-lookup label resolution", () => {
  it("resolves 'Person Lookup N' to 'person-lookup'", () => {
    assert.equal(workflowNameFromInstance("Person Lookup 1"), "person-lookup");
    assert.equal(workflowNameFromInstance("Person Lookup 2"), "person-lookup");
    assert.equal(workflowNameFromInstance("Person Lookup 10"), "person-lookup");
  });

  it("INSTANCE_LABELS has 'person-lookup' → 'Person Lookup' mapping", () => {
    assert.equal(INSTANCE_LABELS["person-lookup"], "Person Lookup");
  });

  it("does NOT resolve an unrelated workflow instance as person-lookup", () => {
    assert.notEqual(workflowNameFromInstance("EID Lookup 1"), "person-lookup");
    assert.notEqual(workflowNameFromInstance("Separation 1"), "person-lookup");
    assert.notEqual(workflowNameFromInstance("Onboarding 1"), "person-lookup");
  });

  it("returns null for an unrecognized instance name", () => {
    assert.equal(workflowNameFromInstance("Unknown Workflow 1"), null);
    assert.equal(workflowNameFromInstance("Active 1"), null);
    assert.equal(workflowNameFromInstance("Check 1"), null);
  });
});

describe("Test B: daemon-stop filtering selects person-lookup instances only", () => {
  it("workflowNameFromInstance filters correctly for person-lookup vs other workflows", () => {
    const instances = [
      { workflowInstance: "Person Lookup 1", expected: true },
      { workflowInstance: "Person Lookup 2", expected: true },
      { workflowInstance: "Separation 1", expected: false },
      { workflowInstance: "EID Lookup 1", expected: false },
      { workflowInstance: "Onboarding 1", expected: false },
      { workflowInstance: "Work Study 1", expected: false },
      { workflowInstance: "Oath Upload 1", expected: false },
    ];

    const workflow = "person-lookup";
    for (const { workflowInstance, expected } of instances) {
      const resolved = workflowNameFromInstance(workflowInstance);
      const selected = resolved === workflow;
      assert.equal(
        selected,
        expected,
        `Expected workflowInstance="${workflowInstance}" to be ${expected ? "selected" : "excluded"} ` +
          `for workflow="${workflow}" but workflowNameFromInstance returned "${resolved}"`,
      );
    }
  });

  it("person-lookup instances are not selected for other workflow stop commands", () => {
    const personLookupInstances = ["Person Lookup 1", "Person Lookup 2"];
    const otherWorkflows = ["separations", "eid-lookup", "onboarding", "work-study", "oath-upload"];

    for (const instance of personLookupInstances) {
      const resolved = workflowNameFromInstance(instance);
      for (const otherWorkflow of otherWorkflows) {
        assert.notEqual(
          resolved,
          otherWorkflow,
          `Person Lookup instance "${instance}" should not be targeted by ${otherWorkflow} stop`,
        );
      }
    }
  });
});

describe("Test C: buildCancelQueuedHandler writes cancel_task command for person-lookup", () => {
  it("cancels a queued person-lookup SQLite task and writes a completed cancel_task command", async () => {
    const control = openControlDb({ trackerDir: tmp });
    const taskStore = createTaskStore(control);
    const workerStore = createWorkerStore(control);
    const [enqueued] = taskStore.enqueueTasks({
      workflow: "person-lookup",
      inputs: [{ name: "Doe, John" }],
      deriveItemId: (input) => input.name,
      runIds: ["pl-run-queued"],
    });

    emitTrackerRow(
      {
        workflow: "person-lookup",
        timestamp: new Date().toISOString(),
        id: "Doe, John",
        runId: "pl-run-queued",
        status: "pending",
        data: { archetype: "single", name: "Doe, John" },
      },
      tmp,
    );

    const result = await buildCancelQueuedHandler(tmp)({
      workflow: "person-lookup",
      id: "Doe, John",
      runId: "pl-run-queued",
    });

    assert.equal(result.ok, true, `Expected ok=true but got: ${JSON.stringify(result)}`);
    assert.equal(taskStore.getTask(enqueued.taskId)?.state, "cancelled");
    assert.equal(taskStore.getAttempt(enqueued.attemptId)?.state, "cancelled");
    const commands = workerStore.db
      .prepare("SELECT * FROM worker_commands WHERE workflow = 'person-lookup'")
      .all() as Array<{ command_type: string; state: string; target_task_id: string }>;
    assert.equal(commands.length, 1, "Expected exactly one worker command for person-lookup cancel");
    assert.equal(commands[0].command_type, "cancel_task");
    assert.equal(commands[0].state, "completed");
    assert.equal(commands[0].target_task_id, enqueued.taskId);
    workerStore.close();
    taskStore.close();
  });

  it("returns 409 when person-lookup task is already running (claimed)", async () => {
    const control = openControlDb({ trackerDir: tmp });
    const taskStore = createTaskStore(control);
    const [enqueued] = taskStore.enqueueTasks({
      workflow: "person-lookup",
      inputs: [{ name: "Garcia, Maria" }],
      deriveItemId: (input) => input.name,
      runIds: ["pl-run-running"],
    });
    taskStore.claimNextTask({ workflow: "person-lookup", workerId: "pl-worker-1" });
    taskStore.markTaskRunning({
      taskId: enqueued.taskId,
      attemptId: enqueued.attemptId,
      workerId: "pl-worker-1",
    });

    const result = await buildCancelQueuedHandler(tmp)({
      workflow: "person-lookup",
      id: "Garcia, Maria",
      runId: "pl-run-running",
    });

    assert.equal(result.ok, false);
    assert.equal((result as { status?: number }).status, 409);
    taskStore.close();
  });
});

describe("Test D: cancel queued person-lookup writes tracker row + JSONL log line", () => {
  it("writes a tracker failed/step:cancelled row AND a JSONL log line on queue cancel (SQLite path)", async () => {
    const control = openControlDb({ trackerDir: tmp });
    const taskStore = createTaskStore(control);
    const workerStore = createWorkerStore(control);
    taskStore.enqueueTasks({
      workflow: "person-lookup",
      inputs: [{ name: "Smith, Jane" }],
      deriveItemId: (input) => input.name,
      runIds: ["pl-run-D"],
    });

    emitTrackerRow(
      {
        workflow: "person-lookup",
        timestamp: new Date().toISOString(),
        id: "Smith, Jane",
        runId: "pl-run-D",
        status: "pending",
        data: { archetype: "single", name: "Smith, Jane" },
      },
      tmp,
    );

    const result = await buildCancelQueuedHandler(tmp)({
      workflow: "person-lookup",
      id: "Smith, Jane",
      runId: "pl-run-D",
    });

    assert.equal(result.ok, true);

    const trackerFile = readdirSync(rowsDir(tmp)).find((file) =>
      /^person-lookup-\d{4}-\d{2}-\d{2}\.jsonl$/.test(file),
    );
    assert.ok(
      trackerFile,
      `Expected a person-lookup tracker file but found: [${readdirSync(rowsDir(tmp)).join(", ")}]`,
    );
    const trackerContent = readFileSync(join(rowsDir(tmp), trackerFile), "utf8");
    const trackerEntries = trackerContent
      .trim()
      .split("\n")
      .filter(Boolean)
      .map(parseTrackerRow);
    const cancelledEntry = trackerEntries.find(
      (e: { runId?: string; status?: string; step?: string }) =>
        e.runId === "pl-run-D" && e.status === "failed",
    );
    assert.ok(cancelledEntry, "Expected a failed tracker entry for person-lookup runId=pl-run-D");
    assert.equal(
      cancelledEntry.step,
      "cancelled",
      `Expected step="cancelled" but got step="${cancelledEntry.step}"`,
    );
    assert.match(
      cancelledEntry.error ?? "",
      /cancelled by user from dashboard/,
      "Expected error to mention 'cancelled by user from dashboard'",
    );

    const logs = readLogEntries("person-lookup", "Smith, Jane", tmp);
    assert.ok(logs.length >= 1, `Expected at least one log entry but got ${logs.length}`);
    const cancelLog = logs.find(
      (l) => l.runId === "pl-run-D",
    );
    assert.ok(cancelLog, "Expected a log entry for runId=pl-run-D");
    assert.match(
      cancelLog.message,
      /cancelled by user from dashboard/,
      `Expected log message to mention 'cancelled by user from dashboard' but got: "${cancelLog.message}"`,
    );

    workerStore.close();
    taskStore.close();
  });

  it("returns 404 cancel-queued when queue audit JSONL exists but SQLite has no task row", async () => {
    const path = queueFilePath("person-lookup", tmp);
    mkdirSync(join(tmp, "daemons"), { recursive: true });
    const enqueueEv: QueueEvent = {
      type: "enqueue",
      id: "Chen, Alice",
      workflow: "person-lookup",
      input: { name: "Chen, Alice" },
      enqueuedAt: "2026-05-06T10:00:00.000Z",
      enqueuedBy: "test",
      runId: "pl-jsonl-run",
    };
    writeFileSync(path, JSON.stringify(enqueueEv) + "\n");

    const result = await buildCancelQueuedHandler(tmp)({
      workflow: "person-lookup",
      id: "Chen, Alice",
      runId: "pl-jsonl-run",
    });

    assert.equal(result.ok, false);
    assert.equal(result.status, 404);
    const queueContent = readFileSync(path, "utf8");
    assert.ok(
      !queueContent.includes('"type":"failed"'),
      "SQLite-only cancel must not mutate the append-only audit file",
    );
  });
});

describe("buildCancelRunningHandler for person-lookup tasks", () => {
  it("queues cancel_task for the owning worker when person-lookup task is running", async () => {
    const control = openControlDb({ trackerDir: tmp });
    const taskStore = createTaskStore(control);
    const workerStore = createWorkerStore(control);
    workerStore.registerWorker({
      workerId: "pl-pool-worker-1",
      workflow: "person-lookup",
      kind: "daemon",
      pid: 22222,
      hostname: "test-host",
      phase: "processing",
    });
    const [enqueued] = taskStore.enqueueTasks({
      workflow: "person-lookup",
      inputs: [{ name: "Lee, Kevin" }],
      deriveItemId: (input) => input.name,
      runIds: ["pl-run-cancel-running"],
    });
    taskStore.claimNextTask({ workflow: "person-lookup", workerId: "pl-pool-worker-1" });
    taskStore.markTaskRunning({
      taskId: enqueued.taskId,
      attemptId: enqueued.attemptId,
      workerId: "pl-pool-worker-1",
    });

    const result = await buildCancelRunningHandler(tmp)({
      workflow: "person-lookup",
      id: "Lee, Kevin",
      runId: "pl-run-cancel-running",
    });

    assert.equal(result.ok, true);
    assert.equal(result.mode, "worker-command");
    assert.equal(taskStore.getTask(enqueued.taskId)?.state, "cancel_requested");
    const command = workerStore.getCommand(result.commandId);
    assert.equal(command?.commandType, "cancel_task");
    assert.equal(command?.state, "queued");
    assert.equal(command?.targetWorkerId, "pl-pool-worker-1");
    assert.equal(command?.targetTaskId, enqueued.taskId);
    const logs = readLogEntries("person-lookup", "Lee, Kevin", tmp);
    assert.ok(logs.length >= 1, `Expected at least one log entry but got ${logs.length}`);
    assert.match(logs[0].message, /Cancellation requested by dashboard/);
    workerStore.close();
    taskStore.close();
  });
});
