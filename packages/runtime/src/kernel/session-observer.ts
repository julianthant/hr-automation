import type { RegisteredWorkflow } from './types.js'
import { makeAuthObserver } from '../auth-observer.js'
import type { ScreenshotFn } from './types.js'
import { buildIdleRefreshHooks, buildBrowserHealthHooks } from './idle-refresh-hooks.js'

export function buildSessionObserver<TData, TSteps extends readonly string[]>(
  wf: RegisteredWorkflow<TData, TSteps>,
  sessionCtx: import('../tracked-workflow.js').SessionContext,
  setStep: (step: string) => void,
  emitFailed: (step: string, error: string) => void = () => {},
  screenshotFnPromise: Promise<ScreenshotFn> = Promise.resolve(
    async () => ({ kind: 'error', label: '', step: null, ts: Date.now(), files: [] }),
  ),
  trackerDir?: string,
): import('./types.js').SessionObserver {
  const sessionId = '1'
  let registered = false
  const effectiveSteps = new Set<string>(wf.metadata.steps)
  const authObs = makeAuthObserver({
    emitStep: (stepName) => {
      if (effectiveSteps.has(stepName)) setStep(stepName)
    },
    emitFailed: (stepName, error) => {
      if (effectiveSteps.has(stepName)) emitFailed(stepName, error)
    },
    screenshot: async (opts) => (await screenshotFnPromise)(opts),
  })
  return {
    instance: sessionCtx.instance,
    onBrowserLaunch: (systemId, browserId) => {
      if (!registered) {
        sessionCtx.registerSession(sessionId)
        registered = true
      }
      sessionCtx.registerBrowser(sessionId, browserId, systemId)
    },
    onAuthStart: (systemId, browserId) => {
      authObs.onAuthStart!(systemId, browserId)
      sessionCtx.setAuthState(browserId, systemId, 'start')
    },
    onAuthComplete: (systemId, browserId) => {
      authObs.onAuthComplete!(systemId, browserId)
      sessionCtx.setAuthState(browserId, systemId, 'complete')
    },
    onAuthFailed: (systemId, browserId) => {
      void authObs.onAuthFailed!(systemId, browserId)
      sessionCtx.setAuthState(browserId, systemId, 'failed')
    },
    ...buildIdleRefreshHooks(sessionCtx.instance, trackerDir),
    ...buildBrowserHealthHooks(sessionCtx.instance, trackerDir),
  }
}
