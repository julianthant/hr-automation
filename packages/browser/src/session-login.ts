import type { Page } from 'playwright'
import { setTimeout as sleep } from 'node:timers/promises'
import { log } from '@hr-automation/tracker/log'
import { errorMessage } from '@hr-automation/domain/errors'
import type { SystemConfig } from '@hr-automation/runtime/kernel/types'
import type { SessionState } from "./session-state.js"
import type { LaunchOpts } from "./session.js"

const AUTH_MAX_ATTEMPTS = 3;

function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason
  if (reason instanceof Error) return reason
  if (typeof reason === 'string' && reason) return new Error(reason)
  return new Error('operation aborted')
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortReason(signal)
}

export function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) {
    promise.catch(() => {})
    return Promise.reject(abortReason(signal))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      cleanup()
      reject(abortReason(signal))
    }
    const cleanup = (): void => {
      signal.removeEventListener('abort', onAbort)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (err) => {
        cleanup()
        reject(err as Error)
      },
    )
  })
}

async function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  try {
    await sleep(ms, undefined, { signal })
  } catch (err) {
    if (signal?.aborted) throw abortReason(signal)
    throw err
  }
}

async function loginWithRetry(
  system: SystemConfig,
  page: Page,
  instance?: string,
  onFailed?: () => void,
  abortSignal?: AbortSignal,
): Promise<void> {
  let lastError: string | undefined
  for (let attempt = 1; attempt <= AUTH_MAX_ATTEMPTS; attempt++) {
    throwIfAborted(abortSignal)
    if (attempt > 1) {
      log.warn(`[Auth: ${system.id}] Retrying (attempt ${attempt}/${AUTH_MAX_ATTEMPTS}) — previous error: ${lastError ?? '<none>'}`)
    } else {
      log.step(`[Auth: ${system.id}] Starting login (attempt ${attempt}/${AUTH_MAX_ATTEMPTS})`)
    }
    try {
      if (!system.login) {
        throw new Error(`[Auth: ${system.id}] login function is undefined (programming error — system must declare login or set deferAuth)`)
      }
      await raceAbort(system.login(page, instance, { abortSignal }), abortSignal)
      if (attempt > 1) {
        log.success(`[Auth: ${system.id}] Recovered on attempt ${attempt}`)
      }
      return
    } catch (err) {
      if (abortSignal?.aborted) throw abortReason(abortSignal)
      lastError = errorMessage(err)
      if (attempt < AUTH_MAX_ATTEMPTS) {
        await raceAbort(page.goto('about:blank'), abortSignal).catch((gotoErr) => {
          if (abortSignal?.aborted) throw abortReason(abortSignal)
          log.warn(`[Auth: ${system.id}] reset to about:blank failed before retry: ${errorMessage(gotoErr)}`)
        })
        await abortableDelay(1_000, abortSignal)
      } else {
        onFailed?.()
        throw err
      }
    }
  }
}

export async function prepareLogins({ systems, browsers }: SessionState, abortSignal?: AbortSignal) {
  const toPrepare = systems.filter((s) => typeof s.prepareLogin === 'function')
  if (toPrepare.length > 0) {
    log.step(`[Session] Prepare-login in parallel for ${toPrepare.length} system(s): ${toPrepare.map((s) => s.id).join(', ')}`)
    await raceAbort(Promise.allSettled(
      toPrepare.map(async (s) => {
        const slot = browsers.get(s.id)
        if (!slot) return
        try {
          throwIfAborted(abortSignal)
          await s.prepareLogin!(slot.page)
        } catch (err) {
          if (abortSignal?.aborted) throw abortReason(abortSignal)
          log.warn(`[Session: ${s.id}] prepareLogin failed — login phase will re-prepare: ${errorMessage(err)}`)
        }
      }),
    ), abortSignal)
  }
}

export async function authenticate(sys: SystemConfig, page: Page, opts: LaunchOpts) {
  const { abortSignal } = opts
  throwIfAborted(abortSignal)
  await page.bringToFront()
  opts.observer?.onAuthStart?.(sys.id, sys.id)
  await loginWithRetry(
    sys, page, opts.observer?.instance,
    () => opts.observer?.onAuthFailed?.(sys.id, sys.id),
    abortSignal,
  )
  opts.observer?.onAuthComplete?.(sys.id, sys.id)
}

export function scheduleLogins(
  { systems, browsers, readyPromises }: SessionState, opts: LaunchOpts, onSettled: () => void,
) {
  const { abortSignal } = opts
  const STAGGER_MS = opts.staggerMs ?? 5_000
  const SETTLE_MS = opts.settleMs ?? 2_000
  const MAX_INFLIGHT = Math.max(1, opts.maxConcurrentDuos ?? 1)

  let inFlight = 0
  const waiters: Array<() => void> = []
  const acquireSlot = async (): Promise<void> => {
    if (inFlight < MAX_INFLIGHT) { inFlight++; return }
    await new Promise<void>((resolve) => waiters.push(resolve))
  }
  const releaseSlot = (): void => {
    const next = waiters.shift()
    if (next) { next(); return }
    inFlight--
  }

  const settleEndTs = Date.now() + SETTLE_MS
  let nextEligibleSubmitTs = settleEndTs
  const submitPromises: Promise<void>[] = []
  for (let i = 0; i < systems.length; i++) {
    const sys = systems[i]
    const slot = browsers.get(sys.id)!
    if (sys.deferAuth) {
      log.step(`[Auth: ${sys.id}] auth deferred — login handled by workflow step`)
      readyPromises.set(sys.id, Promise.resolve())
      continue
    }
    const p = (async () => {
      throwIfAborted(abortSignal)
      await acquireSlot()
      try {
        const mySubmitTs = Math.max(Date.now(), nextEligibleSubmitTs)
        nextEligibleSubmitTs = mySubmitTs + STAGGER_MS
        const waitFor = mySubmitTs - Date.now()
        if (waitFor > 0) await abortableDelay(waitFor, abortSignal)
        await authenticate(sys, slot.page, opts)
      } finally {
        releaseSlot()
      }
    })()
    p.catch(() => {})
    readyPromises.set(sys.id, p)
    submitPromises.push(p)
  }
  void Promise.allSettled(submitPromises).then(onSettled)
}
