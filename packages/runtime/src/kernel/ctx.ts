import type { Page } from 'playwright'
import type { Ctx, RetryOpts, ScreenshotFn } from './types.js'
import { CancelledError } from './types.js'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Session } from './session.js'
import type { Stepper } from './stepper.js'
import { log } from '@hr-automation/tracker/log'
import { errorMessage } from '@hr-automation/domain/errors'
import { makeScreenshotFn } from './screenshot.js'
import type { ScreenshotEvent } from './screenshot.js'
import { wrapPageWithSignal } from './page-proxy.js'
import { buildDelegateApi } from '../delegate.js'
import { emitItemStart, emitStepChange } from '@hr-automation/tracker/session-events'
import { findFrozenTraceId } from '@hr-automation/tracker/find-latest-entry'
import { tracePrefix } from '@hr-automation/domain/queue-trace-id'
import { buildDataPointLog } from '@hr-automation/domain/data-point'
import type { DataPoint } from '@hr-automation/domain/data-point'

export interface MakeCtxOpts {
  session: Session
  stepper: Stepper
  isBatch: boolean
  runId: string
  workflow: string
  code?: string
  rootTracePrefix?: string
  itemId: string
  parentRunId?: string
  emitScreenshotEvent: (event: ScreenshotEvent) => void
  trackerDir?: string
  signal: AbortSignal
  instance?: string
}

function isCancellationError(err: unknown): boolean {
  if (err instanceof CancelledError) return true
  if (err && typeof err === 'object') {
    const name = (err as { name?: unknown }).name
    if (name === 'AbortError') return true
    const code = (err as { code?: unknown }).code
    if (code === 'ABORT_ERR' || code === 20) return true
  }
  return false
}

async function retry<R>(
  fn: () => Promise<R>,
  opts: RetryOpts = {},
  signal?: AbortSignal,
): Promise<R> {
  const attempts = opts.attempts ?? 3
  const backoffMs = opts.backoffMs ?? 1000
  let lastErr: unknown
  for (let i = 1; i <= attempts; i++) {
    signal?.throwIfAborted()
    try {
      return await fn()
    } catch (err) {
      if (signal?.aborted || isCancellationError(err)) throw err
      lastErr = err
      opts.onAttempt?.(i, err)
      if (i < attempts && backoffMs > 0) {
        await sleep(backoffMs * i, undefined, signal ? { signal } : undefined)
      }
    }
  }
  throw lastErr
}

export async function tryScreenshot(
  ctx: Ctx<readonly string[], Record<string, unknown>>,
  label: string,
): Promise<void> {
  try {
    await ctx.screenshot({ kind: 'error', label })
  } catch { log.debug("Error screenshot unavailable") }
}

export function makeCtx<TSteps extends readonly string[], TData>(
  opts: MakeCtxOpts,
): Ctx<TSteps, TData> {
  const { session, stepper, isBatch, runId, workflow, code, rootTracePrefix, itemId, parentRunId, emitScreenshotEvent, trackerDir, signal, instance } = opts
  session.setIdleRefreshGuard(() => stepper.isInsideStep())
  const reportPhase = createPhaseReporter(instance, itemId, trackerDir, workflow)
  const screenshot = createScreenshot(session, runId, workflow, itemId, emitScreenshotEvent, stepper)
  const delegateApi = createDelegation(workflow, runId, trackerDir, rootTracePrefix, signal, code)
  const page = async (id: string): Promise<Page> => {
    const raw = await session.page(id)
    return wrapPageWithSignal(raw, signal, (poisoned) => session.poisonPage(id, poisoned))
  }
  const recordData = (point: DataPoint | DataPoint[]): void => {
    const points = Array.isArray(point) ? point : [point]
    const step = stepper.getCurrentStep()
    for (const p of points) {
      log.step(buildDataPointLog(p, step))
    }
  }
  const ctx = {
    page,
    step: <R>(name: string, fn: () => Promise<R>) => stepper.step(name, fn),
    markStep: (name: string) => stepper.markStep(name),
    skipStep: (name: string) => stepper.skipStep(name),
    shouldSkipStep: (name: string) => stepper.shouldSkipStep(name),
    parallel: <T extends Record<string, () => Promise<unknown>>>(tasks: T) => stepper.parallel(tasks),
    parallelAll: <T extends Record<string, () => Promise<unknown>>>(tasks: T) => stepper.parallelAll(tasks),
    retry: <R>(fn: () => Promise<R>, opts?: RetryOpts) => retry(fn, opts, signal),
    updateData: (patch: Record<string, unknown>) => stepper.updateData(patch),
    recordData,
    session: {
      page,
    },
    log,
    isBatch,
    runId,
    parentRunId,
    signal,
    screenshot,
    trackerDir,
    workflowInstance: instance,
    reportPhase,
    delegateTo: delegateApi.delegateTo,
    delegateToAll: delegateApi.delegateToAll,
  }
  installCapture(ctx, stepper)
  Object.defineProperty(ctx, 'data', {
    get: () => stepper.getData(),
    enumerable: true,
  })
  return ctx as unknown as Ctx<TSteps, TData>
}

function installCapture(ctx: { screenshot: ScreenshotFn }, stepper: Stepper) {
  Object.assign(ctx, {
    captureAndStampScreenshot: async (
      label: string,
      dataKey: string,
      opts?: { systems?: string[]}
    ) => {
      try {
        const cap = await ctx.screenshot({
          kind: 'form',
          label,
          ...(opts?.systems ? { systems: opts.systems } : {}),
        })
        const wanted = opts?.systems?.[0]
        const file = wanted ? cap.files?.find((f) => f.system === wanted) : cap.files?.[0]
        if (wanted && !file) {
          log.warn(
            `Screenshot capture for "${label}": requested system "${wanted}" produced no file — not stamping ${dataKey} with a different system's screenshot`
          )
        } else {
          const filename = file?.path.split('/').pop()
          if (filename) stepper.updateData({ [dataKey]: filename })
        }
      } catch (err) {
        log.warn(`Screenshot capture failed for ${label}: ${errorMessage(err)}`)
      }
    },
  })
}

function createDelegation(workflow: string, runId: string, trackerDir: string | undefined, rootTracePrefix: string | undefined, signal: AbortSignal, code: string | undefined) {
  const ownFrozen = findFrozenTraceId({ workflow, runId, ...(trackerDir ? { trackerDir } : {}) })
  const forwardRootTracePrefix = rootTracePrefix ??
    (ownFrozen ? tracePrefix(ownFrozen) : undefined)
  const delegateApi = buildDelegateApi({
    runId,
    trackerDir,
    signal,
    ...(code ? { code } : {}),
    ...(forwardRootTracePrefix ? { rootTracePrefix: forwardRootTracePrefix } : {}),
  })
  return delegateApi
}

function createScreenshot(session: Session, runId: string, workflow: string, itemId: string, emitScreenshotEvent: (event: ScreenshotEvent) => void, stepper: Stepper) {
  const screenshotBase = makeScreenshotFn({
    session,
    runId,
    workflow,
    itemId,
    emit: emitScreenshotEvent,
    currentStep: () => stepper.getCurrentStep(),
  })
  const screenshot: typeof screenshotBase = async (opts) => {
    stepper.noteExplicitScreenshot()
    return screenshotBase(opts)
  }
  return screenshot
}

function createPhaseReporter(instance: string | undefined, itemId: string, trackerDir: string | undefined, workflow: string) {
  let phaseItemStarted = false
  let lastReportedPhase: string | null = null
  const reportPhase = (step: string): void => {
    if (!instance) return
    if (!phaseItemStarted) {
      emitItemStart(instance, itemId, trackerDir)
      phaseItemStarted = true
    }
    if (step !== lastReportedPhase) {
      emitStepChange(instance, step, trackerDir, workflow)
      lastReportedPhase = step
    }
  }
  return reportPhase
}
