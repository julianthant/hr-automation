import { attemptSqlControlState, taskSqlControlState, upsertAttempt, upsertDependency, upsertTask } from "./writes.js";
export { getTaskByTrackerIdentity, getDependencySummary, getDependencySummaryByParentRunId, listPendingDependencies, type PendingTaskDependency } from "./queries.js";

import { openDatabase, transaction, type Database } from "@hr-automation/platform/sqlite";

import { openStateDb, runMigrations } from "../state/db.js";
import type {
  TaskAttemptStatus,
  TaskDependencyFailurePolicy,
  TaskDependencyKind,
  TaskDependencyStatus,
  TaskKind,
  TaskStatus,
} from "@hr-automation/contracts/tasks";

export interface TaskStore {
  db: Database;
}

export interface TrackerIdentity {
  workflow: string;
  itemId: string;
  runId?: string;
}

export interface CreateParentTaskInput extends TrackerIdentity {
  taskKind: TaskKind;
  status: TaskStatus;
  data: Record<string, unknown>;
}

export interface CreateChildDependencyInput extends TrackerIdentity {
  taskKind: TaskKind;
  status: TaskStatus;
  dependencyKind: TaskDependencyKind;
  failurePolicy: TaskDependencyFailurePolicy;
  metadata: Record<string, unknown>;
}

export function openTaskStore(trackerDir?: string): TaskStore {
  return { db: openStateDb(trackerDir) };
}

export function openTaskStoreForTests(dbPath: string): TaskStore {
  const db = openDatabase(dbPath);
  runMigrations(db);
  return { db };
}

export function createTaskDependencyBatch(
  store: TaskStore,
  input: {
    parent: CreateParentTaskInput;
    children: CreateChildDependencyInput[];
    now?: string;
  },
): {
  parentTaskId: string;
  children: Array<{ taskId: string; attemptId: string; itemId: string; runId: string }>;
  dependencies: Array<{ id: string; childTaskId: string }>;
} {
  const now = input.now ?? new Date().toISOString();
  return transaction(store.db, () => {
    const parentTaskId = upsertTask(store, input.parent, now);
    const children = input.children.map((child) => {
      const childTaskId = upsertTask(store, { ...child, parentTaskId, data: {} }, now);
      const attemptId = upsertAttempt(store, {
        taskId: childTaskId,
        attemptNo: 1,
        runId: child.runId ?? "",
        trackerWorkflow: child.workflow,
        trackerItemId: child.itemId,
        status: child.status === "queued" ? "queued" : "running",
        data: {},
        now,
      });
      const dependencyId = upsertDependency(store, {
        parentTaskId,
        childTaskId,
        kind: child.dependencyKind,
        status: "pending",
        failurePolicy: child.failurePolicy,
        metadata: child.metadata,
        now,
      });
      return {
        taskId: childTaskId,
        attemptId,
        dependencyId,
        itemId: child.itemId,
        runId: child.runId ?? "",
      };
    });
    return {
      parentTaskId,
      children,
      dependencies: children.map((child) => ({ id: child.dependencyId, childTaskId: child.taskId })),
    };
  });
}

export function createOcrEidLookupDependencyBatch(input: {
  trackerDir?: string;
  parent: { workflow: "ocr"; itemId: string; runId: string; formType: string };
  children: Array<{
    workflow: "person-lookup";
    itemId: string;
    runId: string;
    recordIndex: number;
    lookupKind: "name" | "verify" | "verify-only";
    formType: string;
  }>;
  now?: string;
}): ReturnType<typeof createTaskDependencyBatch> {
  return createTaskDependencyBatch(openTaskStore(input.trackerDir), {
    parent: {
      workflow: input.parent.workflow,
      itemId: input.parent.itemId,
      runId: input.parent.runId,
      taskKind: "ocr",
      status: "waiting_on_children",
      data: { formType: input.parent.formType },
    },
    children: input.children.map((child) => ({
      workflow: child.workflow,
      itemId: child.itemId,
      runId: child.runId,
      taskKind: "workflow_item",
      status: "queued",
      dependencyKind: "ocr-eid-lookup",
      failurePolicy: "record_unresolved",
      metadata: {
        recordIndex: child.recordIndex,
        lookupKind: child.lookupKind,
        formType: child.formType,
      },
    })),
    now: input.now,
  });
}

export function createOcrActiveCheckDependencyBatch(input: {
  trackerDir?: string;
  parent: { workflow: "ocr"; itemId: string; runId: string; formType: string };
  children: Array<{
    workflow: "active-check";
    itemId: string;
    runId: string;
    recordIndex: number;
    lookupKind: "verify" | "verify-only";
    formType: string;
  }>;
  now?: string;
}): ReturnType<typeof createTaskDependencyBatch> {
  return createTaskDependencyBatch(openTaskStore(input.trackerDir), {
    parent: {
      workflow: input.parent.workflow,
      itemId: input.parent.itemId,
      runId: input.parent.runId,
      taskKind: "ocr",
      status: "waiting_on_children",
      data: { formType: input.parent.formType },
    },
    children: input.children.map((child) => ({
      workflow: child.workflow,
      itemId: child.itemId,
      runId: child.runId,
      taskKind: "workflow_item",
      status: "queued",
      dependencyKind: "ocr-active-check",
      failurePolicy: "record_unresolved",
      metadata: {
        recordIndex: child.recordIndex,
        lookupKind: child.lookupKind,
        formType: child.formType,
      },
    })),
    now: input.now,
  });
}

export function markDependencyTerminal(
  store: TaskStore,
  input: {
    dependencyId: string;
    status: Exclude<TaskDependencyStatus, "pending">;
    result: Record<string, unknown>;
    now?: string;
  },
): void {
  const now = input.now ?? new Date().toISOString();
  store.db.prepare(`
    UPDATE task_dependencies
    SET status = @status,
        result_json = @resultJson,
        updated_at = @now,
        terminal_at = COALESCE(terminal_at, @now)
    WHERE id = @dependencyId
  `).run({
    dependencyId: input.dependencyId,
    status: input.status,
    resultJson: JSON.stringify(input.result),
    now,
  });
}

export function updateTaskStatus(
  store: TaskStore,
  input: { taskId: string; status: TaskStatus; now?: string },
): void {
  const now = input.now ?? new Date().toISOString();
  const controlState = taskSqlControlState(input.status);
  store.db.prepare(`
    UPDATE tasks
    SET control_state = @controlState,
        updated_at = @now,
        terminal_at = CASE
          WHEN @controlState IN ('done', 'failed', 'cancelled') THEN COALESCE(terminal_at, @now)
          ELSE terminal_at
        END
    WHERE id = @taskId
  `).run({ taskId: input.taskId, controlState, now });
}

export function cancelQueuedChildTasksForParentRun(
  store: TaskStore,
  input: { parentRunId: string; reason?: string; now?: string },
): number {
  if (!input.parentRunId) return 0;
  const now = input.now ?? new Date().toISOString();
  const reason = input.reason ?? "Cancelled by user";
  let cancelled = 0;
  transaction(store.db, () => {

    const rows = store.db.prepare(`
      SELECT id
      FROM tasks
      WHERE parent_run_id = @parentRunId
        AND control_state IN (
          'queued', 'waiting_dependencies', 'blocked',
          'claimed', 'running', 'cancel_requested', 'cancelling'
        )
    `).all({ parentRunId: input.parentRunId }) as Array<{ id: string }>;
    for (const { id: taskId } of rows) {
      store.db.prepare(`
        UPDATE tasks
        SET control_state = 'cancelled',
            terminal_error = @reason,
            terminal_at = COALESCE(terminal_at, @now),
            updated_at = @now
        WHERE id = @taskId
      `).run({ taskId, reason, now });
      store.db.prepare(`
        UPDATE task_attempts
        SET control_state = 'cancelled',
            terminal_at = COALESCE(terminal_at, @now),
            updated_at = @now
        WHERE task_id = @taskId
          AND control_state NOT IN ('done', 'failed', 'cancelled')
      `).run({ taskId, now });
      store.db.prepare(`
        UPDATE task_dependencies
        SET status = 'cancelled',
            updated_at = @now,
            terminal_at = COALESCE(terminal_at, @now)
        WHERE child_task_id = @taskId AND status = 'pending'
      `).run({ taskId, now });
      cancelled++;
    }
  });
  return cancelled;
}

export function updateAttemptStatus(
  store: TaskStore,
  input: { attemptId?: string; taskId?: string; runId?: string; status: TaskAttemptStatus; now?: string },
): void {
  const now = input.now ?? new Date().toISOString();
  const controlState = attemptSqlControlState(input.status);
  store.db.prepare(`
    UPDATE task_attempts
    SET control_state = @controlState,
        updated_at = @now,
        terminal_at = CASE
          WHEN @controlState IN ('done', 'failed', 'cancelled') THEN COALESCE(terminal_at, @now)
          ELSE terminal_at
        END
    WHERE (@attemptId IS NOT NULL AND id = @attemptId)
       OR (@attemptId IS NULL AND @taskId IS NOT NULL AND task_id = @taskId AND run_id = @runId)
  `).run({
    attemptId: input.attemptId ?? null,
    taskId: input.taskId ?? null,
    runId: input.runId ?? null,
    controlState,
    now,
  });
}

export function allDependenciesTerminal(store: TaskStore, parentTaskId: string): boolean {
  const row = store.db.prepare(`
    SELECT COUNT(*) AS n
    FROM task_dependencies
    WHERE parent_task_id = @parentTaskId AND status = 'pending'
  `).get({ parentTaskId }) as { n: number };
  return row.n === 0;
}
