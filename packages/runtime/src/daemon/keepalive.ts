import type { Session } from '../kernel/session.js'
import type { SystemConfig } from '../kernel/types.js'
import { log } from '@hr-automation/tracker/log'

export interface KeepaliveOpts {
  instanceId: string
  session: Session
  systems: readonly SystemConfig[]
  recoverOrphanedClaims: () => Promise<number>
}

export async function runKeepaliveTick(opts: KeepaliveOpts): Promise<void> {
  const { instanceId, session, systems, recoverOrphanedClaims } = opts
  try {
    await recoverOrphanedClaims()
  } catch (e) {
    log.warn(
      `[Daemon ${instanceId}] keepalive orphan recovery failed: ${
        e instanceof Error ? e.message : String(e)
      }`,
    )
  }
  await Promise.allSettled(
    systems.map(async (sys) => {
      try {
        const ok = await session.healthCheck(sys.id)
        if (!ok) {
          log.warn(
            `[Daemon ${instanceId}] healthCheck(${sys.id}) failed — next claim may re-auth`,
          )
        }
      } catch (e) {
        log.warn(
          `[Daemon ${instanceId}] healthCheck(${sys.id}) error: ${
            e instanceof Error ? e.message : String(e)
          }`,
        )
      }
    }),
  )
}
