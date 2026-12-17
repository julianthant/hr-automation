import type {
  WorkflowConfig,
  WorkflowRuntime,
  RegisteredWorkflow,
  WorkflowMetadata,
  WorkflowStepPreset,
  WorkflowStepPresetMetadata,
  RunOpts,
  BatchResult,
} from './types.js'
import { defaultPresentationFromMetadata, mergePresentation } from '@hr-automation/domain/workflow-presentation/resolve'
import type { WorkflowArchetype, WorkflowArchetypeOrResolver } from '@hr-automation/domain/row-archetype'
import type { QueueRowKindOrResolver } from '@hr-automation/domain/queue-row-kind'
import { queueRowKindFromInputSubject } from '@hr-automation/domain/queue-row-kind'
import { register, getAll, autoLabel, normalizeDetailField } from './registry.js'
import { setWorkflowRuntimePolicy } from '@hr-automation/domain/workflow-runtime/registry'
import { registerWorkflowStatusExtensions } from '@hr-automation/domain/queue-row-status'
import { log } from '@hr-automation/tracker/log'
import { runWorkflowPool } from './pool.js'
import { runWorkflowSharedContextPool } from './shared-context-pool.js'
import { withBatchLifecycle } from './batch-lifecycle.js'
import { betweenItems, validateAndPrepareItems, callerPreEmitsPending, awaitAllSystemsReady } from './batch-helpers.js'
import { runOneItem } from './run-one-item.js'
import { splitPrefilled } from './workflow-tracker-data.js'

export { runOneItem } from './run-one-item.js'
export type { RunOneItemOpts, RunOneItemResult } from './run-one-item.js'
export {
  toRecord,
  splitPrefilled,
  buildTrackerOpts,
  buildInitialTrackerData,
  deriveItemId,
} from './workflow-tracker-data.js'
export { buildSessionObserver } from './session-observer.js'
export { runWorkflow } from './run-workflow.js'

function validateAndNormalizePresets<TSteps extends readonly string[]>(
  workflowName: string,
  steps: TSteps,
  presets: ReadonlyArray<WorkflowStepPreset<TSteps>>,
): WorkflowStepPresetMetadata[] {
  const declaredSteps = new Set<string>(steps)
  const seenIds = new Set<string>()
  return presets.map((p, i) => {
    if (!p.id || typeof p.id !== 'string') {
      throw new Error(`defineWorkflow('${workflowName}'): presets[${i}].id must be a non-empty string`)
    }
    if (p.id === 'full') {
      throw new Error(
        `defineWorkflow('${workflowName}'): presets[${i}].id 'full' is reserved for the implicit default preset; choose another id`,
      )
    }
    if (seenIds.has(p.id)) {
      throw new Error(`defineWorkflow('${workflowName}'): duplicate preset id '${p.id}'`)
    }
    seenIds.add(p.id)
    if (!p.label || typeof p.label !== 'string') {
      throw new Error(`defineWorkflow('${workflowName}'): presets[${i}].label must be a non-empty string`)
    }
    const skipStepsRuntime: unknown = p.skipSteps
    if (!Array.isArray(skipStepsRuntime) || skipStepsRuntime.length === 0) {
      throw new Error(
        `defineWorkflow('${workflowName}'): presets[${i}] ('${p.id}').skipSteps must be a non-empty array`,
      )
    }
    const unknown = p.skipSteps.filter((s) => !declaredSteps.has(s))
    if (unknown.length > 0) {
      throw new Error(
        `defineWorkflow('${workflowName}'): preset '${p.id}' references unknown step(s): ${unknown.join(', ')}. ` +
        `Declared steps: ${[...declaredSteps].join(', ')}`,
      )
    }
    return {
      id: p.id,
      label: p.label,
      skipSteps: [...p.skipSteps],
      ...(p.description ? { description: p.description } : {}),
    }
  })
}

export function defineWorkflow<TData, TSteps extends readonly string[]>(
  config: WorkflowConfig<TData, TSteps>,
  runtime: WorkflowRuntime,
): RegisteredWorkflow<TData, TSteps> {
  const authPrefix =
    config.authSteps === false ? [] : config.systems.map((s) => `auth:${s.id}`)
  const effectiveSteps: readonly string[] = [...authPrefix, ...config.steps]
  const archetype: WorkflowArchetypeOrResolver<TData> =
    config.archetype ?? (config.batch ? 'operation' : 'single')
  const metadataArchetype: WorkflowArchetype =
    typeof archetype === 'function'
      ? (config.batch ? 'operation' : 'single')
      : archetype
  const queueRowKind: QueueRowKindOrResolver<TData> = queueRowKindFromInputSubject(
    config.inputSubject ?? 'name',
  )
  const code = (config.code ?? config.name.slice(0, 2)).toLowerCase()
  if (config.code !== undefined) {
    const codeCollision = getAll().find((m) => m.code === code && m.name !== config.name)
    if (codeCollision) {
      log.warn(
        `defineWorkflow('${config.name}'): code '${code}' is already used by workflow '${codeCollision.name}'. ` +
        `Trace-id prefixes should be unique — set an explicit, distinct 'code' on one of these workflows.`,
      )
    }
  }
  const presetsMetadata = config.presets
    ? validateAndNormalizePresets(config.name, config.steps, config.presets)
    : undefined
  const metadata: WorkflowMetadata = {
    name: config.name,
    label: config.label ?? autoLabel(config.name),
    archetype: metadataArchetype,
    code,
    steps: effectiveSteps,
    systems: config.systems.map((s) => s.id),
    detailFields: (config.detailFields ?? []).map(normalizeDetailField),
    ...(config.category ? { category: config.category } : {}),
    ...(config.iconName ? { iconName: config.iconName } : {}),
    ...(config.matchKey ? { matchKey: config.matchKey } : {}),
    hasOperatorSubject: Boolean(config.operatorSubject),
    ...(config.runtimePolicy ? { runtimePolicy: config.runtimePolicy } : {}),
    ...(presetsMetadata && presetsMetadata.length > 0 ? { presets: presetsMetadata } : {}),
    presentation: mergePresentation(
      defaultPresentationFromMetadata({
        inputSubject: typeof config.inputSubject === 'string' ? config.inputSubject : undefined,
        archetype: metadataArchetype,
      }),
      config.presentation,
    ),
  }
  if (config.runtimePolicy) {
    setWorkflowRuntimePolicy(config.name, config.runtimePolicy)
  }
  if (config.statusExtensions) {
    registerWorkflowStatusExtensions(config.name, config.statusExtensions)
  }
  register(metadata)
  return { runtime, config: { ...config, archetype, code }, metadata, archetype, queueRowKind, code }
}

export async function runWorkflowBatch<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  items: TData[],
  opts: RunOpts = {},
): Promise<BatchResult> {
  const batch = wf.config.batch
  if (batch?.mode === 'pool') return runWorkflowPool(wf, items, opts)
  if (batch?.mode === 'shared-context-pool') return runWorkflowSharedContextPool(wf, items, opts)
  const perItem = validateAndPrepareItems(wf, items, opts, (item) => {
    const { cleaned } = splitPrefilled(item)
    wf.config.schema.parse(cleaned)
  })
  const callerPreEmits = callerPreEmitsPending(wf, opts)
  const result: BatchResult = { total: items.length, succeeded: 0, failed: 0, errors: [] }
  return withBatchLifecycle(
    {
      workflow: wf.config.name,
      wf,
      archetype: wf.archetype,
      systems: wf.config.systems,
      perItem: perItem.map(({ item, itemId, runId }) => ({
        item,
        itemId,
        runId,
        ...(opts.parentRunId ? { parentRunId: opts.parentRunId } : {}),
      })),
      trackerDir: opts.trackerDir, trackerStub: opts.trackerStub,
    },
    async ({ instance, markTerminated, makeObserver }) => {
      const { observer, getAuthTimings } = makeObserver('1')
      const session = await wf.runtime.launch(wf.config.systems, {
        launchFn: opts.launchFn,
        observer,
      })
      await awaitAllSystemsReady(session, wf.config.systems)
      const authTimings = wf.config.authSteps !== false ? getAuthTimings() : undefined
      try {
        for (let i = 0; i < perItem.length; i++) {
          const { item, itemId, runId } = perItem[i]
          log.step(`[Batch] Item ${i + 1}/${perItem.length}: itemId='${itemId}'`)
          const r = await runOneItem({
            wf, session, item, itemId, runId,
            trackerStub: opts.trackerStub,
            trackerDir: opts.trackerDir,
            callerPreEmits,
            preHandler: betweenItems(wf, session, 'Batch', i === 0),
            preAssignedInstance: instance,
            authTimings,
          })
          markTerminated(runId)
          if (r.ok) result.succeeded++
          else { result.failed++; result.errors.push({ item, error: r.error }) }
        }
      } finally {
        await session.close()
      }
      return result
    },
  )
}
