import { type RegisteredWorkflow, CancelledError } from './types.js'
import { buildPendingTrackerData } from '../pending-data.js'
import { deriveRowArchetype, resolveArchetype } from '@hr-automation/domain/row-archetype'
import { resolveQueueRowKindFromValue } from '@hr-automation/domain/queue-row-kind'
import { buildTraceId } from '@hr-automation/domain/queue-trace-id'
import { findFrozenTraceId } from '@hr-automation/tracker/find-latest-entry'
import type { Session } from './session.js'
import { Stepper } from './stepper.js'
import { withTrackedWorkflow } from '../tracked-workflow.js'
import { emitTrackerRow, emitScreenshotEvent, type StampedData } from '@hr-automation/tracker/jsonl'
import { withLogContext, log } from '@hr-automation/tracker/log'
import { classifyError, isBrowserClosedError } from '@hr-automation/domain/errors'
import { splitPrefilled, buildInitialTrackerData, buildTrackerOpts, toRecord } from './workflow-tracker-data.js'
import { runWorkflowHandler } from './handler-runner.js'
import { runRegistry, type RunHandle } from '../run-registry.js'

export interface RunOneItemOpts<TData, TSteps extends readonly string[]> {
  wf: RegisteredWorkflow<TData, TSteps>
  session: Session
  item: unknown
  itemId: string
  runId: string
  trackerStub?: boolean
  trackerDir?: string
  callerPreEmits: boolean
  preHandler?: () => Promise<void>
  preAssignedInstance?: string
  authTimings?: Array<{ systemId: string; startTs: number; endTs: number }>
  isCancelRequested?: () => boolean
  onCancelController?: (controller: AbortController) => void
  parentRunId?: string
  taskId?: string
  attemptId?: string
  runHandleSource?: 'daemon' | 'in-process'
  runHandle?: RunHandle
  runHandleOwner?: 'run-one-item' | 'caller'
}

export type RunOneItemResult =
  | { ok: true }
  | { ok: false; error: string; kind?: 'cancelled' }

interface PreparedItem<TData> {
  handlerInput: TData
  prefilled: ReturnType<typeof splitPrefilled>['prefilled']
  runtimeOptions: ReturnType<typeof splitPrefilled>['runtimeOptions']
  skipStepsSet?: Set<string>
}

export async function runOneItem<TData, TSteps extends readonly string[]>(
  args: RunOneItemOpts<TData, TSteps>,
): Promise<RunOneItemResult> {
  const { session, runId } = args
  const parts = splitPrefilled(args.item)
  let prepared: PreparedItem<TData>
  try {
    prepared = validateItem(args, parts)
  } catch (err) {
    return validationFailure(args, parts, err)
  }
  const registration = registerItem(args)
  const { controller, ownsRunHandle } = registration
  const runInner = (emitters: ItemEmitters) => executeItem(args, prepared, registration, emitters)
  try {
    if (args.trackerStub) {
      await runInner({
        setStep: () => {},
        updateData: () => {},
        emitFailed: () => {},
        emitSkipped: () => {},
        emitScreenshotEvent: () => {},
      })
    } else {
      await runTrackedItem(args, prepared, runInner)
    }
    return { ok: true }
  } catch (err) {
    if (err instanceof CancelledError || (isBrowserClosedError(err) && (controller.signal.aborted || session.hadBrowserDisconnect()))) {
      return { ok: false, kind: 'cancelled', error: err instanceof CancelledError ? err.message : "Cancelled by user before step 'cancelled'" }
    }
    return { ok: false, error: classifyError(err, { systemId: session.pageAccess().system ?? undefined }) }
  } finally {
    if (ownsRunHandle) runRegistry.unregister(runId)
  }
}

function validateItem<TData, TSteps extends readonly string[]>(args: RunOneItemOpts<TData, TSteps>, parts: ReturnType<typeof splitPrefilled>): PreparedItem<TData> {
  const { wf, itemId, runId } = args
  const { cleaned: cleanedItem, prefilled, runtimeOptions } = parts
  let handlerInput: TData
  let skipStepsSet: Set<string> | undefined
  const requested = runtimeOptions?.skipSteps
  wf.runtime.requireSetup(wf.config.name, requested)
  if (requested && requested.length > 0) {
    const declared = new Set<string>(wf.config.steps)
    const unknown = requested.filter((s) => !declared.has(s))
    if (unknown.length > 0) {
      throw new Error(
        `runtimeOptions.skipSteps contains unknown step name(s) for workflow '${wf.config.name}': ${unknown.join(', ')}`,
      )
    }
    skipStepsSet = new Set(requested)
  }
  try {
    handlerInput = wf.config.schema.parse(cleanedItem)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(
      `validation error in runOneItem (workflow=${wf.config.name}, itemId=${itemId}, runId=${runId}): ${msg}`,
      { cause: err },
    )
  }
  return { handlerInput, skipStepsSet, prefilled, runtimeOptions }
}

function validationFailure<TData, TSteps extends readonly string[]>(args: RunOneItemOpts<TData, TSteps>, parts: ReturnType<typeof splitPrefilled>, err: unknown): RunOneItemResult {
  const { wf, session, itemId, runId, trackerDir } = args
  const { cleaned: cleanedItem, runtimeOptions } = parts
  const error = classifyError(err, { systemId: session.pageAccess().system ?? undefined })
  log.error(
    `[runOneItem] pre-registration check failed for ${wf.config.name}/${itemId} (runId=${runId}) — data/config bug, not a browser crash: ${error}`,
  )
  if (!args.trackerStub) {
    let data: StampedData
    try {
      const concreteArchetype = resolveArchetype(wf.config, cleanedItem as TData)
      data = {
        archetype: deriveRowArchetype(
          concreteArchetype,
          args.parentRunId,
          runtimeOptions?.rowShape ? { memberShape: runtimeOptions.rowShape } : undefined,
        ),
      }
    } catch {
      data = { archetype: 'single' }
    }
    emitTrackerRow(
      {
        workflow: wf.config.name,
        timestamp: new Date().toISOString(),
        id: itemId,
        runId,
        status: 'failed',
        data,
        ...(args.parentRunId ? { parentRunId: args.parentRunId } : {}),
        error,
      },
      trackerDir,
    )
  }
  return { ok: false, error }
}

interface ItemEmitters {
  setStep: (step: string) => void
  updateData: (data: Record<string, unknown>) => void
  emitFailed: (step: string, error: string) => void
  emitSkipped: (step: string) => void
  emitScreenshotEvent: Parameters<typeof runWorkflowHandler>[0]['emitScreenshotEvent']
  markCancelledStepOnCancelRequested?: boolean
}

async function executeItem<TData, TSteps extends readonly string[]>(
  args: RunOneItemOpts<TData, TSteps>, prepared: PreparedItem<TData>,
  registration: ReturnType<typeof registerItem>, emitters: ItemEmitters,
) {
  const { wf, session, runId, itemId } = args
  const { handlerInput, runtimeOptions, skipStepsSet, prefilled } = prepared
  const { controller, isCancelRequestedWithAbort } = registration
  const stepper = new Stepper({
    workflow: wf.config.name,
    itemId,
    runId,
    emitStep: emitters.setStep,
    emitData: emitters.updateData,
    emitFailed: emitters.emitFailed,
    emitSkipped: emitters.emitSkipped,
    isCancelRequested: isCancelRequestedWithAbort,
    hadBrowserDisconnect: () => session.hadBrowserDisconnect(),
    signal: controller.signal,
    ...(skipStepsSet ? { skipSteps: skipStepsSet } : {}),
  })
  await runWorkflowHandler({
    wf,
    session,
    stepper,
    isBatch: true,
    runId,
    ...(args.parentRunId ? { parentRunId: args.parentRunId } : {}),
    ...(runtimeOptions?.rootTracePrefix ? { rootTracePrefix: runtimeOptions.rootTracePrefix } : {}),
    itemId,
    handlerInput,
    prefilled,
    trackerDir: args.trackerDir,
    emitScreenshotEvent: emitters.emitScreenshotEvent,
    preHandler: args.preHandler,
    skipCancelledScreenshot: true,
    signal: controller.signal,
    instance: args.preAssignedInstance,
    onPreHandlerError: (err) => {
      if (emitters.markCancelledStepOnCancelRequested && isCancelRequestedWithAbort?.()) {
        emitters.setStep('cancelled')
        throw new CancelledError('cancelled')
      }
      throw err
    },
    mapEscapedHandlerError: (err) => {
      if (!emitters.markCancelledStepOnCancelRequested) return undefined
      if (
        isCancelRequestedWithAbort?.()
        || (isBrowserClosedError(err) && session.hadBrowserDisconnect())
      ) {
        emitters.setStep('cancelled')
        return new CancelledError('cancelled')
      }
      return undefined
    },
  })
}

async function runTrackedItem<TData, TSteps extends readonly string[]>(
  args: RunOneItemOpts<TData, TSteps>, prepared: PreparedItem<TData>, runInner: (emitters: ItemEmitters) => Promise<void>,
) {
  const { wf, itemId, runId, trackerDir, callerPreEmits } = args
  const { stringifiedSeed, rowArchetype, inputForRow } = emitPendingItem(args, prepared)
  if (args.authTimings && args.authTimings.length > 0) {
    for (const { systemId, startTs } of args.authTimings) {
      emitTrackerRow(
        {
          workflow: wf.config.name,
          timestamp: new Date(startTs).toISOString(),
          id: itemId,
          runId,
          status: 'running',
          step: `auth:${systemId}`,
          data: { ...stringifiedSeed, archetype: rowArchetype },
        },
        trackerDir,
      )
    }
  }
  await withLogContext(wf.config.name, itemId, async () => {
    await withTrackedWorkflow(
      wf.config.name,
      itemId,
      async (setStep, updateData, _onCleanup, _sessionCtx, emitFailed, _trackerRunId, emitSkipped) => {
        await runInner({
          setStep,
          updateData,
          emitFailed,
          emitSkipped,
          emitScreenshotEvent: (ev) => emitScreenshotEvent(ev, { dir: trackerDir }),
          markCancelledStepOnCancelRequested: true,
        })
      },
      {
        ...buildTrackerOpts(wf),
        preAssignedRunId: runId,
        preAssignedInstance: args.preAssignedInstance,
        daemonOwnsSignals: args.runHandle?.source === "daemon",
        dir: trackerDir,
        initialData: Object.keys(stringifiedSeed).length > 0 ? stringifiedSeed : undefined,
        ...(callerPreEmits ? {} : (inputForRow ? { input: inputForRow } : {})),
        ...(args.parentRunId ? { parentRunId: args.parentRunId } : {}),
        archetype: rowArchetype,
        suppressTerminalRowOnCancel: () =>
          runRegistry.cancelOrigin(runId) !== undefined,
        claimTerminalWrite: () => runRegistry.claimTerminalWrite(runId),
        commitTerminalWrite: () => runRegistry.commitTerminalWrite(runId),
        rollbackTerminalWrite: () => runRegistry.rollbackTerminalWrite(runId),
      },
    )
  }, trackerDir)
}

function emitPendingItem<TData, TSteps extends readonly string[]>(args: RunOneItemOpts<TData, TSteps>, prepared: PreparedItem<TData>) {
  const { wf, runId, trackerDir, item, callerPreEmits, itemId } = args
  const { handlerInput, runtimeOptions, skipStepsSet } = prepared
  const stringifiedSeed = buildInitialTrackerData(wf, handlerInput)
  const rowArchetype = deriveRowArchetype(
    resolveArchetype(wf.config, handlerInput),
    args.parentRunId,
    runtimeOptions?.rowShape ? { memberShape: runtimeOptions.rowShape } : undefined
  )
  stringifiedSeed.queueRowKind = resolveQueueRowKindFromValue(
    wf.queueRowKind,
    handlerInput,
    wf.config.name
  )
  const frozenTraceId = findFrozenTraceId({ workflow: wf.config.name, runId, ...(trackerDir ? { trackerDir } : {}) }) ??
    buildTraceId({
      code: runtimeOptions?.rootCode ?? wf.code,
      runId,
      at: new Date(),
      ...(runtimeOptions?.rootTracePrefix ? { rootPrefix: runtimeOptions.rootTracePrefix } : {}),
    })
  stringifiedSeed.__traceId = frozenTraceId
  if (runtimeOptions?.preset) {
    stringifiedSeed.__preset = runtimeOptions.preset
  }
  if (runtimeOptions && (runtimeOptions.preset || skipStepsSet)) {
    const presetLabel = runtimeOptions.preset ?? '(custom)'
    const skipList = skipStepsSet ? Array.from(skipStepsSet).join(', ') : '(none)'
    log.step(`Run mode: ${presetLabel} — skipping ${skipList}`)
  }
  const inputForRow = toRecord(item)
  if (!callerPreEmits) {
    const enriched = buildPendingTrackerData({
      workflow: wf,
      input: handlerInput,
      useInitialTrackerSeed: true,
      precomputedSeed: stringifiedSeed,
      nameIdStamp: 'always-on-seed',
      parentRunId: args.parentRunId,
      rowArchetype,
      runId,
      traceId: frozenTraceId,
      ...(runtimeOptions?.rootCode ? { rootCode: runtimeOptions.rootCode } : {}),
    })
    emitTrackerRow(
      {
        workflow: wf.config.name,
        timestamp: new Date().toISOString(),
        id: itemId,
        runId,
        status: 'pending',
        data: enriched,
        ...(inputForRow ? { input: inputForRow } : {}),
        ...(args.parentRunId ? { parentRunId: args.parentRunId } : {}),
      },
      trackerDir
    )
  }
  return { stringifiedSeed, rowArchetype, inputForRow }
}
function registerItem<TData, TSteps extends readonly string[]>(args: RunOneItemOpts<TData, TSteps>) {
  const { wf, session, runId, itemId } = args
  const callerHandle = args.runHandle
  if (callerHandle) {
    if (callerHandle.runId !== runId || callerHandle.itemId !== itemId || callerHandle.workflow !== wf.config.name) {
      throw new Error(
        `runOneItem: supplied RunHandle identity does not match workflow=${wf.config.name} itemId=${itemId} runId=${runId}`
      )
    }
    if (callerHandle.session !== session) {
      throw new Error(`runOneItem: supplied RunHandle for ${runId} belongs to a different Session`)
    }
  }
  const controller = callerHandle?.controller ?? new AbortController()
  args.onCancelController?.(controller)
  const runHandle: RunHandle = callerHandle ?? {
    runId,
    itemId,
    workflow: wf.config.name,
    controller,
    session,
    startedAt: Date.now(),
    source: args.runHandleSource ?? 'daemon',
    ...(args.taskId ? { taskId: args.taskId } : {}),
    ...(args.attemptId ? { attemptId: args.attemptId } : {}),
  }
  const ownsRunHandle = (args.runHandleOwner ?? 'run-one-item') === 'run-one-item'
  if (ownsRunHandle) {
    runRegistry.register(runHandle)
  } else if (runRegistry.get(runId) !== runHandle) {
    throw new Error(`runOneItem: caller-owned RunHandle ${runId} must be registered before handler entry`)
  }
  const isCancelRequestedWithAbort = (): boolean => {
    const callerSays = args.isCancelRequested?.() ?? false
    if (callerSays && !controller.signal.aborted) {
      controller.abort(new Error('cancel requested'))
    }
    return controller.signal.aborted
  }
  return { isCancelRequestedWithAbort, controller, ownsRunHandle }
}
