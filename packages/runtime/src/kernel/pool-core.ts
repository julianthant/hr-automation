import type { RegisteredWorkflow, BatchResult, RunOpts } from './types.js'
import type { Session } from './session.js'
import type { AuthTiming, BatchObserverHandle } from './batch-lifecycle.js'
import { runOneItem } from './run-one-item.js'
import { withBatchLifecycle } from './batch-lifecycle.js'
import { betweenItems, validateAndPrepareItems, callerPreEmitsPending } from './batch-helpers.js'
import type { PerItem } from './batch-helpers.js'
import { log } from '@hr-automation/tracker/log'

export interface WorkerStrategy {
  acquire(index: number): Promise<{ session: Session; authTimings: AuthTiming[] | undefined }>
  release(session: Session): Promise<void>
  teardown?(): Promise<void>
}

export interface PoolStrategyApi {
  makeObserver: (sessionId: string) => BatchObserverHandle
  instance: string
}

export async function runPooledBatch<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  items: TData[],
  opts: RunOpts,
  makeStrategy: (api: PoolStrategyApi) => Promise<WorkerStrategy>,
): Promise<BatchResult> {
  const poolSize = opts.poolSize ?? wf.config.batch?.poolSize ?? 4
  if (!Number.isInteger(poolSize) || poolSize <= 0) {
    throw new Error(`poolSize must be a positive integer; received ${String(poolSize)}`)
  }
  const perItem: PerItem<TData>[] = validateAndPrepareItems(wf, items, opts, (item) =>
    wf.config.schema.parse(item),
  )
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
      trackerDir: opts.trackerDir,
      trackerStub: opts.trackerStub,
    },
    async ({ instance, markTerminated, makeObserver }) => {
      const strategy = await makeStrategy({ makeObserver, instance })
      const queue: PerItem<TData>[] = [...perItem]
      const worker = (index: number) => runWorker({ wf, opts, strategy, queue, result, instance, markTerminated, callerPreEmits }, index)
      try {
        const workerCount = Math.min(poolSize, items.length)
        const settled = await Promise.allSettled(
          Array.from({ length: workerCount }, (_, i) => worker(i)),
        )
        const failures = settled.filter((s): s is PromiseRejectedResult => s.status === 'rejected')
        if (workerCount > 0 && failures.length === workerCount) throw failures[0].reason
        for (const f of failures) {
          log.warn(
            `[Pool] a worker died but siblings completed: ${
              f.reason instanceof Error ? f.reason.message : String(f.reason)
            }`,
          )
        }
      } finally {
        if (strategy.teardown) {
          await strategy
            .teardown()
            .catch((e) => log.warn(`[Pool] teardown failed: ${e instanceof Error ? e.message : String(e)}`))
        }
      }
      return result
    },
  )
}

async function runWorker<TData, TSteps extends readonly string[]>(context: {
  wf: RegisteredWorkflow<TData, TSteps>
  opts: RunOpts
  strategy: WorkerStrategy
  queue: PerItem<TData>[]
  result: BatchResult
  instance: string
  markTerminated: (id: string) => void
  callerPreEmits: boolean
}, index: number) {
  const { wf, opts, strategy, queue, result, instance, markTerminated, callerPreEmits } = context
  const { session, authTimings } = await strategy.acquire(index)
  let firstItem = true
  try {
    while (queue.length > 0) {
      const next = queue.shift()
      if (next === undefined) break
      const { item, itemId, runId } = next
      const preHandler = betweenItems(wf, session, 'Pool W' + index, firstItem)
      firstItem = false
      const r = await runOneItem({
        wf,
        session,
        item,
        itemId,
        runId,
        trackerStub: opts.trackerStub,
        trackerDir: opts.trackerDir,
        callerPreEmits,
        preAssignedInstance: instance,
        authTimings,
        preHandler,
      })
      markTerminated(runId)
      if (r.ok) result.succeeded++
      else {
        result.failed++
        result.errors.push({ item, error: r.error })
      }
    }
  } finally {
    await strategy
      .release(session)
      .catch((e) =>
        log.warn(`[Pool W${index}] session release failed: ${e instanceof Error ? e.message : String(e)}`),
      )
  }
}
