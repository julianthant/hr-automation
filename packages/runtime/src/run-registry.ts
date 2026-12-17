import { setTimeout as sleep } from 'node:timers/promises'
import type { Session } from './kernel/session.js'
import type { ControlDb } from './control-db.js'
import type { ControlTaskStore } from './task-store/index.js'
import type { ControlWorkerStore } from './daemon/worker-store.js'
import { log } from '@hr-automation/tracker/log'
import { errorMessage } from '@hr-automation/domain/errors'

export interface RunControlAudit {
  trackerDir: string
  workerId: string
  taskId: string
  attemptId: string
  controlDb: ControlDb
  taskStore: ControlTaskStore
  workerStore: ControlWorkerStore
}

export interface RunHandle {
  runId: string
  itemId: string
  workflow: string
  controller: AbortController
  session?: Session
  startedAt: number
  source: 'daemon' | 'in-process'
  taskId?: string
  attemptId?: string
  claimGeneration?: number
  control?: RunControlAudit
}

export type CancelOrigin = 'user' | 'shutdown'

export interface CancelOptions {
  reason: string
  origin?: CancelOrigin
  hardKillAfterMs?: number
}

export type CancelResult =
  | { ok: true; alreadyCancelled: boolean; hardKilled: boolean }
  | { ok: false; reason: 'not-found' }

export interface RunRegistry {
  register(handle: RunHandle): void
  get(runId: string): RunHandle | undefined
  list(): RunHandle[]
  unregister(runId: string): void
  cancel(runId: string, opts: CancelOptions): Promise<CancelResult>
  cancelOrigin(runId: string): CancelOrigin | undefined
  claimTerminalWrite(runId: string): boolean
  commitTerminalWrite(runId: string): void
  rollbackTerminalWrite(runId: string): void
  hasTerminalWrite(runId: string): boolean
  releaseTerminalWrite(runId: string): void
}

const DEFAULT_HARD_KILL_AFTER_MS = 5_000
const KILL_CHROME_GRACE_MS = 2_000

export function createRunRegistry(): RunRegistry {
  const handles = new Map<string, RunHandle>()
  const cancelled = new Set<string>()
  const cancelOrigins = new Map<string, CancelOrigin>()
  const terminalWrites = new Map<string, 'reserved' | 'committed'>()
  const register = (handle: RunHandle): void => {
    handles.set(handle.runId, handle)
  }
  const get = (runId: string): RunHandle | undefined => handles.get(runId)
  const list = (): RunHandle[] => Array.from(handles.values())
  const cancelOrigin = (runId: string): CancelOrigin | undefined =>
    cancelOrigins.get(runId)
  const claimTerminalWrite = (runId: string): boolean => {
    if (terminalWrites.has(runId)) return false
    terminalWrites.set(runId, 'reserved')
    return true
  }
  const commitTerminalWrite = (runId: string): void => {
    if (terminalWrites.get(runId) !== 'reserved') {
      throw new Error(`commitTerminalWrite: run ${runId} has no active reservation`)
    }
    terminalWrites.set(runId, 'committed')
  }
  const rollbackTerminalWrite = (runId: string): void => {
    if (terminalWrites.get(runId) === 'reserved') terminalWrites.delete(runId)
  }
  const hasTerminalWrite = (runId: string): boolean => terminalWrites.has(runId)
  const unregister = (runId: string): void => {
    handles.delete(runId)
    cancelled.delete(runId)
    cancelOrigins.delete(runId)
  }
  const releaseTerminalWrite = (runId: string): void => {
    terminalWrites.delete(runId)
  }
  const cancel = createCancellation(handles, cancelOrigins, cancelled)
  return {
    register,
    get,
    list,
    unregister,
    cancel,
    cancelOrigin,
    claimTerminalWrite,
    commitTerminalWrite,
    rollbackTerminalWrite,
    hasTerminalWrite,
    releaseTerminalWrite,
  }
}

function createCancellation(handles: Map<string, RunHandle>, cancelOrigins: Map<string, CancelOrigin>, cancelled: Set<string>) {
  return async (
    runId: string,
    opts: CancelOptions
  ): Promise<CancelResult> => {
    const handle = handles.get(runId)
    if (!handle) return { ok: false, reason: 'not-found' }
    const incomingOrigin = opts.origin ?? 'user'
    if (incomingOrigin === 'shutdown' || cancelOrigins.get(runId) === 'shutdown') {
      cancelOrigins.set(runId, 'shutdown')
    } else {
      cancelOrigins.set(runId, 'user')
    }
    if (cancelled.has(runId)) {
      return { ok: true, alreadyCancelled: true, hardKilled: false }
    }
    cancelled.add(runId)
    if (!handle.controller.signal.aborted) {
      handle.controller.abort(new Error(`cancel requested (${opts.reason})`))
    }
    if (handle.control) {
      writeInProcessCancelAudit(handle)
    }
    const hardKillAfterMs = opts.hardKillAfterMs ?? DEFAULT_HARD_KILL_AFTER_MS
    if (hardKillAfterMs === 0) {
      return { ok: true, alreadyCancelled: false, hardKilled: false }
    }
    const session = handle.session
    if (!session) {
      return { ok: true, alreadyCancelled: false, hardKilled: false }
    }
    const watchdog = await waitForUnregisterOrTimeout(runId, handles, hardKillAfterMs)
    if (watchdog === 'unregistered') {
      return { ok: true, alreadyCancelled: false, hardKilled: false }
    }
    try {
      await session.killChromeHard(KILL_CHROME_GRACE_MS)
    } catch (err) {
      log.warn(
        `[run-registry] killChromeHard failed for ${handle.workflow}/${handle.itemId} runId=${runId}: ${errorMessage(err)}`
      )
    }
    return { ok: true, alreadyCancelled: false, hardKilled: true }
  }
}

async function waitForUnregisterOrTimeout(
  runId: string,
  handles: Map<string, RunHandle>,
  timeoutMs: number,
): Promise<'unregistered' | 'timeout'> {
  const deadline = Date.now() + timeoutMs
  const POLL_MS = 50
  while (Date.now() < deadline) {
    if (!handles.has(runId)) return 'unregistered'
    const remaining = Math.max(0, deadline - Date.now())
    await sleep(Math.min(POLL_MS, remaining))
  }
  return handles.has(runId) ? 'timeout' : 'unregistered'
}

function writeInProcessCancelAudit(handle: RunHandle): void {
  const control = handle.control
  if (!control) return
  try {
    control.workerStore.enqueueWorkerCommand({
      commandType: 'cancel_task',
      workflow: handle.workflow,
      targetWorkerId: control.workerId,
      targetTaskId: control.taskId,
      targetAttemptId: control.attemptId,
      state: 'completed',
      payload: { itemId: handle.itemId, runId: handle.runId, source: 'in-process' },
    })
    const browsers = control.workerStore.listBrowserProcessesForTask({
      taskId: control.taskId,
      attemptId: control.attemptId,
    })
    for (const browser of browsers) {
      const commandId = control.workerStore.enqueueWorkerCommand({
        commandType: 'kill_browser',
        workflow: handle.workflow,
        targetWorkerId: browser.workerId,
        ...(browser.taskId ? { targetTaskId: browser.taskId } : {}),
        ...(browser.attemptId ? { targetAttemptId: browser.attemptId } : {}),
        targetBrowserProcessId: browser.browserProcessId,
        state: 'completed',
        payload: { pid: browser.pid, systemId: browser.systemId, source: 'in-process' },
      })
      control.workerStore.markBrowserProcessKillRequested({
        browserProcessId: browser.browserProcessId,
        commandId,
      })
      try {
        process.kill(browser.pid, 'SIGTERM')
      } catch { log.debug("Browser termination unavailable") }
    }
  } catch (err) {
    log.warn(
      `[run-registry] SQLite control update failed for ${handle.workflow}/${handle.itemId}: ${errorMessage(err)}`,
    )
  }
}

export const runRegistry: RunRegistry = createRunRegistry()

export function terminateRegisteredBrowsers(): void {
  const sessions = new Set(runRegistry.list().map(handle => handle.session))
  for (const session of sessions) {
    if (!session) continue
    try {
      void session.killChromeHard(0).catch(err => log.warn('Browser shutdown failed: ' + errorMessage(err)))
    } catch (err) {
      log.warn('Browser shutdown failed: ' + errorMessage(err))
    }
  }
}

export function _resetRunRegistryForTests(): void {
  for (const handle of runRegistry.list()) {
    runRegistry.unregister(handle.runId)
    runRegistry.releaseTerminalWrite(handle.runId)
  }
}

export function _listRunRegistryForTests(): string[] {
  return runRegistry.list().map((h) => h.runId)
}
