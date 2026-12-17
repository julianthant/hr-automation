import type { TaskDependencyKind, TaskDependencyStatus, TaskDependencyFailurePolicy, TaskDependencySummary, TaskRow, TaskKind, TaskStatus } from "@hr-automation/contracts/tasks";
import type { TaskStore, TrackerIdentity } from "./store.js";
import { findTaskDbRow, type TaskDbRow } from "./writes.js";
import { log } from "../log.js";

function taskStatusFromSqlControlState(controlState: string | null): TaskStatus {
  if (!controlState) return "queued";
  if (controlState === "waiting_dependencies") return "waiting_on_children";
  if (controlState === "claimed" || controlState === "cancel_requested" || controlState === "cancelling") {
    return "running";
  }
  if (controlState === "blocked") return "failed";
  if (
    controlState === "queued" ||
    controlState === "running" ||
    controlState === "done" ||
    controlState === "failed" ||
    controlState === "cancelled"
  ) {
    return controlState;
  }
  return "queued";
}

export interface PendingTaskDependency {
  id: string;
  kind: TaskDependencyKind;
  status: TaskDependencyStatus;
  failurePolicy: TaskDependencyFailurePolicy;
  metadata: Record<string, unknown>;
  result: Record<string, unknown>;
  parent: TaskRow;
  child: TaskRow;
  createdAt: string;
  updatedAt: string;
  terminalAt?: string;
}

export function getTaskByTrackerIdentity(store: TaskStore, identity: TrackerIdentity): TaskRow | null {
  const row = findTaskDbRow(store, identity);
  return row ? mapTaskRow(row) : null;
}

export function getDependencySummary(store: TaskStore, parentTaskId: string): TaskDependencySummary {
  const rows = store.db.prepare(`
    SELECT status, COUNT(*) AS n
    FROM task_dependencies
    WHERE parent_task_id = @parentTaskId
    GROUP BY status
  `).all({ parentTaskId }) as Array<{ status: TaskDependencyStatus; n: number }>;
  const summary: TaskDependencySummary = {
    total: 0,
    pending: 0,
    satisfied: 0,
    failed: 0,
    cancelled: 0,
  };
  for (const row of rows) {
    summary[row.status] = row.n;
    summary.total += row.n;
  }
  return summary;
}

const pendingDependenciesSql = `
    SELECT
      d.id AS dependency_id,
      d.kind AS dependency_kind,
      d.status AS dependency_status,
      d.failure_policy,
      d.metadata_json,
      d.result_json,
      d.created_at AS dependency_created_at,
      d.updated_at AS dependency_updated_at,
      d.terminal_at AS dependency_terminal_at,
      p.id AS parent_id,
      p.workflow AS parent_workflow,
      p.item_id AS parent_item_id,
      p.run_id AS parent_run_id,
      p.task_kind AS parent_task_kind,
      p.control_state AS parent_control_state,
      p.parent_task_id AS parent_parent_task_id,
      p.data_json AS parent_data_json,
      p.created_at AS parent_created_at,
      p.updated_at AS parent_updated_at,
      p.terminal_at AS parent_terminal_at,
      c.id AS child_id,
      c.workflow AS child_workflow,
      c.item_id AS child_item_id,
      c.run_id AS child_run_id,
      c.task_kind AS child_task_kind,
      c.control_state AS child_control_state,
      c.parent_task_id AS child_parent_task_id,
      c.data_json AS child_data_json,
      c.created_at AS child_created_at,
      c.updated_at AS child_updated_at,
      c.terminal_at AS child_terminal_at
    FROM task_dependencies d
    JOIN tasks p ON p.id = d.parent_task_id
    JOIN tasks c ON c.id = d.child_task_id
    WHERE d.status = 'pending'
    ORDER BY d.updated_at ASC, d.id ASC
    LIMIT @limit
  `;

export function listPendingDependencies(
  store: TaskStore,
  opts: { limit?: number } = {},
): PendingTaskDependency[] {
  const rows = store.db.prepare(pendingDependenciesSql).all({ limit: opts.limit ?? 100 }) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.dependency_id),
    kind: row.dependency_kind as TaskDependencyKind,
    status: row.dependency_status as TaskDependencyStatus,
    failurePolicy: row.failure_policy as TaskDependencyFailurePolicy,
    metadata: parseJsonObject(row.metadata_json, `dependency ${String(row.dependency_id)} metadata_json`),
    result: parseJsonObject(row.result_json, `dependency ${String(row.dependency_id)} result_json`),
    parent: mapTaskRow(prefixedTaskRow(row, "parent")),
    child: mapTaskRow(prefixedTaskRow(row, "child")),
    createdAt: String(row.dependency_created_at),
    updatedAt: String(row.dependency_updated_at),
    ...(typeof row.dependency_terminal_at === "string" && row.dependency_terminal_at
      ? { terminalAt: row.dependency_terminal_at }
      : {}),
  }));
}

const childrenSql = `
    SELECT
      c.workflow,
      c.item_id,
      c.run_id,
      c.control_state,
      d.metadata_json,
      (
        SELECT r.latest_data_json
        FROM runs r
        WHERE r.workflow = c.workflow
          AND r.item_id = c.item_id
          AND r.run_id = c.run_id
        ORDER BY r.latest_tracker_ts DESC
        LIMIT 1
      ) AS latest_data_json
    FROM task_dependencies d
    JOIN tasks c ON c.id = d.child_task_id
    WHERE d.parent_task_id = @parentTaskId
    ORDER BY d.created_at ASC, d.id ASC
  `;

interface DependencyDetails {
  parentRunId: string;
  summary: TaskDependencySummary;
  children: Array<{
    workflow: string;
    itemId: string;
    runId?: string;
    status: string;
    metadata: Record<string, unknown>;
    traceId?: string;
  }>;
}

export function getDependencySummaryByParentRunId(
  store: TaskStore,
  parentRunId: string,
): DependencyDetails {
  const parent = store.db.prepare(`
    SELECT *
    FROM tasks
    WHERE run_id = @parentRunId
    ORDER BY updated_at DESC
    LIMIT 1
  `).get({ parentRunId }) as TaskDbRow | undefined;
  if (!parent) {
    return {
      parentRunId,
      summary: { total: 0, pending: 0, satisfied: 0, failed: 0, cancelled: 0 },
      children: [],
    };
  }

  const children = store.db.prepare(childrenSql).all({ parentTaskId: parent.id }) as Array<{
    workflow: string;
    item_id: string;
    run_id: string | null;
    control_state: string | null;
    metadata_json: string;
    latest_data_json: string | null;
  }>;

  return {
    parentRunId,
    summary: getDependencySummary(store, parent.id),
    children: children.map((child) => ({
      workflow: child.workflow,
      itemId: child.item_id,
      ...(child.run_id ? { runId: child.run_id } : {}),
      status: taskStatusFromSqlControlState(child.control_state),
      metadata: parseJsonObject(child.metadata_json, `child ${child.workflow}/${child.item_id} metadata_json`),
      ...readTraceId(child.latest_data_json),
    })),
  };
}

function mapTaskRow(row: TaskDbRow): TaskRow {
  return {
    id: row.id,
    workflow: row.workflow,
    itemId: row.item_id,
    ...(row.run_id ? { runId: row.run_id } : {}),
    taskKind: row.task_kind,
    status: taskStatusFromSqlControlState(row.control_state),
    ...(row.parent_task_id ? { parentTaskId: row.parent_task_id } : {}),
    data: parseJsonObject(row.data_json, `task ${row.id} (${row.workflow}/${row.item_id}) data_json`),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.terminal_at ? { terminalAt: row.terminal_at } : {}),
  };
}

function prefixedTaskRow(row: Record<string, unknown>, prefix: "parent" | "child"): TaskDbRow {
  const csRaw = row[`${prefix}_control_state`];
  return {
    id: String(row[`${prefix}_id`]),
    workflow: String(row[`${prefix}_workflow`]),
    item_id: String(row[`${prefix}_item_id`]),
    run_id: row[`${prefix}_run_id`] ? String(row[`${prefix}_run_id`]) : null,
    task_kind: row[`${prefix}_task_kind`] as TaskKind,
    control_state: typeof csRaw === "string" ? csRaw : null,
    parent_task_id: row[`${prefix}_parent_task_id`] ? String(row[`${prefix}_parent_task_id`]) : null,
    data_json: row[`${prefix}_data_json`] ? String(row[`${prefix}_data_json`]) : "{}",
    created_at: String(row[`${prefix}_created_at`]),
    updated_at: String(row[`${prefix}_updated_at`]),
    terminal_at: row[`${prefix}_terminal_at`] ? String(row[`${prefix}_terminal_at`]) : null,
  };
}

function parseJsonObject(raw: unknown, context?: string): Record<string, unknown> {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch (err) {

    log.warn(
      `[task-store] parseJsonObject: unparseable JSON${context ? ` (${context})` : ""} — ` +
        `${err instanceof Error ? err.message : String(err)}; raw=${raw.slice(0, 200)}`,
    );
    return {};
  }
}

function readTraceId(raw: unknown): { traceId: string } | Record<string, never> {
  const data = parseJsonObject(raw);
  const traceId = data.__traceId;
  return typeof traceId === "string" && traceId.trim()
    ? { traceId }
    : {};
}
