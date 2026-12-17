import type { AuthTiming } from '../kernel/batch-lifecycle.js'
import type { SystemConfig } from '../kernel/types.js'

export function snapshotStartupAuthTimings(
  getAuthTimings: () => AuthTiming[],
  authStepsEnabled: boolean,
): AuthTiming[] | undefined {
  return authStepsEnabled ? getAuthTimings() : undefined
}

export function buildClaimAnchoredAuthTimings(
  systems: readonly SystemConfig[],
  claimTs: number,
): AuthTiming[] {
  return systems.map((sys) => ({
    systemId: sys.id,
    startTs: claimTs,
    endTs: claimTs,
  }))
}

export interface DaemonItemAuthTimingResolver {
  resolveForNextItem: () => AuthTiming[] | undefined
}

export function createDaemonItemAuthTimingResolver(
  getAuthTimings: () => AuthTiming[],
  authStepsEnabled: boolean,
  systems: readonly SystemConfig[],
): DaemonItemAuthTimingResolver {
  const startupAuthTimings = snapshotStartupAuthTimings(getAuthTimings, authStepsEnabled)
  let firstItemClaimed = false
  return {
    resolveForNextItem: (): AuthTiming[] | undefined => {
      if (!authStepsEnabled) return undefined
      if (firstItemClaimed) {
        return buildClaimAnchoredAuthTimings(systems, Date.now())
      }
      firstItemClaimed = true
      return startupAuthTimings
    },
  }
}
