import { type Database } from '@hr-automation/platform/sqlite'

import type { ControlDb } from '../control-db.js'

export type WorkerKind = 'daemon' | 'dashboard' | 'pool' | 'shared_context_pool'
export type WorkerStatus = 'starting' | 'alive' | 'draining' | 'stopped' | 'dead' | 'stale'
export type WorkerCommandType =
  | 'cancel_task'
  | 'retry_task'
  | 'drain_worker'
  | 'stop_worker'
  | 'kill_browser'
  | 'refresh_browser'
  | 'reopen_browser'
  | 'focus_browser'
  | 'set_auto_recovery'
  | 'force_kill_worker'
  | 'health_check'
export type WorkerCommandState = 'queued' | 'acknowledged' | 'completed' | 'failed' | 'cancelled'
export type BrowserProcessStatus = 'launched' | 'alive' | 'kill_requested' | 'terminated' | 'lost'

export interface WorkerRow {
  workerId: string
  workflow?: string
  kind: WorkerKind
  pid: number
  parentPid?: number
  hostname: string
  port?: number
  instanceId?: string
  lockfilePath?: string
  phase: string
  status: WorkerStatus
  currentTaskId?: string
  currentAttemptId?: string
  startedAt: string
  stoppedAt?: string
  lastHeartbeatAt?: string
  heartbeatTtlMs: number
  metadata: Record<string, unknown>
}

export interface WorkerCommandRow {
  commandId: string
  commandType: WorkerCommandType
  state: WorkerCommandState
  workflow?: string
  targetWorkerId?: string
  targetTaskId?: string
  targetAttemptId?: string
  targetBrowserProcessId?: string
  requestedBy: string
  requestedAt: string
  acknowledgedAt?: string
  completedAt?: string
  error?: string
  payload: Record<string, unknown>
}

export interface BrowserProcessRow {
  browserProcessId: string
  workerId: string
  workflow?: string
  taskId?: string
  attemptId?: string
  systemId: string
  browserId: string
  pid: number
  sessionDir?: string
  status: BrowserProcessStatus
  launchedAt: string
  lastSeenAt?: string
  terminatedAt?: string
  killCommandId?: string
  metadata: Record<string, unknown>
}

export interface ControlWorkerStore {
  control: ControlDb
  db: Database
  close(): void
  registerWorker(request: RegisterWorkerRequest): WorkerRow
  heartbeatWorker(request: HeartbeatWorkerRequest): void
  getWorker(workerId: string): WorkerRow | null
  listWorkers(workflow?: string): WorkerRow[]
  listHeartbeats(workerId: string): Array<{ heartbeatId: string; workerId: string; ts: string; phase: string }>
  listStaleWorkers(request: { now?: string }): WorkerRow[]
  markWorkerStatus(request: { workerId: string; status: WorkerStatus; phase?: string; now?: string }): void
  enqueueWorkerCommand(request: EnqueueWorkerCommandRequest): string
  listQueuedCommandsForWorker(workerId: string): WorkerCommandRow[]
  getCommand(commandId: string): WorkerCommandRow | null
  acknowledgeCommand(commandId: string, workerId: string, now?: string): void
  completeCommand(commandId: string, now?: string): void
  failCommand(commandId: string, error: string, now?: string): void
  upsertBrowserProcess(request: UpsertBrowserProcessRequest): BrowserProcessRow
  markBrowserProcessSeen(request: { browserProcessId: string; now?: string }): void
  markBrowserProcessKillRequested(request: { browserProcessId: string; commandId: string; now?: string }): void
  markBrowserProcessTerminated(request: { browserProcessId: string; now?: string }): void
  markBrowserProcessLost(request: { browserProcessId: string; now?: string }): void
  listBrowserProcessesForWorker(workerId: string): BrowserProcessRow[]
  listBrowserProcessesForTask(request: { taskId?: string; attemptId?: string }): BrowserProcessRow[]
  findBrowserProcessByPid(pid: number): BrowserProcessRow | null
  findBrowserProcessById(browserProcessId: string): BrowserProcessRow | null
  findWorkerOwnerByTask(request: { taskId?: string; attemptId?: string }): WorkerRow | null
}

export interface RegisterWorkerRequest {
  workerId: string
  workflow?: string
  kind: WorkerKind
  pid: number
  parentPid?: number
  hostname: string
  port?: number
  instanceId?: string
  lockfilePath?: string
  phase: string
  status?: WorkerStatus
  heartbeatTtlMs?: number
  metadata?: Record<string, unknown>
  now?: string
}

export interface HeartbeatWorkerRequest {
  workerId: string
  phase: string
  currentTaskId?: string | null
  currentAttemptId?: string | null
  queueDepth?: number
  payload?: Record<string, unknown>
  now?: string
}

export interface EnqueueWorkerCommandRequest {
  commandType: WorkerCommandType
  workflow?: string
  targetWorkerId?: string
  targetTaskId?: string
  targetAttemptId?: string
  targetBrowserProcessId?: string
  requestedBy?: string
  payload?: Record<string, unknown>
  state?: WorkerCommandState
  now?: string
}

export interface UpsertBrowserProcessRequest {
  workerId: string
  workflow?: string
  taskId?: string
  attemptId?: string
  systemId: string
  browserId: string
  pid: number
  sessionDir?: string
  status?: BrowserProcessStatus
  metadata?: Record<string, unknown>
  now?: string
}

export interface WorkerDbRow {
  worker_id: string
  workflow: string | null
  kind: WorkerKind
  pid: number
  parent_pid: number | null
  hostname: string
  port: number | null
  instance_id: string | null
  lockfile_path: string | null
  phase: string
  status: WorkerStatus
  current_task_id: string | null
  current_attempt_id: string | null
  started_at: string
  stopped_at: string | null
  last_heartbeat_at: string | null
  heartbeat_ttl_ms: number
  metadata_json: string | null
}

export interface WorkerCommandDbRow {
  command_id: string
  command_type: WorkerCommandType
  state: WorkerCommandState
  workflow: string | null
  target_worker_id: string | null
  target_task_id: string | null
  target_attempt_id: string | null
  target_browser_process_id: string | null
  requested_by: string
  requested_at: string
  acknowledged_at: string | null
  completed_at: string | null
  error: string | null
  payload_json: string | null
}

export interface BrowserProcessDbRow {
  browser_process_id: string
  worker_id: string
  workflow: string | null
  task_id: string | null
  attempt_id: string | null
  system_id: string
  browser_id: string
  pid: number
  session_dir: string | null
  status: BrowserProcessStatus
  launched_at: string
  last_seen_at: string | null
  terminated_at: string | null
  kill_command_id: string | null
  metadata_json: string | null
}

export function mapWorkerRow(row: WorkerDbRow): WorkerRow {
  const worker: WorkerRow = {
    workerId: row.worker_id,
    kind: row.kind,
    pid: row.pid,
    hostname: row.hostname,
    phase: row.phase,
    status: row.status,
    startedAt: row.started_at,
    heartbeatTtlMs: row.heartbeat_ttl_ms,
    metadata: parseJsonObject(row.metadata_json),
  }
  if (row.workflow) worker.workflow = row.workflow
  if (row.parent_pid !== null) worker.parentPid = row.parent_pid
  if (row.port !== null) worker.port = row.port
  if (row.instance_id) worker.instanceId = row.instance_id
  if (row.lockfile_path) worker.lockfilePath = row.lockfile_path
  if (row.current_task_id) worker.currentTaskId = row.current_task_id
  if (row.current_attempt_id) worker.currentAttemptId = row.current_attempt_id
  if (row.stopped_at) worker.stoppedAt = row.stopped_at
  if (row.last_heartbeat_at) worker.lastHeartbeatAt = row.last_heartbeat_at
  return worker
}

export function mapCommandRow(row: WorkerCommandDbRow): WorkerCommandRow {
  const command: WorkerCommandRow = {
    commandId: row.command_id,
    commandType: row.command_type,
    state: row.state,
    requestedBy: row.requested_by,
    requestedAt: row.requested_at,
    payload: parseJsonObject(row.payload_json),
  }
  if (row.workflow) command.workflow = row.workflow
  if (row.target_worker_id) command.targetWorkerId = row.target_worker_id
  if (row.target_task_id) command.targetTaskId = row.target_task_id
  if (row.target_attempt_id) command.targetAttemptId = row.target_attempt_id
  if (row.target_browser_process_id) command.targetBrowserProcessId = row.target_browser_process_id
  if (row.acknowledged_at) command.acknowledgedAt = row.acknowledged_at
  if (row.completed_at) command.completedAt = row.completed_at
  if (row.error) command.error = row.error
  return command
}

export function mapBrowserProcessRow(row: BrowserProcessDbRow): BrowserProcessRow {
  const browser: BrowserProcessRow = {
    browserProcessId: row.browser_process_id,
    workerId: row.worker_id,
    systemId: row.system_id,
    browserId: row.browser_id,
    pid: row.pid,
    status: row.status,
    launchedAt: row.launched_at,
    metadata: parseJsonObject(row.metadata_json),
  }
  if (row.workflow) browser.workflow = row.workflow
  if (row.task_id) browser.taskId = row.task_id
  if (row.attempt_id) browser.attemptId = row.attempt_id
  if (row.session_dir) browser.sessionDir = row.session_dir
  if (row.last_seen_at) browser.lastSeenAt = row.last_seen_at
  if (row.terminated_at) browser.terminatedAt = row.terminated_at
  if (row.kill_command_id) browser.killCommandId = row.kill_command_id
  return browser
}

function parseJsonObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    throw new Error(
      `worker-store: malformed JSON — ${err instanceof Error ? err.message : String(err)}\n  raw: ${raw.slice(0, 120)}`,
      { cause: err },
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(
      `worker-store: expected JSON object, got ${Array.isArray(parsed) ? 'array' : typeof parsed}\n  raw: ${raw.slice(0, 120)}`,
    )
  }
  return parsed as Record<string, unknown>
}
