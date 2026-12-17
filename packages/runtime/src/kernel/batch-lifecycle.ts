import type { RegisteredWorkflow, SessionObserver, SystemConfig } from './types.js'
import { emitTrackerRow, type StampedData } from '@hr-automation/tracker/jsonl'
import {
  deriveRowArchetype,
  resolveArchetypeFromValue,
  type WorkflowArchetype,
  type WorkflowArchetypeOrResolver,
} from '@hr-automation/domain/row-archetype'
import { buildPendingTrackerData } from '../pending-data.js'
import {
  generateInstanceName,
  emitWorkflowStart,
  emitWorkflowEnd,
  emitSessionCreate,
  emitBrowserLaunch,
  emitAuthStart,
  emitAuthComplete,
  emitAuthFailed,
} from '@hr-automation/tracker/session-events'
import { buildIdleRefreshHooks, buildBrowserHealthHooks } from './idle-refresh-hooks.js'
import { log } from '@hr-automation/tracker/log'

export interface AuthTiming {
  systemId: string
  startTs: number
  endTs: number
}

export interface BatchObserverHandle {
  observer: SessionObserver
  getAuthTimings: () => AuthTiming[]
}

export function createBatchObserver(
  instance: string,
  sessionId: string,
  trackerDir?: string,
  suppressEvents = false,
): BatchObserverHandle {
  const timings: AuthTiming[] = []
  const pendingStart = new Map<string, number>()
  let registeredSession = sessionId === '1'
  const observer: SessionObserver = {
    instance,
    onBrowserLaunch: (systemId, browserId, chromiumPid) => {
      if (suppressEvents) return
      if (!registeredSession) {
        emitSessionCreate(instance, sessionId, trackerDir)
        registeredSession = true
      }
      emitBrowserLaunch(instance, sessionId, browserId, systemId, trackerDir, chromiumPid)
    },
    onAuthStart: (systemId, browserId) => {
      pendingStart.set(systemId, Date.now())
      if (suppressEvents) return
      emitAuthStart(instance, browserId, systemId, trackerDir)
    },
    onAuthComplete: (systemId, browserId) => {
      const startTs = pendingStart.get(systemId) ?? Date.now()
      pendingStart.delete(systemId)
      timings.push({ systemId, startTs, endTs: Date.now() })
      if (suppressEvents) return
      emitAuthComplete(instance, browserId, systemId, trackerDir)
    },
    onAuthFailed: (systemId, browserId) => {
      const startTs = pendingStart.get(systemId) ?? Date.now()
      pendingStart.delete(systemId)
      timings.push({ systemId, startTs, endTs: Date.now() })
      if (suppressEvents) return
      emitAuthFailed(instance, browserId, systemId, trackerDir)
    },
    ...(suppressEvents ? {} : buildIdleRefreshHooks(instance, trackerDir)),
    ...(suppressEvents ? {} : buildBrowserHealthHooks(instance, trackerDir)),
  }
  return {
    observer,
    getAuthTimings: () => timings.slice(),
  }
}

export interface BatchLifecycleOpts<TData = unknown> {
  workflow: string
  archetype: WorkflowArchetypeOrResolver<TData>
  wf?: RegisteredWorkflow<TData, readonly string[]>
  systems?: SystemConfig[]
  perItem: Array<{ item: unknown; itemId: string; runId: string; parentRunId?: string }>
  trackerDir?: string
  ownSigint?: boolean
  preAssignedInstance?: string
  trackerStub?: boolean
}

export interface BatchLifecycleCtx {
  instance: string
  markTerminated: (runId: string) => void
  makeObserver: (sessionId: string) => BatchObserverHandle
}

export async function withBatchLifecycle<TData, R>(
  opts: BatchLifecycleOpts<TData>,
  body: (ctx: BatchLifecycleCtx) => Promise<R>,
): Promise<R> {
  const stub = opts.trackerStub === true
  const instance = opts.preAssignedInstance ?? generateInstanceName(opts.workflow, opts.trackerDir)
  if (!stub) {
    emitWorkflowStart(instance, opts.trackerDir)
    emitSessionCreate(instance, '1', opts.trackerDir)
  }
  const terminated = new Set<string>()
  const markTerminated = (runId: string): void => {
    terminated.add(runId)
  }
  let workflowClosed = false
  const closeWorkflow = (status: 'done' | 'failed'): void => {
    if (workflowClosed) return
    workflowClosed = true
    if (!stub) emitWorkflowEnd(instance, status, opts.trackerDir)
  }
  const fanoutFailed = createFailureFanout<TData>(opts, stub, terminated)
  const ownSigint = opts.ownSigint !== false
  const sigintHandler: (() => void) | null = ownSigint
    ? (): void => {
        fanoutFailed('Process terminated (SIGINT)')
        closeWorkflow('failed')
        process.exit(130)
      }
    : null
  if (sigintHandler) process.on('SIGINT', sigintHandler)
  const makeObserver = (sessionId: string): BatchObserverHandle =>
    createBatchObserver(instance, sessionId, opts.trackerDir, stub)
  try {
    const result = await body({ instance, markTerminated, makeObserver })
    closeWorkflow('done')
    return result
  } catch (err) {
    const noProgress = terminated.size === 0
    const errorMessage = err instanceof Error ? err.message : String(err)
    const firstSystem = opts.systems?.[0]?.id
    fanoutFailed(
      noProgress ? `Auth failed: ${errorMessage}` : errorMessage,
      noProgress && firstSystem ? `auth:${firstSystem}` : undefined,
    )
    closeWorkflow('failed')
    throw err
  } finally {
    if (sigintHandler) process.off('SIGINT', sigintHandler)
  }
}

function createFailureFanout<TData>(opts: BatchLifecycleOpts<TData>, stub: boolean, terminated: Set<string>) {
  const buildRowData = (item: unknown, parentRunId: string | undefined): StampedData => {
    const concreteArchetype: WorkflowArchetype = typeof opts.archetype === 'function'
      ? resolveArchetypeFromValue(opts.archetype, item as TData, opts.workflow)
      : opts.archetype
    const archetype = deriveRowArchetype(concreteArchetype, parentRunId)
    if (!opts.wf) {
      return { archetype }
    }
    try {
      const data = buildPendingTrackerData({
        workflow: opts.wf,
        input: item as TData,
        useInitialTrackerSeed: true,
        nameIdStamp: 'always-on-seed',
        parentRunId,
      })
      return data
    } catch (err) {
      log.warn(
        `[batch-lifecycle] buildRowData fallback for ${opts.wf?.config.name ?? '<unknown>'}: ${err instanceof Error ? err.message : String(err)}`
      )
      return { archetype }
    }
  }
  const fanoutFailed = (errorMessage: string, step?: string): void => {
    if (stub) {
      for (const { runId } of opts.perItem) terminated.add(runId)
      return
    }
    const now = new Date().toISOString()
    for (const { item, itemId, runId, parentRunId } of opts.perItem) {
      if (terminated.has(runId)) continue
      terminated.add(runId)
      emitTrackerRow(
        {
          workflow: opts.workflow,
          timestamp: now,
          id: itemId,
          runId,
          status: 'failed',
          ...(parentRunId ? { parentRunId } : {}),
          ...(step ? { step } : {}),
          data: buildRowData(item, parentRunId),
          error: errorMessage,
        },
        opts.trackerDir
      )
    }
  }
  return fanoutFailed
}
