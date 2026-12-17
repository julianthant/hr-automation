import { randomUUID } from "node:crypto";
import type { TaskAttemptStatus, TaskDependencyKind, TaskDependencyStatus, TaskDependencyFailurePolicy, TaskStatus } from "@hr-automation/contracts/tasks";
import type { CreateParentTaskInput, TaskStore, TrackerIdentity } from "./store.js";
import type { TaskKind } from "@hr-automation/contracts/tasks";

export function taskSqlControlState(status: TaskStatus): string {
  if (status === "waiting_on_children" || status === "awaiting_child_results") return "waiting_dependencies";
  if (status === "pending") return "queued";
  if (status === "queued") return "queued";
  if (status === "running") return "running";
  if (status === "done") return "done";
  if (status === "failed") return "failed";
  if (status === "cancelled") return "cancelled";
  return "queued";
}

export function attemptSqlControlState(status: TaskAttemptStatus): string {
  return status === "queued" ? "pending" : status;
}

interface UpsertTaskInput extends CreateParentTaskInput {
  parentTaskId?: string;
}

export interface TaskDbRow {
  id: string;
  workflow: string;
  item_id: string;
  run_id: string | null;
  task_kind: TaskKind;
  control_state: string | null;
  parent_task_id: string | null;
  data_json: string;
  created_at: string;
  updated_at: string;
  terminal_at: string | null;
}

export function upsertTask(store: TaskStore, input: UpsertTaskInput, now: string): string {
  const existing = findTaskDbRow(store, input);
  const terminalAt = isTerminalTaskStatus(input.status) ? now : null;
  const controlState = taskSqlControlState(input.status);
  if (existing) {
    store.db.prepare(`
      UPDATE tasks
      SET control_state = @controlState,
          task_kind = @taskKind,
          parent_task_id = COALESCE(@parentTaskId, parent_task_id),
          data_json = @dataJson,
          updated_at = @now,
          terminal_at = CASE
            WHEN @terminalAt IS NOT NULL THEN COALESCE(terminal_at, @terminalAt)
            ELSE terminal_at
          END
      WHERE id = @id
    `).run({
      id: existing.id,
      taskKind: input.taskKind,
      controlState,
      parentTaskId: input.parentTaskId ?? null,
      dataJson: JSON.stringify(input.data),
      terminalAt,
      now,
    });
    return existing.id;
  }

  const id = randomUUID();
  store.db.prepare(`
    INSERT INTO tasks (
      id, workflow, item_id, run_id, task_kind, control_state, parent_task_id,
      data_json, created_at, updated_at, terminal_at
    ) VALUES (
      @id, @workflow, @itemId, @runId, @taskKind, @controlState, @parentTaskId,
      @dataJson, @now, @now, @terminalAt
    )
  `).run({
    id,
    workflow: input.workflow,
    itemId: input.itemId,
    runId: input.runId ?? null,
    taskKind: input.taskKind,
    controlState,
    parentTaskId: input.parentTaskId ?? null,
    dataJson: JSON.stringify(input.data),
    terminalAt,
    now,
  });
  return id;
}

interface AttemptInput {
  taskId: string;
  attemptNo: number;
  runId: string;
  trackerWorkflow: string;
  trackerItemId: string;
  status: TaskAttemptStatus;
  data: Record<string, unknown>;
  now: string;
}

export function upsertAttempt(store: TaskStore, input: AttemptInput): string {
  const existing = store.db.prepare(`
    SELECT id
    FROM task_attempts
    WHERE tracker_workflow = @trackerWorkflow
      AND tracker_item_id = @trackerItemId
      AND run_id = @runId
  `).get(input) as { id: string } | undefined;
  const terminalAt = isTerminalAttemptStatus(input.status) ? input.now : null;
  const controlState = attemptSqlControlState(input.status);
  if (existing) {
    store.db.prepare(`
      UPDATE task_attempts
      SET control_state = @controlState,
          data_json = @dataJson,
          updated_at = @now,
          terminal_at = CASE
            WHEN @terminalAt IS NOT NULL THEN COALESCE(terminal_at, @terminalAt)
            ELSE terminal_at
          END
      WHERE id = @id
    `).run({
      id: existing.id,
      controlState,
      dataJson: JSON.stringify(input.data),
      terminalAt,
      now: input.now,
    });
    return existing.id;
  }

  const id = randomUUID();
  store.db.prepare(`
    INSERT INTO task_attempts (
      id, task_id, attempt_no, run_id, control_state, tracker_workflow,
      tracker_item_id, started_at, terminal_at, data_json, created_at, updated_at
    ) VALUES (
      @id, @taskId, @attemptNo, @runId, @controlState, @trackerWorkflow,
      @trackerItemId, @startedAt, @terminalAt, @dataJson, @now, @now
    )
  `).run({
    id,
    taskId: input.taskId,
    attemptNo: input.attemptNo,
    runId: input.runId,
    controlState,
    trackerWorkflow: input.trackerWorkflow,
    trackerItemId: input.trackerItemId,
    startedAt: input.status === "running" ? input.now : null,
    terminalAt,
    dataJson: JSON.stringify(input.data),
    now: input.now,
  });
  return id;
}

interface DependencyInput {
  parentTaskId: string;
  childTaskId: string;
  kind: TaskDependencyKind;
  status: TaskDependencyStatus;
  failurePolicy: TaskDependencyFailurePolicy;
  metadata: Record<string, unknown>;
  now: string;
}

export function upsertDependency(store: TaskStore, input: DependencyInput): string {
  const existing = store.db.prepare(`
    SELECT id
    FROM task_dependencies
    WHERE parent_task_id = @parentTaskId
      AND child_task_id = @childTaskId
      AND kind = @kind
  `).get(input) as { id: string } | undefined;
  if (existing) {
    store.db.prepare(`
      UPDATE task_dependencies
      SET status = @status,
          failure_policy = @failurePolicy,
          metadata_json = @metadataJson,
          updated_at = @now,
          terminal_at = CASE
            WHEN @status = 'pending' THEN NULL
            ELSE COALESCE(terminal_at, @now)
          END
      WHERE id = @id
    `).run({
      id: existing.id,
      status: input.status,
      failurePolicy: input.failurePolicy,
      metadataJson: JSON.stringify(input.metadata),
      now: input.now,
    });
    return existing.id;
  }

  const id = randomUUID();
  store.db.prepare(`
    INSERT INTO task_dependencies (
      id, parent_task_id, child_task_id, kind, status, failure_policy,
      metadata_json, result_json, created_at, updated_at, terminal_at
    ) VALUES (
      @id, @parentTaskId, @childTaskId, @kind, @status, @failurePolicy,
      @metadataJson, '{}', @now, @now, NULL
    )
  `).run({
    id,
    parentTaskId: input.parentTaskId,
    childTaskId: input.childTaskId,
    kind: input.kind,
    status: input.status,
    failurePolicy: input.failurePolicy,
    metadataJson: JSON.stringify(input.metadata),
    now: input.now,
  });
  return id;
}

export function findTaskDbRow(store: TaskStore, identity: TrackerIdentity): TaskDbRow | null {
  if (identity.runId) {
    return (store.db.prepare(`
      SELECT *
      FROM tasks
      WHERE workflow = @workflow AND item_id = @itemId AND run_id = @runId
      LIMIT 1
    `).get(identity) as TaskDbRow | undefined) ?? null;
  }
  return (store.db.prepare(`
    SELECT *
    FROM tasks
    WHERE workflow = @workflow AND item_id = @itemId AND run_id IS NULL
    LIMIT 1
  `).get(identity) as TaskDbRow | undefined) ?? null;
}

function isTerminalTaskStatus(status: TaskStatus): boolean {
  return status === "done" || status === "failed" || status === "cancelled";
}

function isTerminalAttemptStatus(status: TaskAttemptStatus): boolean {
  return status === "done" || status === "failed" || status === "cancelled";
}
