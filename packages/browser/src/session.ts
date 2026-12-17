export { CAPTURE, computeSliceOffsets, formatCaptureFilename, shouldAutoStitchOffsets } from './capture-geometry.js'
import type { Page, Browser } from 'playwright'
import { setTimeout as sleep } from 'node:timers/promises'
import type { SystemConfig, SessionObserver, CaptureFileOpts } from '@hr-automation/runtime/kernel/types'
import { defaultLaunchOne, listDescendantPids } from "./browser-process.js"
import { log } from '@hr-automation/tracker/log'
import { numEnv } from '@hr-automation/platform/env'
import { withTimeout, TimeoutError } from '@hr-automation/platform/with-timeout'
import { isLoginLikeUrl } from '@hr-automation/domain/browser-health'
import { errorMessage } from '@hr-automation/domain/errors'
import { captureAll, screenshotAll } from "./capture-files.js"
import { SessionHealth, type HealthMonitorState } from "./session-health.js"
import { closeSystemSlot, type SessionState, type SystemSlot } from "./session-state.js"
import { authenticate, prepareLogins, raceAbort, scheduleLogins, throwIfAborted } from "./session-login.js"
import { captureFullPage, captureViewportCenteredOnElement } from "./page-capture.js"
export { defaultLaunchOne, walkDescendantPids, getProcessIsolatedSessionDir } from "./browser-process.js"

const SESSION_CLOSE_TIMEOUT_MS = numEnv('HRAUTO_SESSION_CLOSE_TIMEOUT_MS', 15_000)
const POISONED_PAGE_CLOSE_TIMEOUT_MS = 500

export interface LaunchOpts {
  staggerMs?: number
  settleMs?: number
  maxConcurrentDuos?: number
  launchFn?: (opts: { system: SystemConfig }) => Promise<SystemSlot>
  observer?: SessionObserver
  onReady?: (session: Session) => void
  abortSignal?: AbortSignal
  idleRefreshOverride?: { thresholdMs: number; tickMs: number }
  healthMonitorOverride?: { tickMs: number; maxAutoRefreshes?: number; maxReopens?: number }
  screenshotDir?: string
}

export class Session extends SessionHealth {
  protected parent: Session | null = null
  private pageAccessSeq = 0
  private lastAccessedSystem: string | null = null
  private poisonedPageReplacements = new Map<string, Promise<void>>()

  private authInProgress = false
  private browserDisconnectIds = new Set<string>()
  private closing = false

  private constructor(state: SessionState) { super(state) }

  static forTesting(state: SessionState): Session {
    return new Session(state)
  }

  protected isAuthInProgress(): boolean {
    return this.authInProgress || (this.parent?.isAuthInProgress() ?? false)
  }

  private isClosing(): boolean {
    return this.closing || (this.parent?.isClosing() ?? false)
  }

  forWorker(): Session {
    return Session.forWorker(this)
  }

  static forWorker(parent: Session): Session {
    const browsers = new Map<string, SystemSlot>()
    const readyPromises = new Map(parent.state.readyPromises)
    const session = new Session({
      systems: parent.state.systems,
      browsers,
      readyPromises,
      screenshotDir: parent.state.screenshotDir,
    })
    session.parent = parent
    session.idleRefreshOverride = parent.idleRefreshOverride
    session.idleTouchCb = parent.idleTouchCb
    session.idleRefreshCb = parent.idleRefreshCb
    session.healthCb = parent.healthCb
    session.startIdleRefreshIfNeeded()
    return session
  }

  static async launch(systems: SystemConfig[], opts: LaunchOpts = {}): Promise<Session> {
    const launchOne = opts.launchFn ?? defaultLaunchOne
    const abortSignal = opts.abortSignal

    const browsers = new Map<string, SystemSlot>()
    const readyPromises = new Map<string, Promise<void>>()
    const session = new Session({ systems, browsers, readyPromises, screenshotDir: opts.screenshotDir })
    session.idleTouchCb = (systemId: string): void => {
      opts.observer?.onIdleTouch?.(systemId)
    }
    session.idleRefreshCb = (systemId: string, phase: 'start' | 'end'): void => {
      opts.observer?.onIdleRefresh?.(systemId, phase)
    }
    session.healthCb = (systemId, status, reason, url, paused) => {
      opts.observer?.onBrowserHealth?.(systemId, status, reason, url, paused)
    }
    session.healthMonitorOverride = opts.healthMonitorOverride
    opts.onReady?.(session)
    throwIfAborted(abortSignal)
    await session.launchBrowsers(launchOne, opts)
    try {
      if (systems.some(system => typeof system.prepareLogin === 'function')) {
        await prepareLogins(session.state, abortSignal)
      }
    } catch (err) {
      await session.cleanupLaunchFailure(err)
    }
    if (systems.length === 1) {
      await session.loginSingle(systems[0], opts)
    } else if (systems.length > 1) {
      session.authInProgress = true
      scheduleLogins(session.state, opts, () => { session.authInProgress = false })
    }

    session.applyIdleRefreshOverride(opts.idleRefreshOverride)
    session.startIdleRefreshIfNeeded()
    session.startHealthMonitor()
    return session
  }

  private async cleanupLaunchFailure(err: unknown): Promise<never> {
    try {
      await this.close()
    } catch (closeErr) {
      log.warn(`[Session] browser cleanup after launch/auth failure also failed: ${errorMessage(closeErr)}`)
    }
    throw err
  }

  private async launchBrowsers(launchOne: NonNullable<LaunchOpts["launchFn"]>, opts: LaunchOpts) {
    const { systems, browsers } = this.state
    const { abortSignal } = opts

    const launchPromises = systems.map(async (system) => {
      const slot = await launchOne({ system })
      if (abortSignal?.aborted || this.isClosing()) {
        try { await closeSystemSlot(slot) } catch (closeErr) {
          log.warn(`[Session: ${system.id}] late browser cleanup failed: ${errorMessage(closeErr)}`)
        }
        return
      }
      browsers.set(system.id, slot)
    })
    try {
      await raceAbort(Promise.all(launchPromises), abortSignal)
      throwIfAborted(abortSignal)
    } catch (err) {
      await this.cleanupLaunchFailure(err)
    }

    for (const s of systems) {
      const slot = browsers.get(s.id)
      opts.observer?.onBrowserLaunch?.(s.id, s.id, slot?.chromiumPid)
    }

    this.onBrowserDisconnect((systemId) => {
      if (this.isClosing()) return
      const st = this.ensureHealthState(systemId)
      st.lastStatus = 'failed'
      this.emitHealth(systemId, 'failed', 'browser disconnected')
    })

  }

  private async loginSingle(sys: SystemConfig, opts: LaunchOpts) {
    const { browsers, readyPromises } = this.state
    const slot = browsers.get(sys.id)!
    if (sys.deferAuth) {
      log.step(`[Auth: ${sys.id}] auth deferred — login handled by workflow step`)
      readyPromises.set(sys.id, Promise.resolve())
    } else {
      this.authInProgress = true
      try {
        await authenticate(sys, slot.page, opts)
        readyPromises.set(sys.id, Promise.resolve())
      } catch (err) {
        await this.cleanupLaunchFailure(err)
      } finally {
        this.authInProgress = false
      }
    }
  }

  systemIds(): string[] {
    return this.state.systems.map((s) => s.id)
  }

  get chromePids(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const [id, slot] of this.state.browsers) {
      if (slot.chromiumPid && Number.isFinite(slot.chromiumPid)) {
        out[id] = slot.chromiumPid
      }
    }
    return out
  }

  killChromeHard(gracePeriodMs = 2_000): Promise<number> {
    this.markClosing()
    const pids = Object.values(this.chromePids)
    if (pids.length === 0) return Promise.resolve(0)
    const windowsDescendants = process.platform === 'win32'
      ? new Map(pids.map((pid) => [pid, listDescendantPids(pid)]))
      : null
    let killed = 0
    for (const pid of pids) {
      try { process.kill(pid, 'SIGTERM'); killed++ } catch { log.debug("Browser termination signal unavailable") }
      for (const child of windowsDescendants?.get(pid) ?? []) {
        try { process.kill(child, 'SIGKILL') } catch { continue }
      }
    }
    return new Promise<number>((resolve) => {
      setTimeout(() => {
        for (const pid of pids) {
          try {
            process.kill(pid, 0)
            const descendants = listDescendantPids(pid)
            try { process.kill(pid, 'SIGKILL') } catch { log.debug("Browser kill signal unavailable") }
            for (const child of descendants) {
              try { process.kill(child, 'SIGKILL') } catch { continue }
            }
          } catch { continue }
        }
        resolve(killed)
      }, gracePeriodMs).unref()
    })
  }

  async page(id: string): Promise<Page> {
    if (this.isClosing()) throw new Error(`session is closing; page for system ${id} is unavailable`)
    const ready = this.state.readyPromises.get(id)
    if (!ready) throw new Error(`unknown system: ${id}`)
    await ready
    const replacement = this.poisonedPageReplacements.get(id)
    if (replacement) {
      try {
        await replacement
      } finally {
        if (this.poisonedPageReplacements.get(id) === replacement) {
          this.poisonedPageReplacements.delete(id)
        }
      }
    }
    if (this.poisonedSystems.has(id)) {
      throw new Error(`page for system ${id} is poisoned after cancellation; explicit replacement/reopen is required`)
    }
    let slot = this.state.browsers.get(id)
    if (!slot && this.parent) {
      const parentSlot = this.parent.state.browsers.get(id)
      if (!parentSlot) throw new Error(`no browser for system: ${id}`)
      const page = await parentSlot.context.newPage()
      slot = { page, context: parentSlot.context, browser: null }
      this.state.browsers.set(id, slot)
    }
    if (!slot) throw new Error(`no browser for system: ${id}`)
    if (this.idleStates.has(id)) this.noteIdleActivity(id)
    this.pageAccessSeq += 1
    this.lastAccessedSystem = id
    return slot.page
  }

  poisonPage(id: string, expectedPage: Page): void {
    if (this.isClosing()) return
    if (this.poisonedPageReplacements.has(id)) return
    const slot = this.state.browsers.get(id)
    if (!slot || slot.page !== expectedPage) return
    this.poisonedSystems.add(id)
    const replacement = this.replacePoisonedPage(id, expectedPage)
    this.poisonedPageReplacements.set(id, replacement)
    void replacement.then(undefined, (err) => {
      log.error(`[Session: ${id}] aborted page replacement failed: ${errorMessage(err)}`)
    })
  }

  private async replacePoisonedPage(id: string, expectedPage: Page): Promise<void> {
    const slot = this.state.browsers.get(id)
    if (!slot) throw new Error(`poisonPage: no browser for system ${id}`)
    if (slot.page !== expectedPage) {
      this.poisonedSystems.delete(id)
      return
    }
    const sys = this.state.systems.find((system) => system.id === id)
    let target = sys?.resetUrl
    if (!target) {
      const current = expectedPage.url()
      if (current && current !== 'about:blank' && !current.toLowerCase().startsWith('chrome-error') && !isLoginLikeUrl(current)) {
        target = current
      }
    }
    if (!target) {
      throw new Error(`poisonPage: system ${id} has no verified reset/current URL for page replacement`)
    }

    await this.closePoisonedPage(id, slot, expectedPage)

    if (this.isClosing()) {
      throw new Error(`poisonPage: session is closing; replacement for ${id} was cancelled`)
    }

    const health = this.ensureHealthState(id)
    while (health.reloadInFlight) {
      if (this.isClosing()) {
        throw new Error(`poisonPage: session is closing; replacement for ${id} was cancelled`)
      }
      await sleep(25)
    }
    if (slot.page !== expectedPage) {
      this.poisonedSystems.delete(id)
      return
    }
    await this.installReplacement(id, slot, expectedPage, target, health)
  }

  private async closePoisonedPage(id: string, slot: SystemSlot, expectedPage: Page) {
    try {
      await withTimeout(
        expectedPage.close(),
        POISONED_PAGE_CLOSE_TIMEOUT_MS,
        `Session.poisonPage(${id}).page.close`,
      )
    } catch (err) {
      let closed = false
      try { closed = expectedPage.isClosed() } catch { log.debug("Aborted page state unavailable") }
      if (!closed) {
        try {
          await withTimeout(
            slot.context.close(),
            POISONED_PAGE_CLOSE_TIMEOUT_MS,
            `Session.poisonPage(${id}).context.close`,
          )
        } catch (contextErr) {
          log.error(`[Session: ${id}] context close escalation failed: ${errorMessage(contextErr)}`)
          await this.killChromeHard(0)
        }
        this.poisonedSystems.add(id)
        throw err
      }
    }
  }

  private async installReplacement(
    id: string, slot: SystemSlot, expectedPage: Page, target: string, health: HealthMonitorState,
  ) {
    health.reloadInFlight = true
    this.setIdleReloadFlag(id, true)
    let fresh: Page | null = null
    try {
      fresh = await slot.context.newPage()
      if (this.isClosing()) {
        throw new Error(`poisonPage: session is closing; replacement for ${id} was cancelled`)
      }
      await fresh.goto(target, { waitUntil: 'domcontentloaded', timeout: 90_000 })
      const url = fresh.url()
      if (!url || url === 'about:blank' || url.toLowerCase().startsWith('chrome-error') || isLoginLikeUrl(url)) {
        throw new Error(`poisonPage: replacement for ${id} landed on unusable URL ${JSON.stringify(url)}`)
      }
      const probe = await fresh.evaluate(() => 1)
      if (probe !== 1) throw new Error(`poisonPage: replacement liveness probe failed for ${id}`)
      if (this.isClosing()) {
        throw new Error(`poisonPage: session is closing; replacement for ${id} was cancelled`)
      }
      if (slot.page !== expectedPage) {
        await fresh.close()
        return
      }
      slot.page = fresh
      fresh = null
      this.poisonedSystems.delete(id)
      health.lastStatus = 'healthy'
      health.autoRefreshCount = 0
      health.reopenCount = 0
      this.emitHealth(id, 'healthy')
      if (this.idleStates.has(id)) this.noteIdleActivity(id)
    } catch (err) {
      if (fresh) {
        try { await fresh.close() } catch (closeErr) {
          log.warn(`[Session: ${id}] failed to close unusable replacement page: ${errorMessage(closeErr)}`)
        }
      }
      health.lastStatus = 'failed'
      this.poisonedSystems.add(id)
      this.emitHealth(id, 'failed', 'aborted page could not be replaced')
      throw err
    } finally {
      health.reloadInFlight = false
      this.setIdleReloadFlag(id, false)
    }
  }

  pageAccess(): { seq: number; system: string | null } {
    return { seq: this.pageAccessSeq, system: this.lastAccessedSystem }
  }

  private markClosing(): void {
    this.closing = true
    this.stopIdleRefreshTimers()
    this.stopHealthMonitor()
  }

  async close(): Promise<void> {
    this.markClosing()
    try {
      await withTimeout(this.closeAllBrowsers(), SESSION_CLOSE_TIMEOUT_MS, 'Session.close')
    } catch (err) {
      if (err instanceof TimeoutError) {
        log.warn(
          `[Session] close() hung: ${err.message} — force-killing chromium via killChromeHard`,
        )
        await this.killChromeHard(2_000)
        return
      }
      throw err
    }
  }

  private async closeAllBrowsers(): Promise<void> {
    const results = await Promise.allSettled(
      [...this.state.browsers.values()].map((slot) => closeSystemSlot(slot)),
    )
    await Promise.allSettled([...this.poisonedPageReplacements.values()])

    const errors = results.flatMap((result): unknown[] => {
      if (result.status === 'fulfilled') return []
      return result.reason instanceof AggregateError ? result.reason.errors : [result.reason]
    })
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) throw new AggregateError(errors, 'multiple browser handles failed to close')
  }

  async closeWorkerPages(): Promise<void> {
    this.markClosing()
    for (const slot of this.state.browsers.values()) {
      try {
        if (!slot.page.isClosed()) await slot.page.close()
      } catch { continue }
    }
  }

  async reset(id: string): Promise<void> {
    const sys = this.state.systems.find((s) => s.id === id)
    if (!sys?.resetUrl) return
    const slot = this.state.browsers.get(id)
    if (!slot) return
    await slot.page.goto(sys.resetUrl)
    if (this.idleStates.has(id)) this.noteIdleActivity(id)
  }

  hadBrowserDisconnect(): boolean {
    const systemId = this.lastAccessedSystem
    if (systemId !== null) return this.disconnectedSystems().has(systemId)
    if (this.browserDisconnectIds.size > 0) return true
    return this.parent?.hadBrowserDisconnect() ?? false
  }

  disconnectedSystems(): ReadonlySet<string> {
    const merged = new Set(this.browserDisconnectIds)
    if (this.parent) {
      for (const id of this.parent.disconnectedSystems()) merged.add(id)
    }
    return merged
  }

  onBrowserDisconnect(handler: (systemId: string) => void): () => void {
    const registered: Array<{ browser: Browser; listener: () => void }> = []
    for (const [systemId, slot] of this.state.browsers) {
      if (!slot.browser || typeof slot.browser.on !== 'function') continue
      const listener = (): void => {
        this.browserDisconnectIds.add(systemId)
        handler(systemId)
      }
      slot.browser.on('disconnected', listener)
      registered.push({ browser: slot.browser, listener })
    }
    return (): void => {
      for (const { browser, listener } of registered) {
        try { browser.off('disconnected', listener) } catch { continue }
      }
    }
  }

  async killChrome(): Promise<void> {
    this.markClosing()
    for (const slot of this.state.browsers.values()) {
      try { await slot.browser?.close() } catch { continue }
    }
  }

  static captureFullPage = captureFullPage
  static captureViewportCenteredOnElement = captureViewportCenteredOnElement

  screenshotAll(prefix: string) {
    return screenshotAll(this.state, Session, prefix)
  }

  captureAll(opts: CaptureFileOpts) {
    return captureAll(this.state, Session, opts)
  }
}
