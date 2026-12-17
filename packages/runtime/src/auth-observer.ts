import { log } from "@hr-automation/tracker/log";
import type { SessionObserver, ScreenshotFn } from './kernel/types.js'

export interface AuthObserverDeps {
  emitStep: (stepName: string) => void
  emitFailed: (stepName: string, error: string) => void
  screenshot: ScreenshotFn
}

export function makeAuthObserver(deps: AuthObserverDeps): SessionObserver {
  return {
    onAuthStart: (systemId) => {
      deps.emitStep(`auth:${systemId}`)
    },
    onAuthComplete: (systemId) => {
      deps.emitStep(`auth:${systemId}`)
    },
    onAuthFailed: async (systemId) => {
      const stepName = `auth:${systemId}`
      deps.emitFailed(stepName, 'auth failed')
      try { await deps.screenshot({ kind: 'error', label: stepName }) } catch { log.debug("Error screenshot unavailable") }
    },
  }
}
