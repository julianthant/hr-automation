import type { Session } from '../kernel/session.js'
import type { ControlWorkerStore } from './worker-store.js'
import type { RunHandle } from '../run-registry.js'

export type DaemonPhase =
  | 'launching'
  | 'authenticating'
  | 'idle'
  | 'processing'
  | 'keepalive'
  | 'draining'
  | 'exited'

export type DaemonInFlight = { itemId: string; runId: string; taskId?: string; attemptId?: string }

export interface DaemonState {
  wakeResolve: (() => void) | null
  shutdownResolve: (() => void) | null
  wakePending: boolean
  forceShutdown: boolean
  drainOnlyShutdown: boolean
  shuttingDown: boolean
  reassignInFlight: boolean
  activeRun: RunHandle | null
  queueDepthCache: number
  lastActivity: number
  phase: DaemonPhase
  activeSession: Session | null
  launchAbort: AbortController
  workerStore: ControlWorkerStore | null
  exitError: unknown
  workflowInstanceForCleanup: string | null
  authCompleted: boolean
}

export function daemonInFlight(handle: RunHandle | null): DaemonInFlight | null {
  if (!handle) return null
  return {
    itemId: handle.itemId,
    runId: handle.runId,
    ...(handle.taskId ? { taskId: handle.taskId } : {}),
    ...(handle.attemptId ? { attemptId: handle.attemptId } : {}),
  }
}
