import type { RegisteredWorkflow, BatchResult, RunOpts } from './types.js'
import { awaitAllSystemsReady } from './batch-helpers.js'
import { runPooledBatch } from './pool-core.js'

export async function runWorkflowSharedContextPool<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  items: TData[],
  opts: RunOpts = {},
): Promise<BatchResult> {
  return runPooledBatch(wf, items, opts, async ({ makeObserver }) => {
    const { observer, getAuthTimings } = makeObserver('1')
    const parent = await wf.runtime.launch(wf.config.systems, {
      launchFn: opts.launchFn,
      observer,
    })
    try {
      await awaitAllSystemsReady(parent, wf.config.systems, { throwIfAllFailed: true })
    } catch (e) {
      await parent.close().catch(() => {})
      throw e
    }
    const authTimings = wf.config.authSteps !== false ? getAuthTimings() : undefined
    return {
      acquire: async () => ({ session: parent.forWorker(), authTimings }),
      release: (session) => session.closeWorkerPages(),
      teardown: () => parent.close(),
    }
  })
}
