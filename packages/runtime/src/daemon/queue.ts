import { daemonsDir } from "@hr-automation/tracker/paths";
import { workerBrowserMode } from '../worker-browser-mode.js'
import { type UUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensureDaemonsDir } from './registry.js'
import type { QueueEvent, QueueItem, QueueState } from '@hr-automation/contracts/daemon'
import { openControlDb } from '../control-db.js'
import { createTaskStore, type ControlTaskStore, type TaskRow, type TaskTransitionOutcome } from '../task-store/index.js'
import { mapTaskRow, type TaskDbRow } from '../task-store/types.js'
import { findLatestEntryForPredicate } from '@hr-automation/tracker/find-latest-entry'

const openQueueTaskStore = (trackerDir?: string) => createTaskStore(openControlDb({ trackerDir }))

export function queueFilePath(workflow: string, trackerDir?: string): string {
  return join(daemonsDir(trackerDir), `${workflow}.queue.jsonl`)
}

export function queueLockDirPath(workflow: string, trackerDir?: string): string {
  return join(daemonsDir(trackerDir), `${workflow}.queue.lock`)
}

function appendEvent(workflow: string, event: QueueEvent, trackerDir?: string): void {
  ensureDaemonsDir(trackerDir)
  const path = queueFilePath(workflow, trackerDir)
  appendFileSync(path, JSON.stringify(event) + '\n')
}

function nowIso(): string {
  return new Date().toISOString()
}

export const TERMINAL_CONTROL_STATES = ['done', 'failed', 'cancelled', 'blocked'] as const

export async function readQueueState(workflow: string, trackerDir?: string): Promise<QueueState> {
  return readQueueStateInternal(workflow, trackerDir, { activeOnly: true })
}

export async function readQueueStateIncludingTerminals(
  workflow: string,
  trackerDir?: string,
): Promise<QueueState> {
  return readQueueStateInternal(workflow, trackerDir, { activeOnly: false })
}

async function readQueueStateInternal(
  workflow: string,
  trackerDir: string | undefined,
  opts: { activeOnly: boolean },
): Promise<QueueState> {
  const store = openQueueTaskStore(trackerDir)
  const state: QueueState = { queued: [], claimed: [], done: [], failed: [] }
  const terminalFilter = opts.activeOnly
    ? `AND control_state NOT IN (${TERMINAL_CONTROL_STATES.map(() => '?').join(', ')})`
    : ''
  const rows = store.db.prepare(`
    SELECT *
    FROM tasks
    WHERE workflow = ?
      AND task_kind = 'workflow_item'
      AND source = 'daemon'
      ${terminalFilter}
    ORDER BY CASE WHEN control_state = 'queued' THEN priority ELSE 0 END DESC,
             COALESCE(enqueued_at, created_at) ASC, rowid ASC
  `).all(
    ...(opts.activeOnly ? [workflow, ...TERMINAL_CONTROL_STATES] : [workflow]),
  ) as Array<TaskDbRow>
  for (const row of rows) {
    const task = mapTaskRow(row)
    const item = taskToQueueItem(task)
    state[item.state].push(item)
  }
  return state
}

export async function enqueueItems<T>(
  workflow: string, inputs: T[], idFn: (input: T, index: number) => string,
  trackerDir?: string,
  preAssignedRunIds?: ReadonlyArray<UUID>,
  preAssignedParentRunIds?: ReadonlyArray<string | undefined>,
  existingTaskPolicy?: 'adopt' | 'idempotent', priority?: number,
): Promise<Array<{ id: string; position: number; runId: UUID; taskId?: string; attemptId?: string; reused?: boolean }>> {
  if (inputs.length === 0) return []
  const sharedParentRunId = validateBatch<T>(preAssignedRunIds, inputs, preAssignedParentRunIds);
  const store = openQueueTaskStore(trackerDir)
  const enqueued = store.control.transaction(() => {
    const ts = nowIso()
    const rows = store.enqueueTasks({
      workflow,
      inputs,
      deriveItemId: idFn,
      runIds: preAssignedRunIds,
      ...(sharedParentRunId ? { parentRunId: sharedParentRunId } : {}),
      source: 'daemon',
      now: ts,
      priority,
      ...(existingTaskPolicy ? { existingTaskPolicy } : {}),
    })
    const enqueuedBy = `cli-${process.pid}`
    for (let i = 0; i < rows.length; i++) {
      const task = rows[i]
      const parentRunId = preAssignedParentRunIds?.[i]
      if (parentRunId) {
        const row = store.findTaskByIdentity({ workflow, itemId: task.id, runId: task.runId })
        if (row) {
          store.db.prepare('UPDATE tasks SET parent_run_id = ? WHERE id = ?').run(parentRunId, row.taskId)
        }
      }
      if (task.reused) continue
      appendEvent(
        workflow,
        {
          type: 'enqueue',
          id: task.id,
          workflow,
          input: inputs[i],
          enqueuedAt: ts,
          enqueuedBy,
          runId: task.runId,
          ...(parentRunId ? { parentRunId } : {}),
        },
        trackerDir,
      )
    }
    return rows
  })
  return enqueued.map((task) => ({
    id: task.id,
    position: task.position,
    runId: task.runId as UUID,
    taskId: task.taskId,
    attemptId: task.attemptId,
    ...(task.reused ? { reused: true } : {}),
  }))
}

function validateBatch<T>(preAssignedRunIds: readonly UUID[] | undefined, inputs: T[], preAssignedParentRunIds: readonly (string | undefined)[] | undefined) {
  if (preAssignedRunIds && preAssignedRunIds.length !== inputs.length) {
    throw new Error(
      `enqueueItems: preAssignedRunIds length ${preAssignedRunIds.length} does not match inputs length ${inputs.length}`
    );
  }
  if (preAssignedParentRunIds && preAssignedParentRunIds.length !== inputs.length) {
    throw new Error(
      `enqueueItems: preAssignedParentRunIds length ${preAssignedParentRunIds.length} does not match inputs length ${inputs.length}`
    );
  }
  const distinctParents = new Set((preAssignedParentRunIds ?? []).filter((value) => value !== undefined));
  if (distinctParents.size > 1) {
    throw new Error('enqueueItems: all parent run ids in one enqueue call must match');
  }
  const sharedParentRunId = distinctParents.values().next().value;
  return sharedParentRunId;
}

export async function claimNextItem(
  workflow: string,
  instanceId: string,
  trackerDir?: string,
): Promise<QueueItem | null> {
  const store = openQueueTaskStore(trackerDir)
  return store.control.transaction(() => {
    const ts = nowIso()
    const claimed = store.claimNextTask({ workflow, workerId: instanceId, now: ts, browserMode: workerBrowserMode() })
    if (!claimed) return null
    appendEvent(
      workflow,
      { type: 'claim', id: claimed.itemId, claimedBy: instanceId, claimedAt: ts, runId: claimed.runId },
      trackerDir,
    )
    return {
      id: claimed.itemId,
      workflow,
      input: claimed.input,
      enqueuedAt: ts,
      state: 'claimed',
      taskId: claimed.taskId,
      attemptId: claimed.attemptId,
      claimedBy: instanceId,
      claimedAt: ts,
      claimGeneration: claimed.claimGeneration,
      runId: claimed.runId,
      ...(claimed.parentRunId ? { parentRunId: claimed.parentRunId } : {}),
    }
  })
}

type TerminalStatus = 'done' | 'failed' | 'cancelled'

async function markTaskTerminal(
  workflow: string,
  itemId: string,
  runId: string,
  status: TerminalStatus,
  payload: { error?: string; reason?: string },
  trackerDir: string | undefined,
  claimGeneration?: number,
  workerId?: string,
): Promise<TaskTransitionOutcome> {
  const store = openQueueTaskStore(trackerDir)
  return store.control.transaction(() => {
    const ts = nowIso()
    const task = store.findTaskByIdentity({ workflow, itemId, runId })
    const attemptId = task ? resolveCurrentAttemptId(store, task, runId, ts) : undefined
    const gen = claimGeneration
    let outcome: TaskTransitionOutcome = { kind: 'not-found' }
    if (task) {
      if (status === 'done') {
        if (attemptId) outcome = store.markTaskDone({ taskId: task.taskId, attemptId, ...(workerId !== undefined ? { workerId } : {}), ...(gen !== undefined ? { claimGeneration: gen } : {}), now: ts })
      } else if (status === 'failed') {
        if (attemptId) outcome = store.markTaskFailed({ taskId: task.taskId, attemptId, error: payload.error ?? '', ...(workerId !== undefined ? { workerId } : {}), ...(gen !== undefined ? { claimGeneration: gen } : {}), now: ts })
      } else {
        outcome = store.markTaskCancelled({
          taskId: task.taskId,
          ...(attemptId ? { attemptId } : {}),
          reason: payload.reason ?? '',
          ...(workerId !== undefined ? { workerId } : {}),
          ...(gen !== undefined ? { claimGeneration: gen } : {}),
          now: ts,
        })
      }
    }
    if (outcome.kind !== 'applied') return outcome
    if (status === 'done') {
      appendEvent(workflow, { type: 'done', id: itemId, completedAt: ts, runId }, trackerDir)
    } else {
      const error = status === 'failed' ? (payload.error ?? '') : (payload.reason ?? '')
      appendEvent(workflow, { type: 'failed', id: itemId, failedAt: ts, runId, error }, trackerDir)
    }
    return outcome
  })
}

export async function markItemDone(
  workflow: string,
  itemId: string,
  runId: string,
  trackerDir?: string,
  claimGeneration?: number,
  workerId?: string,
): Promise<TaskTransitionOutcome> {
  return markTaskTerminal(workflow, itemId, runId, 'done', {}, trackerDir, claimGeneration, workerId)
}

export async function markItemFailed(
  workflow: string,
  itemId: string,
  error: string,
  runId: string,
  trackerDir?: string,
  claimGeneration?: number,
  workerId?: string,
): Promise<TaskTransitionOutcome> {
  return markTaskTerminal(workflow, itemId, runId, 'failed', { error }, trackerDir, claimGeneration, workerId)
}

export async function markItemCancelled(
  workflow: string,
  itemId: string,
  reason: string,
  runId: string,
  trackerDir?: string,
  claimGeneration?: number,
  workerId?: string,
): Promise<TaskTransitionOutcome> {
  return markTaskTerminal(workflow, itemId, runId, 'cancelled', { reason }, trackerDir, claimGeneration, workerId)
}

export function failQueuedOrphan(
  store: ControlTaskStore,
  workflow: string,
  item: QueueItem,
  error: string,
  trackerDir: string,
): boolean {
  return store.control.transaction(() => {
    const { taskId, runId, attemptId, id } = item
    if (!taskId || !runId || !attemptId) return false
    const task = store.getTask(taskId)
    if (!task || task.state !== 'queued' || task.workflow !== workflow || task.itemId !== id ||
        task.currentAttemptId !== attemptId || task.currentRunId !== runId) return false
    const failedAt = nowIso()
    const result = store.markTaskFailed({ taskId, attemptId, error, now: failedAt })
    if (result.kind !== 'applied') return false
    appendEvent(workflow, { type: 'failed', id, failedAt, runId, error }, trackerDir)
    return true
  })
}

export async function markItemFailedIfActive(
  workflow: string,
  itemId: string,
  error: string,
  runId: string,
  trackerDir?: string,
): Promise<boolean> {
  const store = openQueueTaskStore(trackerDir)
  const ts = nowIso()
  const task = store.findTaskByIdentity({ workflow, itemId, runId })
  if (!task) {
    appendEvent(workflow, { type: 'failed', id: itemId, failedAt: ts, runId, error }, trackerDir)
    return true
  }
  const won = store.markTaskFailedIfActive({
    taskId: task.taskId,
    ...(task.currentAttemptId ? { attemptId: task.currentAttemptId } : {}),
    error,
    now: ts,
  })
  if (won) {
    appendEvent(workflow, { type: 'failed', id: itemId, failedAt: ts, runId, error }, trackerDir)
  }
  return won
}

export async function unclaimItem(
  workflow: string,
  itemId: string,
  reason: 'recovered' | 'sigint-soft' | 'voluntary',
  trackerDir?: string,
  runId?: string,
): Promise<void> {
  if (reason !== 'recovered' && !runId) {
    throw new Error(`unclaimItem(${workflow}/${itemId}) requires runId when reason=${reason}`)
  }
  const store = openQueueTaskStore(trackerDir)
  store.control.transaction(() => {
    const ts = nowIso()
    const task = store.findTaskByIdentity({ workflow, itemId, ...(runId ? { runId } : {}) })
    if (task) store.returnTaskToQueued({ taskId: task.taskId, now: ts })
    appendEvent(workflow, { type: 'unclaim', id: itemId, reason, ts }, trackerDir)
  })
}

export async function recoverOrphanedClaims(
  workflow: string,
  aliveInstanceIds: Set<string>,
  trackerDir?: string,
): Promise<number> {
  const store = openQueueTaskStore(trackerDir)
  return store.control.transaction(() => {
    const ts = nowIso()
    const candidates = store.db.prepare(`
      SELECT * FROM tasks
      WHERE workflow = @workflow
        AND task_kind = 'workflow_item'
        AND source = 'daemon'
        AND control_state IN ('claimed', 'running')
        AND claimed_by_worker_id IS NOT NULL
        AND cancel_requested_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM worker_commands c
          WHERE c.target_task_id = tasks.id
            AND c.command_type IN ('cancel_task', 'force_stop_task')
            AND c.state IN ('queued', 'acknowledged')
        )
    `).all({ workflow }) as TaskDbRow[]
    reconcileTerminalClaims(candidates, ts, aliveInstanceIds, workflow, trackerDir, store);
    const recovered = store.recoverClaimsForDeadWorkers({ workflow, aliveWorkerIds: aliveInstanceIds, now: ts })
    for (const task of recovered) {
      appendEvent(workflow, { type: 'unclaim', id: task.itemId, reason: 'recovered', ts }, trackerDir)
    }
    return recovered.length
  })
}

function reconcileTerminalClaims(candidates: TaskDbRow[], ts: string, aliveInstanceIds: Set<string>, workflow: string, trackerDir: string | undefined, store: ControlTaskStore) {
  for (const row of candidates) {
    const leaseExpired = row.claim_expires_at !== null && row.claim_expires_at <= ts;
    if (!leaseExpired && row.claimed_by_worker_id && aliveInstanceIds.has(row.claimed_by_worker_id)) continue;
    const task = mapTaskRow(row);
    if (!task.currentRunId || !task.currentAttemptId || !task.claimedByWorkerId) continue;
    if (task.claimGeneration === undefined) {
      throw new Error(`recoverOrphanedClaims: active task ${task.taskId} has no claim generation`);
    }
    const terminal = findLatestEntryForPredicate({
      workflow,
      trackerDir,
      runId: task.currentRunId,
      itemId: task.itemId,
      predicate: (entry) => entry.id === task.itemId && entry.runId === task.currentRunId &&
        (entry.status === 'done' || entry.status === 'failed'),
    });
    if (!terminal) continue;
    if (terminal.status === 'done') {
      store.markTaskDone({
        taskId: task.taskId,
        attemptId: task.currentAttemptId,
        workerId: task.claimedByWorkerId,
        claimGeneration: task.claimGeneration,
        now: ts,
      });
    } else if (terminal.step === 'cancelled' || terminal.step === 'discarded') {
      store.markTaskCancelled({
        taskId: task.taskId,
        attemptId: task.currentAttemptId,
        workerId: task.claimedByWorkerId,
        claimGeneration: task.claimGeneration,
        reason: terminal.error,
        now: ts,
      });
    } else {
      store.markTaskFailed({
        taskId: task.taskId,
        attemptId: task.currentAttemptId,
        workerId: task.claimedByWorkerId,
        claimGeneration: task.claimGeneration,
        error: terminal.error ?? 'terminal tracker row recorded before task-store recovery',
        now: ts,
      });
    }
  }
}

function taskToQueueItem(task: TaskRow): QueueItem {
  const state = queueStateFromTask(task)
  const item: QueueItem = {
    id: task.itemId,
    workflow: task.workflow,
    input: task.input,
    enqueuedAt: task.enqueuedAt ?? new Date().toISOString(),
    state,
    taskId: task.taskId,
  }
  if (task.currentAttemptId) item.attemptId = task.currentAttemptId
  if (task.claimedByWorkerId) item.claimedBy = task.claimedByWorkerId
  if (task.claimedAt) item.claimedAt = task.claimedAt
  if (task.currentRunId ?? task.runId) item.runId = task.currentRunId ?? task.runId
  if (task.parentRunId) item.parentRunId = task.parentRunId
  if (state === 'done' && task.terminalAt) item.completedAt = task.terminalAt
  if (state === 'failed') {
    if (task.terminalAt) item.failedAt = task.terminalAt
    if (task.error) item.error = task.error
  }
  return item
}

function resolveCurrentAttemptId(
  store: ReturnType<typeof openQueueTaskStore>,
  task: TaskRow,
  runId: string,
  now: string = nowIso(),
): string | undefined {
  if (task.currentAttemptId) return task.currentAttemptId
  const row = store.db.prepare(`
    SELECT id
    FROM task_attempts
    WHERE task_id = @taskId
      AND run_id = @runId
    ORDER BY attempt_no DESC
    LIMIT 1
  `).get({ taskId: task.taskId, runId }) as { id: string } | undefined
  if (!row) return undefined
  store.db.prepare(`
    UPDATE tasks
    SET current_attempt_id = @attemptId,
        updated_at = @now
    WHERE id = @taskId
  `).run({ taskId: task.taskId, attemptId: row.id, now })
  return row.id
}

function queueStateFromTask(task: TaskRow): QueueItem['state'] {
  if (task.state === 'done') return 'done'
  if (task.state === 'failed' || task.state === 'cancelled' || task.state === 'blocked') return 'failed'
  if (
    task.state === 'claimed' ||
    task.state === 'running' ||
    task.state === 'cancel_requested' ||
    task.state === 'cancelling'
  ) {
    return 'claimed'
  }
  return 'queued'
}
