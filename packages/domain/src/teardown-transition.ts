export type TeardownFailReason = 'no-responsive-peer' | 'no-daemon'

export type TeardownAction =
  | { kind: 'reassign' }
  | { kind: 'fail'; reason: TeardownFailReason }
  | { kind: 'cancel' }

export interface TeardownTransitionArgs {
  reassignInFlight: boolean
  forceShutdown: boolean
  hasTaskId: boolean
  responsivePeerCount: number
  pidAlivePeerCount: number
}

export function resolveTeardownTransition(args: TeardownTransitionArgs): TeardownAction {
  const { reassignInFlight, forceShutdown, hasTaskId, responsivePeerCount, pidAlivePeerCount } = args
  if (reassignInFlight && responsivePeerCount > 0 && hasTaskId) return { kind: 'reassign' }
  if (reassignInFlight && pidAlivePeerCount > 0) return { kind: 'fail', reason: 'no-responsive-peer' }
  if (forceShutdown) return { kind: 'fail', reason: 'no-daemon' }
  return { kind: 'cancel' }
}
