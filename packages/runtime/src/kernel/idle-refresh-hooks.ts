import { emitIdleSignal, emitBrowserHealth } from '@hr-automation/tracker/session-events'
import type { SessionObserver } from './types.js'

export function buildIdleRefreshHooks(
  instance: string,
  trackerDir?: string,
): Pick<SessionObserver, 'onIdleTouch' | 'onIdleRefresh'> {
  return {
    onIdleTouch: (systemId) => {
      emitIdleSignal(instance, trackerDir, systemId, 'touch')
    },
    onIdleRefresh: (systemId, phase) => {
      emitIdleSignal(instance, trackerDir, systemId, phase === 'start' ? 'refresh_start' : 'refresh_end')
    },
  }
}

export function buildBrowserHealthHooks(
  instance: string,
  trackerDir?: string,
): Pick<SessionObserver, 'onBrowserHealth'> {
  return {
    onBrowserHealth: (systemId, status, reason, url, paused) => {
      emitBrowserHealth(instance, systemId, systemId, status, reason, trackerDir, url, paused)
    },
  }
}
