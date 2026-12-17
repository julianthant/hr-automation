import { randomUUID } from 'node:crypto'
import type { RegisteredWorkflow, RunOpts, ScreenshotFn } from './types.js'
import type { Session } from './session.js'
import { Stepper } from './stepper.js'
import { withTrackedWorkflow } from '../tracked-workflow.js'
import { emitScreenshotEvent } from '@hr-automation/tracker/jsonl'
import { makeScreenshotFn } from './screenshot.js'
import { log, withLogContext } from '@hr-automation/tracker/log'
import { runRegistry, type RunHandle } from '../run-registry.js'
import { deriveRowArchetype, resolveArchetype } from '@hr-automation/domain/row-archetype'
import { resolveQueueRowKindFromValue } from '@hr-automation/domain/queue-row-kind'
import { buildTraceId } from '@hr-automation/domain/queue-trace-id'
import { findFrozenTraceId } from '@hr-automation/tracker/find-latest-entry'
import { runWorkflowHandler } from './handler-runner.js'
import {
  splitPrefilled,
  buildInitialTrackerData,
  buildTrackerOpts,
  toRecord,
  deriveItemId,
} from './workflow-tracker-data.js'
import { buildSessionObserver } from './session-observer.js'
import {
  registerInProcessControl,
  registerInProcessBrowsers,
  markInProcessControlTerminal,
} from '../daemon/in-process-control.js'

export async function runWorkflow<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  data: TData,
  opts: RunOpts = {},
): Promise<void> {
  const { cleaned: cleanedData, prefilled, runtimeOptions } = splitPrefilled(data)
  const inputForRow = toRecord(data)
  let handlerInput: TData
  try {
    handlerInput = wf.config.schema.parse(cleanedData)
  } catch (err) {
    throw new Error(`validation error: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
  }
  const itemId = opts.itemId ?? wf.config.deriveItemId?.(handlerInput) ?? deriveItemId(handlerInput, randomUUID())
  const context = { wf, opts, itemId, handlerInput, prefilled, runtimeOptions }
  const run = createRunner(context)
  if (opts.trackerStub) return run(() => {}, () => {}, true)
  await withLogContext(wf.config.name, String(itemId), () => trackRun(context, inputForRow, run), opts.trackerDir)
}

interface RunContext<TData, TSteps extends readonly string[]> {
  wf: RegisteredWorkflow<TData, TSteps>
  opts: RunOpts
  itemId: string
  handlerInput: TData
  prefilled: ReturnType<typeof splitPrefilled>['prefilled']
  runtimeOptions: ReturnType<typeof splitPrefilled>['runtimeOptions']
}

function createRunner<TData, TSteps extends readonly string[]>(context: RunContext<TData, TSteps>) {
  const { wf, handlerInput, opts, itemId } = context
  return async (
    setStep: (s: string) => void,
    updateData: (d: Record<string, unknown>) => void,
    installSigint: boolean,
    observer?: import('./types.js').SessionObserver,
    onSessionReady?: (session: Session, runId: string, stepper: Stepper, trackerDir: string | undefined) => void,
    forcedRunId?: string,
    emitSkipped: (step: string) => void = () => {},
    instance?: string,
  ): Promise<void> => {
    const runId = forcedRunId ?? opts.preAssignedRunId ?? randomUUID()
    const { controller, detachParentListener } = linkParentSignal(opts)
    const stepper = new Stepper({
      workflow: wf.config.name,
      itemId: String(itemId),
      runId,
      emitStep: setStep,
      emitData: updateData,
      emitFailed: (step, error) => setStep(`${step}:failed:${error}`),
      emitSkipped,
      signal: controller.signal,
    })
    let inProcessControl: ReturnType<typeof registerInProcessControl> = null
    let registryRegistered = false
    try {
      if (!opts.trackerStub) {
        inProcessControl = registerInProcessControl(wf, handlerInput, String(itemId), runId, opts.trackerDir)
      }
      const session = await wf.runtime.launch(wf.config.systems, {
        launchFn: opts.launchFn,
        observer,
        onReady: (sess) => {
          const handle: RunHandle = {
            runId, itemId: String(itemId), workflow: wf.config.name, controller, session: sess,
            startedAt: Date.now(), source: 'in-process', ...(inProcessControl ? { control: inProcessControl } : {}),
          }
          runRegistry.register(handle)
          registryRegistered = true
          onSessionReady?.(sess, runId, stepper, opts.trackerDir)
        },
      })
      registerInProcessBrowsers(wf, session, inProcessControl)
      await executeSession(context, { installSigint, stepper, setStep, session, runId, controller, instance })
      markInProcessControlTerminal(inProcessControl, true)
    } catch (err) {
      markInProcessControlTerminal(inProcessControl, false, err)
      throw err
    } finally {
      if (detachParentListener) detachParentListener()
      if (registryRegistered) runRegistry.unregister(runId)
      inProcessControl?.controlDb.close()
    }
  }
}

async function trackRun<TData, TSteps extends readonly string[]>(
  context: RunContext<TData, TSteps>, inputForRow: ReturnType<typeof toRecord>, run: ReturnType<typeof createRunner<TData, TSteps>>,
) {
  const { wf, handlerInput, opts, itemId, runtimeOptions } = context
  const seedData = buildInitialTrackerData(wf, handlerInput)
  seedData.queueRowKind = resolveQueueRowKindFromValue(
    wf.queueRowKind,
    handlerInput,
    wf.config.name,
  )
  if (opts.preAssignedRunId) {
    seedData.__traceId =
      findFrozenTraceId({
        workflow: wf.config.name,
        runId: opts.preAssignedRunId,
        ...(opts.trackerDir ? { trackerDir: opts.trackerDir } : {}),
      }) ??
      buildTraceId({
        code: runtimeOptions?.rootCode ?? wf.code,
        runId: opts.preAssignedRunId,
        at: new Date(),
        ...(runtimeOptions?.rootTracePrefix ? { rootPrefix: runtimeOptions.rootTracePrefix } : {}),
      })
  }
  const rowArchetype = deriveRowArchetype(
    resolveArchetype(wf.config, handlerInput),
    opts.parentRunId,
    runtimeOptions?.rowShape ? { memberShape: runtimeOptions.rowShape } : undefined,
  )
  await withTrackedWorkflow(
    wf.config.name,
    String(itemId),
    async (setStep, updateData, _onCleanup, sessionCtx, emitFailed, trackerRunId, emitSkipped) => {
      const screenshotFn = Promise.withResolvers<ScreenshotFn>()
      const observer = buildSessionObserver(wf, sessionCtx, setStep, emitFailed, screenshotFn.promise, opts.trackerDir)
      await run(setStep, updateData, false, observer, (session, runId, stepper, trackerDir) => {
        screenshotFn.resolve(makeScreenshotFn({
          session,
          runId,
          workflow: wf.config.name,
          itemId: String(itemId),
          emit: (ev) => emitScreenshotEvent(ev, { dir: trackerDir }),
          currentStep: () => stepper.getCurrentStep(),
        }))
      }, trackerRunId, emitSkipped, sessionCtx.instance)
    },
    {
      ...buildTrackerOpts(wf),
      preAssignedRunId: opts.preAssignedRunId,
      dir: opts.trackerDir,
      initialData: Object.keys(seedData).length > 0 ? seedData : undefined,
      ...(inputForRow ? { input: inputForRow } : {}),
      ...(opts.parentRunId ? { parentRunId: opts.parentRunId } : {}),
      archetype: rowArchetype,
      traceCode: runtimeOptions?.rootCode ?? wf.code,
      ...(runtimeOptions?.rootTracePrefix ? { rootTracePrefix: runtimeOptions.rootTracePrefix } : {}),
    },
  )
}

async function executeSession<TData, TSteps extends readonly string[]>(context: RunContext<TData, TSteps>, active: {
  installSigint: boolean
  stepper: Stepper
  setStep: (s: string) => void
  session: Session
  runId: string
  controller: AbortController
  instance?: string
}) {
  const { wf, handlerInput, prefilled, opts, runtimeOptions, itemId } = context
  const { installSigint, stepper, setStep, session, runId, controller, instance } = active
  let sigintHandler: (() => void) | null = null
  if (installSigint) {
    sigintHandler = () => {
      try {
        const step = stepper.getCurrentStep() ?? 'sigint'
        setStep(`${step}:failed:interrupted`)
      } catch { log.debug("Interrupted step update failed") }
      session.killChrome().catch(() => { })
      process.exit(1)
    }
    process.on('SIGINT', sigintHandler)
  }
  try {
    await runWorkflowHandler({
      wf,
      session,
      stepper,
      handlerInput,
      prefilled,
      isBatch: false,
      runId,
      ...(opts.parentRunId ? { parentRunId: opts.parentRunId } : {}),
      ...(runtimeOptions?.rootTracePrefix ? { rootTracePrefix: runtimeOptions.rootTracePrefix } : {}),
      itemId: String(itemId),
      trackerDir: opts.trackerDir,
      emitScreenshotEvent: (ev) => emitScreenshotEvent(ev, { dir: opts.trackerDir }),
      signal: controller.signal,
      instance,
    })
  } finally {
    if (sigintHandler) process.off('SIGINT', sigintHandler)
    await session.close()
  }
}

function linkParentSignal(opts: RunOpts) {
  const controller = new AbortController()
  let detachParentListener: (() => void) | null = null
  if (opts.parentSignal) {
    if (opts.parentSignal.aborted) {
      controller.abort(opts.parentSignal.reason ?? new Error('parent cancelled'))
    } else {
      const onParentAbort = (): void => {
        if (!controller.signal.aborted) {
          controller.abort(opts.parentSignal!.reason ?? new Error('parent cancelled'))
        }
      }
      opts.parentSignal.addEventListener('abort', onParentAbort, { once: true })
      detachParentListener = () => {
        opts.parentSignal!.removeEventListener('abort', onParentAbort)
      }
    }
  }
  return { controller, detachParentListener }
}
