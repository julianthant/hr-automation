import { daemonsDir } from "@hr-automation/tracker/paths";

import { appendFileSync, mkdirSync } from "fs";
import { appendLogEntry } from "@hr-automation/tracker/jsonl";
import { findLatestEntryForPredicate } from "@hr-automation/tracker/find-latest-entry";
import { emitItemCancelled } from "@hr-automation/tracker/session-events";
import {
} from "../daemon/registry.js";
import { queueFilePath } from "../daemon/queue.js";
import type { QueueEvent } from "@hr-automation/contracts/daemon";
import { openControlDb } from "../control-db.js";
import { createTaskStore, type ControlTaskStore, type TaskRow } from "../task-store/index.js";
import { createWorkerStore, type ControlWorkerStore } from "../daemon/worker-store.js";
import type { Database } from "@hr-automation/platform/sqlite";
import { emitInheritedRow } from "@hr-automation/tracker/emit-inherited";

export const DASHBOARD_CANCEL_ERROR = "cancelled by user from dashboard";

export function openControlStores(dir: string): {
  taskStore: ControlTaskStore;
  workerStore: ControlWorkerStore;
} {
  const control = openControlDb({ trackerDir: dir });
  return {
    taskStore: createTaskStore(control),
    workerStore: createWorkerStore(control),
  };
}

export function resolveControlTask(
  taskStore: ControlTaskStore,
  workflow: string,
  id: string,
  runId?: string,
): TaskRow | null {
  const task = runId
    ? taskStore.getTaskByRunId(runId)
    : taskStore.findTaskByIdentity({ workflow, itemId: id });
  if (!task) return null;
  if (task.workflow !== workflow || task.itemId !== id) return null;
  return task;
}

export function appendQueueAudit(workflow: string, event: QueueEvent, dir: string): void {
  mkdirSync(daemonsDir(dir), { recursive: true });
  appendFileSync(queueFilePath(workflow, dir), JSON.stringify(event) + "\n");
}

export function appendQueueFailedAudit(
  workflow: string,
  id: string,
  runId: string | undefined,
  error: string,
  dir: string,
): void {
  appendQueueAudit(
    workflow,
    {
      type: "failed",
      id,
      failedAt: new Date().toISOString(),
      runId: runId ?? "",
      error,
    },
    dir,
  );
}

export function appendQueueEnqueueAudit(
  workflow: string,
  id: string,
  input: unknown,
  runId: string,
  dir: string,
): void {
  appendQueueAudit(
    workflow,
    {
      type: "enqueue",
      id,
      workflow,
      input,
      enqueuedAt: new Date().toISOString(),
      enqueuedBy: "dashboard",
      runId,
    },
    dir,
  );
}

function resolveInstanceForRunId(workflow: string, runId: string, dir: string): string | null {
  const entry = findLatestEntryForPredicate({
    workflow,
    trackerDir: dir,
    lookbackDays: 2,
    predicate: (e) => e.runId === runId && typeof e.data?.instance === "string",
  });
  const instance = entry?.data?.instance;
  return typeof instance === "string" ? instance : null;
}

export function emitDashboardCancelTrackerRow(
  workflow: string,
  id: string,
  runId: string | undefined,
  dir: string,
  db?: Database,
): void {
  const ts = new Date().toISOString();
  emitInheritedRow({
    workflow,
    trackerDir: dir,
    id,
    runId,
    status: "failed",
    step: "cancelled",
    error: DASHBOARD_CANCEL_ERROR,
    ...(db ? { db } : {}),
  });
  let emittedEvent = false;
  if (runId) {
    const instance = resolveInstanceForRunId(workflow, runId, dir);
    if (instance) {
      emitItemCancelled(instance, id, DASHBOARD_CANCEL_ERROR, dir, runId);
      emittedEvent = true;
    }
  }
  if (!emittedEvent) {
    appendLogEntry(
      {
        workflow,
        itemId: id,
        runId,
        level: "warn",
        message: `Dashboard cancellation: ${DASHBOARD_CANCEL_ERROR}`,
        ts,
      },
      dir,
    );
  }
}

export function emitDashboardCancelRequestedLog(
  workflow: string,
  id: string,
  runId: string,
  dir: string,
): void {
  const reason = "Cancellation requested by dashboard; waiting for the worker to stop this run.";
  const instance = resolveInstanceForRunId(workflow, runId, dir);
  if (instance) {
    emitItemCancelled(instance, id, reason, dir, runId);
    return;
  }
  appendLogEntry(
    {
      workflow,
      itemId: id,
      runId,
      level: "warn",
      message: reason,
      ts: new Date().toISOString(),
    },
    dir,
  );
}

export function currentAttemptWorker(
  taskStore: ControlTaskStore,
  workerStore: ControlWorkerStore,
  task: TaskRow,
): { workerId?: string; attemptId?: string } {
  const attemptId = task.currentAttemptId;
  const attempt = attemptId ? taskStore.getAttempt(attemptId) : null;
  const owner = workerStore.findWorkerOwnerByTask({
    taskId: task.taskId,
    ...(attemptId ? { attemptId } : {}),
  });
  return {
    workerId: task.claimedByWorkerId ?? attempt?.workerId ?? owner?.workerId,
    ...(attemptId ? { attemptId } : {}),
  };
}
