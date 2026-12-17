import type { BrowserMode } from '@hr-automation/contracts/run-launch'
import { type Database } from '@hr-automation/platform/sqlite'

import type { ControlDb } from '../control-db.js'
import {
  type ClaimedTask,
  type TaskRow,
  type TaskDbRow,
  getTaskRaw,
  mapTaskRow,
  parseJson,
  normalizeTaskState,
  isTerminalTaskState,
  type TaskTransitionOutcome,
} from './types.js'

export function claimNextTask(
  db: Database,
  control: ControlDb,
  request: { workflow: string; workerId: string; now?: string; leaseMs?: number; browserMode?: BrowserMode },
): ClaimedTask | null {
  const now = request.now ?? new Date().toISOString()
  const claimExpiresAt = new Date(Date.parse(now) + (request.leaseMs ?? 60_000)).toISOString()
  return claimNextTaskReturning(db, control, { ...request, now, claimExpiresAt, browserMode: request.browserMode ?? 'headed' })
}

function claimNextTaskReturning(
  db: Database,
  control: ControlDb,
  request: { workflow: string; workerId: string; now: string; claimExpiresAt: string; browserMode: BrowserMode },
): ClaimedTask | null {
  return control.transaction(() => {
    const row = db.prepare(`
      WITH next_task AS (
        SELECT id
        FROM tasks
        WHERE workflow = @workflow
          AND task_kind = 'workflow_item'
          AND source = 'daemon'
          AND control_state = 'queued'
          AND COALESCE(json_extract(input_json, '$.__runtimeOptions.browserMode'), 'headed') = @browserMode
          AND COALESCE(available_at, created_at) <= @now
          AND NOT EXISTS (
            SELECT 1
            FROM task_dependencies d
            WHERE d.parent_task_id = tasks.id
              AND d.status NOT IN ('satisfied', 'cancelled')
          )
        -- Plain enqueued_at (NOT COALESCE(enqueued_at, created_at)): daemon
        -- workflow_item rows ALWAYS stamp enqueued_at at enqueue (enqueue.ts)
        -- and re-pend preserves it, so the COALESCE is dead here — and the
        -- wrapper defeated tasks_control_claimable_idx, forcing a TEMP B-TREE
        -- sort of the whole queued set on every claim (held under the write
        -- lock). Plain enqueued_at + the implicit-rowid tail let the index serve
        -- the full ORDER BY → LIMIT 1 first-row seek. Keep COALESCE on the
        -- display/list queries (queue.ts/queries.ts), which can see non-daemon rows.
        ORDER BY priority DESC, enqueued_at ASC, rowid ASC
        LIMIT 1
      )
      UPDATE tasks
      SET control_state = 'claimed',
          claimed_by_worker_id = @workerId,
          claimed_at = @now,
          claim_expires_at = @claimExpiresAt,
          claim_generation = claim_generation + 1,
          updated_at = @now
      WHERE id = (SELECT id FROM next_task)
      RETURNING *
    `).get(request) as TaskDbRow | undefined
    if (!row) return null
    if (!row.current_attempt_id) {
      throw new Error(`claimNextTask: claimed task ${row.id} has no current_attempt_id`)
    }
    markAttemptClaimed(db, row.current_attempt_id, request.workerId, request.now)
    return claimedFromTaskRow(db, row, request.workerId, row.claim_generation)
  })
}

export function renewClaim(
  db: Database,
  control: ControlDb,
  request: { taskId: string; workerId: string; now?: string; leaseMs?: number },
): boolean {
  const now = request.now ?? new Date().toISOString()
  const claimExpiresAt = new Date(Date.parse(now) + (request.leaseMs ?? 60_000)).toISOString()
  return control.transaction(() => {
    const result = db.prepare(`
      UPDATE tasks
      SET claim_expires_at = @claimExpiresAt,
          updated_at = @now
      WHERE id = @taskId
        AND claimed_by_worker_id = @workerId
        AND control_state IN ('claimed', 'running')
    `).run({ taskId: request.taskId, workerId: request.workerId, claimExpiresAt, now })
    return result.changes > 0
  })
}

export function markAttemptClaimed(db: Database, attemptId: string, workerId: string, now: string): void {
  db.prepare(`
    UPDATE task_attempts
    SET control_state = 'claimed',
        worker_id = @workerId,
        claimed_at = @now,
        updated_at = @now
    WHERE id = @attemptId
  `).run({ attemptId, workerId, now })
}

export function markTaskRunning(
  db: Database,
  control: ControlDb,
  request: { taskId: string; attemptId: string; workerId: string; now?: string },
): void {
  const now = request.now ?? new Date().toISOString()
  control.transaction(() => {
    const result = db.prepare(`
      UPDATE tasks
      SET control_state = 'running',
          claimed_by_worker_id = @workerId,
          current_attempt_id = @attemptId,
          updated_at = @now
      WHERE id = @taskId
        AND (claimed_by_worker_id IS NULL OR claimed_by_worker_id = @workerId)
        AND control_state IN ('claimed', 'queued', 'running')
    `).run({ ...request, now })
    if (result.changes === 0) {
      const current = getTaskRaw(db, request.taskId)
      if (current && isTerminalTaskState(normalizeTaskState(current))) {
        throw new Error(
          `markTaskRunning: refusing to move task ${request.taskId} from terminal state ` +
            `'${current.control_state}' back to 'running' (attempt=${request.attemptId}, worker=${request.workerId}) — ` +
            `a terminal task must never be resurrected.`,
        )
      }
      return
    }
    db.prepare(`
      UPDATE task_attempts
      SET control_state = 'running',
          worker_id = @workerId,
          started_at = COALESCE(started_at, @now),
          updated_at = @now
      WHERE id = @attemptId
    `).run({ ...request, now })
  })
}

export function returnTaskToQueued(
  db: Database,
  control: ControlDb,
  request: { taskId: string; attemptId?: string; workerId?: string; claimGeneration?: number; now?: string },
): TaskTransitionOutcome {
  const now = request.now ?? new Date().toISOString()
  return control.transaction(() => {
    const task = getTaskRaw(db, request.taskId)
    if (!task) return { kind: 'not-found' }
    if (!task.current_attempt_id) return { kind: 'lease-lost' }
    const result = db.prepare(`
      UPDATE tasks
      SET control_state = 'queued',
          claimed_by_worker_id = NULL,
          claimed_at = NULL,
          claim_expires_at = NULL,
          claim_generation = claim_generation + 1,
          updated_at = @now
      WHERE id = @taskId AND control_state IN ('claimed', 'running')
        AND (@attemptId IS NULL OR current_attempt_id = @attemptId)
        AND (@workerId IS NULL OR claimed_by_worker_id = @workerId)
        AND (@claimGeneration IS NULL OR claim_generation = @claimGeneration)
    `).run({
      taskId: request.taskId,
      attemptId: request.attemptId ?? null,
      workerId: request.workerId ?? null,
      claimGeneration: request.claimGeneration ?? null,
      now,
    })
    if (result.changes === 0) {
      const current = getTaskRaw(db, request.taskId)
      if (!current) return { kind: 'not-found' }
      const state = normalizeTaskState(current)
      if (isTerminalTaskState(state)) return { kind: 'already-terminal', state }
      return { kind: 'lease-lost' }
    }
    db.prepare(`
      UPDATE task_attempts
      SET control_state = 'pending',
          worker_id = NULL,
          claimed_at = NULL,
          updated_at = @now
      WHERE id = @attemptId AND control_state IN ('claimed', 'running')
    `).run({ attemptId: task.current_attempt_id, now })
    return { kind: 'applied' }
  })
}

export function recoverClaimsForDeadWorkers(
  db: Database,
  control: ControlDb,
  request: { workflow: string; aliveWorkerIds: Set<string>; now?: string },
): TaskRow[] {
  const now = request.now ?? new Date().toISOString()
  return control.transaction(() => {
    const rows = db.prepare(`
      SELECT *
      FROM tasks
      WHERE workflow = @workflow
        AND task_kind = 'workflow_item'
        AND source = 'daemon'
        AND control_state IN ('claimed', 'running')
        AND claimed_by_worker_id IS NOT NULL
        AND cancel_requested_at IS NULL
        AND NOT EXISTS (
          SELECT 1
          FROM worker_commands c
          WHERE c.target_task_id = tasks.id
            AND c.command_type IN ('cancel_task', 'force_stop_task')
            AND c.state IN ('queued', 'acknowledged')
        )
    `).all({ workflow: request.workflow }) as TaskDbRow[]
    const recovered: TaskRow[] = []
    for (const row of rows) {
      const leaseExpired = row.claim_expires_at !== null && row.claim_expires_at <= now
      if (!row.claimed_by_worker_id || (!leaseExpired && request.aliveWorkerIds.has(row.claimed_by_worker_id))) continue
      const outcome = returnTaskToQueued(db, control, {
        taskId: row.id,
        ...(row.current_attempt_id ? { attemptId: row.current_attempt_id } : {}),
        workerId: row.claimed_by_worker_id,
        claimGeneration: row.claim_generation,
        now,
      })
      if (outcome.kind === 'applied') recovered.push(mapTaskRow(row))
    }
    return recovered
  })
}

function claimedFromTaskRow(
  db: Database,
  row: TaskDbRow,
  workerId: string,
  claimGeneration: number,
): ClaimedTask {
  if (!row.current_attempt_id) throw new Error(`Task ${row.id} has no current attempt`)
  const attempt = db.prepare('SELECT * FROM task_attempts WHERE id = ?').get(row.current_attempt_id) as { id: string; run_id: string } | undefined
  if (!attempt) {
    throw new Error(`claimedFromTaskRow: attempt ${row.current_attempt_id} not found for task ${row.id} (race?)`)
  }
  const result: ClaimedTask = {
    taskId: row.id,
    attemptId: attempt.id,
    workflow: row.workflow,
    itemId: row.item_id,
    input: parseJson(row.input_json),
    runId: attempt.run_id,
    workerId,
    claimGeneration,
  }
  if (row.parent_run_id) result.parentRunId = row.parent_run_id
  return result
}
