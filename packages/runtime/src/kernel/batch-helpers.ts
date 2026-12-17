import { log } from '@hr-automation/tracker/log'
import { randomUUID } from 'node:crypto'
import type { RegisteredWorkflow, RunOpts, SystemConfig } from './types.js'
import type { Session } from './session.js'
import { deriveItemId } from './workflow-tracker-data.js'

export interface PerItem<TData> {
  item: TData
  itemId: string
  runId: string
}

export function validateAndPrepareItems<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  items: TData[],
  opts: RunOpts,
  validate: (item: TData) => void,
): PerItem<TData>[] {
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    try {
      validate(item)
    } catch (err) {
      throw new Error(`validation error at item ${i}: ${err instanceof Error ? err.message : String(err)}`, {
        cause: err,
      })
    }
  }
  const itemIdFn =
    opts.deriveItemId ??
    wf.config.deriveItemId ??
    ((item: unknown) => deriveItemId(item, randomUUID()))
  const perItem: PerItem<TData>[] = items.map((item) => ({
    item,
    itemId: itemIdFn(item),
    runId: randomUUID(),
  }))
  const callerPreEmits = Boolean(wf.config.batch?.preEmitPending && opts.onPreEmitPending)
  if (callerPreEmits) {
    for (const { item, runId } of perItem) opts.onPreEmitPending!(item, runId)
  }
  return perItem
}

export function callerPreEmitsPending<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  opts: RunOpts,
): boolean {
  return Boolean(wf.config.batch?.preEmitPending && opts.onPreEmitPending)
}

export async function awaitAllSystemsReady(
  session: Session,
  systems: readonly SystemConfig[],
  opts: { throwIfAllFailed?: boolean } = {},
): Promise<void> {
  const results = await Promise.allSettled(systems.map((sys) => session.page(sys.id)))
  if (opts.throwIfAllFailed && systems.length > 0 && results.every((r) => r.status === 'rejected')) {
    const first = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!
    throw first.reason
  }

}

export function betweenItems<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>, session: Session, label: string, firstItem: boolean,
) {
  const hooks = wf.config.batch?.betweenItems
  if (firstItem || !hooks) return undefined
  return async () => {
    for (const hook of hooks) {
      if (hook === 'reset') {
        const t0 = Date.now()
        await Promise.all(wf.config.systems.map((s) => session.reset(s.id)))
        log.step(`[${label}] Reset systems (took ${Date.now() - t0}ms)`)
      } else if (hook === 'health-check') {
        const results = await Promise.all(wf.config.systems.map(async (s) => ({
          id: s.id,
          ok: await session.healthCheck(s.id),
        })))
        const failed = results.find((result) => !result.ok)
        if (failed) {
          throw new Error(`health-check failed for ${failed.id}`)
        }
      }
    }
  }
}
