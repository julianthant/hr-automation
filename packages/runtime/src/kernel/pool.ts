import type { RegisteredWorkflow, BatchResult, RunOpts } from './types.js'
import { awaitAllSystemsReady } from './batch-helpers.js'
import { runPooledBatch } from './pool-core.js'
import { log } from '@hr-automation/tracker/log'

export async function runWorkflowPool<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  items: TData[],
  opts: RunOpts = {},
): Promise<BatchResult> {
  return runPooledBatch(wf, items, opts, async ({ makeObserver }) => ({
    async acquire(index: number) {
      const logPrefix = `[Pool W${index}]`
      log.step(`${logPrefix} Starting`)
      const { observer, getAuthTimings } = makeObserver(`w${index}`)
      const session = await wf.runtime.launch(wf.config.systems, {
        launchFn: opts.launchFn,
        observer,
      })
      try {
        await awaitAllSystemsReady(session, wf.config.systems, { throwIfAllFailed: true })
      } catch (e) {
        await session.close().catch(() => {})
        throw e
      }
      const authTimings = wf.config.authSteps !== false ? getAuthTimings() : undefined
      log.success(`${logPrefix} Session ready`)
      return { session, authTimings }
    },
    release: (session) => session.close(),
  }))
}
