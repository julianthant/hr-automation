import type { RegisteredWorkflow } from './types.js'
import { normalizeDetailField } from './registry.js'
import type { WithTrackedWorkflowOpts } from '../tracked-workflow.js'
import { serializeValue } from '@hr-automation/tracker/jsonl-core'
import { operatorSubjectData } from '@hr-automation/domain/operator-subject'
import { queueTitleData } from '@hr-automation/domain/queue-title'
import { isMemberRowShape, type MemberRowShape } from '@hr-automation/domain/row-archetype'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function toRecord(input: unknown): Record<string, unknown> | null {
  return isPlainObject(input) ? input : null
}

export interface SplitInput {
  cleaned: unknown
  prefilled: Record<string, unknown> | null
  runtimeOptions: { skipSteps?: string[]; preset?: string; rowShape?: MemberRowShape; rootCode?: string; rootTracePrefix?: string } | null
}

export function splitPrefilled(input: unknown): SplitInput {
  if (!isPlainObject(input)) {
    return { cleaned: input, prefilled: null, runtimeOptions: null }
  }
  const hasPrefilled = 'prefilledData' in input
  const hasRuntimeOptions = '__runtimeOptions' in input
  if (!hasPrefilled && !hasRuntimeOptions) {
    return { cleaned: input, prefilled: null, runtimeOptions: null }
  }
  const { prefilledData, __runtimeOptions, ...rest } = input
  const prefilled = isPlainObject(prefilledData) ? prefilledData : null
  const runtimeOptions = isPlainObject(__runtimeOptions)
    ? normalizeRuntimeOptions(__runtimeOptions)
    : null
  return { cleaned: rest, prefilled, runtimeOptions }
}

function normalizeRuntimeOptions(
  raw: Record<string, unknown>,
): { skipSteps?: string[]; preset?: string; rowShape?: MemberRowShape; rootCode?: string; rootTracePrefix?: string } | null {
  const out: { skipSteps?: string[]; preset?: string; rowShape?: MemberRowShape; rootCode?: string; rootTracePrefix?: string } = {}
  const skipSteps = raw.skipSteps
  if (Array.isArray(skipSteps) && skipSteps.every((s): s is string => typeof s === 'string')) {
    if (skipSteps.length > 0) out.skipSteps = [...skipSteps]
  }
  if (typeof raw.preset === 'string' && raw.preset.length > 0) {
    out.preset = raw.preset
  }
  if (isMemberRowShape(raw.rowShape)) {
    out.rowShape = raw.rowShape
  }
  if (typeof raw.rootCode === 'string' && raw.rootCode.length > 0) {
    out.rootCode = raw.rootCode
  }
  if (typeof raw.rootTracePrefix === 'string' && raw.rootTracePrefix.length > 0) {
    out.rootTracePrefix = raw.rootTracePrefix
  }
  return Object.keys(out).length > 0 ? out : null
}

export function buildTrackerOpts<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
): WithTrackedWorkflowOpts {
  return {
    declaredDetailFields: (wf.config.detailFields ?? [])
      .map(normalizeDetailField)
      .map((f) => ({ key: f.key, conditional: f.conditional })),
    nameFn: wf.config.getName,
    idFn: wf.config.getId,
  }
}

export function buildInitialTrackerData<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  input: TData,
): Record<string, string> {
  const initial: Record<string, string> = {}
  if (wf.config.initialData) {
    for (const [key, value] of Object.entries(wf.config.initialData(input))) {
      initial[key] = serializeValue(value, key)
    }
  }
  const subject = wf.config.operatorSubject ? operatorSubjectData(wf.config.operatorSubject(input)) : {}
  const seed = { ...initial, ...subject }
  return { ...seed, ...buildQueueTitleForInput(wf, input, seed) }
}

function buildQueueTitleForInput<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  input: TData,
  seed: Record<string, string>,
): Record<string, string> {
  const config = wf.config.queueTitle
  if (!config) return {}
  if (config.kind === 'single') {
    const title = seed.__subject || seed.__name || wf.config.getName?.(seed) || ''
    return queueTitleData({ kind: 'single', title })
  }
  const title = config.labelFromInput?.(input) ?? config.label ?? wf.config.label ?? wf.config.name
  return queueTitleData({ kind: 'operation', title })
}

export function deriveItemId<TData>(data: TData, fallback: string): string {
  const d = data as unknown as Record<string, unknown>
  for (const key of ['emplId', 'docId', 'email', 'sessionId']) {
    const value = d[key]
    if (typeof value === 'string' && value.length > 0) return value
  }
  return fallback
}
