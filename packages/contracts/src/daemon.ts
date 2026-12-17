import type { BrowserMode } from "./run-launch.js"

export interface DaemonLockfile {
  browserMode?: BrowserMode
  workflow: string
  instanceId: string
  pid: number
  parentPid?: number
  port: number
  instanceName?: string
  startedAt: string
  hostname: string
  version: 1
}

export interface Daemon {
  browserMode?: BrowserMode
  workflow: string
  instanceId: string
  pid: number
  parentPid?: number
  port: number
  startedAt: string
  lockfilePath: string
}

export type QueueEvent =
  | {
      type: 'enqueue'
      id: string
      workflow: string
      input: unknown
      enqueuedAt: string
      enqueuedBy: string
      runId?: string
      parentRunId?: string
    }
  | {
      type: 'claim'
      id: string
      claimedBy: string
      claimedAt: string
      runId: string
    }
  | {
      type: 'unclaim'
      id: string
      reason: 'recovered' | 'sigint-soft' | 'voluntary'
      ts: string
    }
  | {
      type: 'done'
      id: string
      completedAt: string
      runId: string
    }
  | {
      type: 'failed'
      id: string
      failedAt: string
      runId: string
      error: string
    }

export interface QueueItem {
  id: string
  workflow: string
  input: unknown
  enqueuedAt: string
  state: 'queued' | 'claimed' | 'done' | 'failed'
  taskId?: string
  attemptId?: string
  claimedBy?: string
  claimedAt?: string
  claimGeneration?: number
  completedAt?: string
  failedAt?: string
  runId?: string
  parentRunId?: string
  error?: string
}

export interface QueueState {
  queued: QueueItem[]
  claimed: QueueItem[]
  done: QueueItem[]
  failed: QueueItem[]
}

export interface DaemonFlags {
  browserMode?: BrowserMode
  new?: boolean
  parallel?: number
}

export interface EnqueueResult {
  enqueued: Array<{ id: string; position: number; taskId?: string; attemptId?: string; runId?: string }>
  daemons: Daemon[]
}
