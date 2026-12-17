export interface IdleRefreshCadence {

  thresholdMs: number

  tickMs: number
}

export const DEFAULT_IDLE_REFRESH_CADENCE: IdleRefreshCadence = {
  thresholdMs: 5 * 60 * 1000,
  tickMs: 30 * 1000,
}

export const IDLE_REFRESH_SYSTEMS: Readonly<Record<string, IdleRefreshCadence>> = {
  ucpath: DEFAULT_IDLE_REFRESH_CADENCE,
  i9: DEFAULT_IDLE_REFRESH_CADENCE,
  'new-kronos': DEFAULT_IDLE_REFRESH_CADENCE,
}

export function isIdleRefreshSystem(systemId: string): boolean {
  return Object.prototype.hasOwnProperty.call(IDLE_REFRESH_SYSTEMS, systemId)
}

export function idleRefreshCadence(systemId: string): IdleRefreshCadence | undefined {
  return IDLE_REFRESH_SYSTEMS[systemId]
}
