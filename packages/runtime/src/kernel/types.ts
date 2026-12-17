import type { Page } from 'playwright'
import type { ZodType } from 'zod'
import type { OperatorSubject } from '@hr-automation/domain/operator-subject'
import type { log } from '@hr-automation/tracker/log'
import type { WorkflowArchetype, WorkflowArchetypeOrResolver } from '@hr-automation/domain/row-archetype'
import type { QueueRowKindOrResolver, InputSubjectOrResolver } from '@hr-automation/domain/queue-row-kind'
import type { DataPoint } from '@hr-automation/domain/data-point'
import type { WorkflowStatusExtensions } from '@hr-automation/domain/queue-row-status'
import type { WorkflowRuntimePolicy } from '@hr-automation/domain/workflow-runtime/types'
import type { WorkflowPresentationConfig } from '@hr-automation/domain/workflow-presentation/types'

export interface SystemConfig {
  id: string
  login?: (
    page: Page,
    instance?: string,
    context?: { abortSignal?: AbortSignal },
  ) => Promise<void>
  prepareLogin?: (page: Page) => Promise<void>
  sessionDir?: string
  resetUrl?: string
  acceptDownloads?: boolean
  deferAuth?: boolean
}

export interface SessionObserver {
  instance?: string
  onBrowserLaunch?: (systemId: string, browserId: string, chromiumPid?: number) => void
  onAuthStart?: (systemId: string, browserId: string) => void
  onAuthComplete?: (systemId: string, browserId: string) => void
  onAuthFailed?: (systemId: string, browserId: string) => void
  onIdleTouch?: (systemId: string) => void
  onIdleRefresh?: (systemId: string, phase: 'start' | 'end') => void
  onBrowserHealth?: (systemId: string, status: 'healthy' | 'unhealthy' | 'refreshing' | 'failed', reason?: string, url?: string, paused?: boolean) => void
}

export interface BatchConfig {
  mode: 'sequential' | 'pool' | 'shared-context-pool'
  poolSize?: number
  betweenItems?: Array<'health-check' | 'reset'>
  preEmitPending?: boolean
}

export type DetailField<TData> =
  | (keyof TData & string)
  | {
      key: string
      label: string
      editable?: boolean
      displayInGrid?: boolean
      multiline?: boolean
      conditional?: boolean
      inputKind?: 'text' | 'id' | 'date'
      group?: string
    }

export type WorkflowQueueTitleConfig<TData> =
  | { kind: 'single' }
  | { kind: 'operation'; label?: string; labelFromInput?: (input: TData) => string | undefined }

export interface WorkflowStepPreset<TSteps extends readonly string[]> {
  id: string
  label: string
  skipSteps: ReadonlyArray<TSteps[number]>
  description?: string
}

export interface WorkflowStepPresetMetadata {
  id: string
  label: string
  skipSteps: string[]
  description?: string
}

export interface WorkflowConfig<TData, TSteps extends readonly string[]> {
  name: string
  version?: string
  label?: string
  archetype?: WorkflowArchetypeOrResolver<TData>
  inputSubject?: InputSubjectOrResolver<TData>
  expandHttpInputs?: (
    inputs: readonly TData[],
    context: { trackerDir?: string },
  ) => Promise<readonly TData[]>
  statusExtensions?: WorkflowStatusExtensions
  code?: string
  category?: string
  iconName?: string
  systems: SystemConfig[]
  steps: TSteps
  schema: ZodType<TData>
  batch?: BatchConfig
  authSteps?: boolean
  detailFields?: Array<DetailField<TData>>
  matchKey?: string
  getName?: (data: Record<string, string>) => string
  getId?: (data: Record<string, string>) => string
  initialData?: (input: TData) => Record<string, unknown>
  queueTitle?: WorkflowQueueTitleConfig<TData>
  presentation?: WorkflowPresentationConfig
  runtimePolicy?: WorkflowRuntimePolicy
  presets?: ReadonlyArray<WorkflowStepPreset<TSteps>>
  deriveItemId?: (input: TData) => string
  operatorSubject?: (input: TData) => OperatorSubject | null | undefined
  handler: (ctx: Ctx<TSteps, TData>, data: TData) => Promise<void>
}

export class CancelledError extends Error {
  readonly cancelled = true as const
  constructor(public readonly stepName: string) {
    super(`Cancelled by user before step '${stepName}'`)
    this.name = 'CancelledError'
  }
}

export interface RetryOpts {
  attempts?: number
  backoffMs?: number
  onAttempt?: (attempt: number, err: unknown) => void
}

export type DelegateRenderAs = "operation" | "preview"

export interface DelegateOpts {
  renderAs?: DelegateRenderAs
  fireAndForget?: boolean
  itemId?: string
  runId?: string
}

export interface DelegateAllOpts extends DelegateOpts {
  concurrency?: number
}

export interface ChildRunResult<_TChildData> {
  workflow: string
  runId: string
  itemId: string
  status: "done" | "failed" | "cancelled" | "pending"
  data?: Record<string, string>
  error?: { message: string; step?: string }
}

export interface Ctx<TSteps extends readonly string[], TData> {
  page(id: string): Promise<Page>
  step<R>(name: TSteps[number], fn: () => Promise<R>): Promise<R>
  markStep(name: TSteps[number]): void
  skipStep(name: TSteps[number]): void
  shouldSkipStep(name: TSteps[number]): boolean
  readonly data: Record<string, unknown>
  parallel<T extends Record<string, () => Promise<unknown>>>(
    tasks: T,
  ): Promise<{ [K in keyof T]: PromiseSettledResult<Awaited<ReturnType<T[K]>>> }>
  parallelAll<T extends Record<string, () => Promise<unknown>>>(
    tasks: T,
  ): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }>
  retry<R>(fn: () => Promise<R>, opts?: RetryOpts): Promise<R>
  updateData(patch: Partial<TData & Record<string, unknown>>): void
  recordData(point: DataPoint | DataPoint[]): void
  session: SessionHandle
  log: typeof log
  isBatch: boolean
  runId: string
  parentRunId?: string
  signal: AbortSignal
  screenshot: ScreenshotFn
  captureAndStampScreenshot(
    label: string,
    dataKey: string,
    opts?: { systems?: string[] },
  ): Promise<void>
  trackerDir?: string
  workflowInstance?: string
  reportPhase(step: string): void
  delegateTo<TChildData, TChildSteps extends readonly string[]>(
    child: RegisteredWorkflow<TChildData, TChildSteps>,
    input: TChildData,
    opts?: DelegateOpts,
  ): Promise<ChildRunResult<TChildData>>
  delegateToAll<TChildData, TChildSteps extends readonly string[]>(
    child: RegisteredWorkflow<TChildData, TChildSteps>,
    inputs: readonly TChildData[],
    opts?: DelegateAllOpts,
  ): Promise<ChildRunResult<TChildData>[]>
}

export interface SessionHandle {
  page(id: string): Promise<Page>
}

export interface WorkflowMetadata {
  name: string
  label: string
  archetype: WorkflowArchetype
  code: string
  category?: string
  iconName?: string
  steps: readonly string[]
  systems: string[]
  detailFields: Array<{ key: string; label: string; editable?: boolean; displayInGrid?: boolean; multiline?: boolean; conditional?: boolean }>
  matchKey?: string
  hasOperatorSubject?: boolean
  runtimePolicy?: WorkflowRuntimePolicy
  presets?: WorkflowStepPresetMetadata[]
  presentation: WorkflowPresentationConfig
}

export interface WorkflowRuntime {
  launch: import('./session.js').LaunchSession
  isDaemonCapable(name: string): boolean
  requireSetup(name: string, omitted?: readonly string[]): void
  runWorkflow<T, S extends readonly string[]>(wf: RegisteredWorkflow<T, S>, data: T, options: RunOpts): Promise<void>
}

export interface RegisteredWorkflow<TData, TSteps extends readonly string[]> {
  runtime: WorkflowRuntime
  config: WorkflowConfig<TData, TSteps>
  metadata: WorkflowMetadata
  archetype: WorkflowArchetypeOrResolver<TData>
  queueRowKind: QueueRowKindOrResolver<TData>
  code: string
}

export interface BatchResult {
  total: number
  succeeded: number
  failed: number
  errors: Array<{ item: unknown; error: string }>
}

export interface RunOpts {
  itemId?: string
  preAssignedRunId?: string
  launchFn?: (opts: {
    system: SystemConfig
  }) => Promise<{ page: import('playwright').Page; context: import('playwright').BrowserContext; browser: import('playwright').Browser | null }>
  trackerStub?: boolean
  onPreEmitPending?: (item: unknown, runId: string) => void
  deriveItemId?: (item: unknown) => string
  trackerDir?: string
  poolSize?: number
  parentRunId?: string
  parentSignal?: AbortSignal
}

export interface ScreenshotOpts {
  kind: 'form' | 'error' | 'manual' | 'step'
  label: string
  systems?: string[]
  pages?: import('playwright').Page[]
  centerSelector?: string
  stitch?: boolean
}
export interface ScreenshotCapture {
  kind: 'form' | 'error' | 'manual' | 'step'
  label: string
  step: string | null
  ts: number
  files: Array<{ system: string; path: string }>
}
export type ScreenshotFn = (opts: ScreenshotOpts) => Promise<ScreenshotCapture>

export interface CaptureFileOpts {
  workflow: string
  itemId: string
  kind: 'form' | 'error' | 'manual' | 'step'
  label: string
  ts: number
  systems?: string[]
  pages?: Page[]
  centerSelector?: string
  stitch?: boolean
}
