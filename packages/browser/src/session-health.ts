import { log } from '@hr-automation/tracker/log'
import { numEnv } from '@hr-automation/platform/env'
import { classifyBrowserHealth, isLoginLikeUrl, type BrowserHealthVerdict } from '@hr-automation/domain/browser-health'
import { errorMessage } from '@hr-automation/domain/errors'
import type { Page } from 'playwright'
import type { SystemSlot } from "./session-state.js"
import { SessionIdle } from "./session-idle.js"

type BrowserHealthStatus = 'healthy' | 'unhealthy' | 'refreshing' | 'failed'

export interface HealthMonitorState {
  lastStatus: BrowserHealthStatus
  autoRefreshCount: number
  reopenCount: number
  reloadInFlight: boolean
  monitorBusy: boolean
}

const HEALTH_MONITOR_TICK_MS = numEnv('HRAUTO_HEALTH_MONITOR_TICK_MS', 30_000)
const HEALTH_MONITOR_MAX_AUTO_REFRESH = numEnv('HRAUTO_HEALTH_MONITOR_MAX_REFRESH', 10)
const HEALTH_MONITOR_MAX_REOPEN = numEnv('HRAUTO_HEALTH_MONITOR_MAX_REOPEN', 3)

export abstract class SessionHealth extends SessionIdle {
  protected abstract parent: SessionHealth | null
  protected healthCb?: (systemId: string, status: BrowserHealthStatus, reason?: string, url?: string, paused?: boolean) => void
  private autoRecoveryPaused = new Set<string>()
  private healthStates = new Map<string, HealthMonitorState>()
  private healthTimer: ReturnType<typeof setInterval> | null = null
  protected healthMonitorOverride?: { tickMs: number; maxAutoRefreshes?: number; maxReopens?: number }
  protected poisonedSystems = new Set<string>()

  async healthCheck(id: string): Promise<boolean> {
    return (await this.inspectSystemHealth(id)).kind === 'ok'
  }

  private async inspectSystemHealth(id: string): Promise<BrowserHealthVerdict> {
    const slot = this.state.browsers.get(id)
    if (!slot) return { kind: 'dead', reason: 'no browser for system' }
    let closed: boolean
    try { closed = slot.page.isClosed() } catch { closed = true }
    if (closed) return classifyBrowserHealth({ closed: true, url: '', probed: false })
    let url = ''
    try { url = slot.page.url() } catch { log.debug("Page URL unavailable") }
    let probed = false
    if (url && url !== 'about:blank' && !url.toLowerCase().startsWith('chrome-error') && !isLoginLikeUrl(url)) {
      try {
        probed = await Promise.race([
          slot.page.evaluate(() => 1).then((v) => v === 1).catch(() => false),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5_000)),
        ])
      } catch {
        probed = false
      }
    }
    return classifyBrowserHealth({ closed: false, url, probed })
  }

  currentUrl(id: string): string | undefined {
    const slot = this.state.browsers.get(id)
    if (!slot) return undefined
    try {
      const u = slot.page.url()
      return u || undefined
    } catch {
      return undefined
    }
  }

  protected ensureHealthState(systemId: string): HealthMonitorState {
    let st = this.healthStates.get(systemId)
    if (!st) {
      st = { lastStatus: 'healthy', autoRefreshCount: 0, reopenCount: 0, reloadInFlight: false, monitorBusy: false }
      this.healthStates.set(systemId, st)
    }
    return st
  }

  protected emitHealth(systemId: string, status: BrowserHealthStatus, reason?: string): void {
    try {
      this.healthCb?.(systemId, status, reason, this.currentUrl(systemId), this.isAutoRecoveryPaused(systemId))
    } catch { return }
  }

  isAutoRecoveryPaused(id: string): boolean {
    return this.autoRecoveryPaused.has(id) || (this.parent?.isAutoRecoveryPaused(id) ?? false)
  }

  pauseAutoRecovery(id: string): void {
    this.autoRecoveryPaused.add(id)
    const st = this.healthStates.get(id)
    this.emitHealth(id, st?.lastStatus ?? 'healthy')
  }

  resumeAutoRecovery(id: string): void {
    this.autoRecoveryPaused.delete(id)
    const st = this.healthStates.get(id)
    this.emitHealth(id, st?.lastStatus ?? 'healthy')
  }

  async refreshSystem(id: string): Promise<boolean> {
    const slot = this.state.browsers.get(id)
    if (!slot) return false
    const st = this.ensureHealthState(id)
    if (st.reloadInFlight) return false
    st.reloadInFlight = true
    this.setIdleReloadFlag(id, true)
    try {
      let closed = false
      try { closed = slot.page.isClosed() } catch { closed = true }
      if (closed) {
        this.emitHealth(id, 'unhealthy', 'tab closed — needs reopen')
        st.lastStatus = 'unhealthy'
        return false
      }
      this.emitHealth(id, 'refreshing')
      st.lastStatus = 'refreshing'
      try {
        await slot.page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 })
      } catch (err) {
        log.warn(`[Session: ${id}] refresh reload failed: ${errorMessage(err)}`)
      }
      if (this.idleStates.has(id)) this.noteIdleActivity(id)
      const ok = await this.healthCheck(id)
      if (ok) {
        this.emitHealth(id, 'healthy')
        st.lastStatus = 'healthy'
        st.autoRefreshCount = 0
        st.reopenCount = 0
      } else {
        this.emitHealth(id, 'unhealthy', 'page did not recover after refresh')
        st.lastStatus = 'unhealthy'
      }
      return ok
    } finally {
      st.reloadInFlight = false
      this.setIdleReloadFlag(id, false)
    }
  }

  async reopenSystem(id: string): Promise<boolean> {
    const slot = this.state.browsers.get(id)
    if (!slot) return false
    const st = this.ensureHealthState(id)
    if (st.reloadInFlight) return false
    st.reloadInFlight = true
    this.setIdleReloadFlag(id, true)
    try {
      const target = this.reopenTarget(id, slot)
      this.emitHealth(id, 'refreshing', 'reopening browser tab')
      st.lastStatus = 'refreshing'

      let newPage: Page
      try {
        newPage = await slot.context.newPage()
      } catch (err) {
        log.warn(`[Session: ${id}] reopen: could not open a new tab: ${errorMessage(err)}`)
        this.emitHealth(id, 'failed', 'could not open a new tab')
        st.lastStatus = 'failed'
        return false
      }
      try {
        await newPage.goto(target, { waitUntil: 'domcontentloaded', timeout: 90_000 })
      } catch (err) {
        log.warn(`[Session: ${id}] reopen: navigation to ${target} failed: ${errorMessage(err)}`)
      }

      if (!await this.checkReopenedPage(id, newPage, st)) return false

      const oldPage = slot.page
      slot.page = newPage
      this.poisonedSystems.delete(id)
      try { if (!oldPage.isClosed()) await oldPage.close() } catch { log.debug("Previous page close failed") }
      if (this.idleStates.has(id)) this.noteIdleActivity(id)
      log.success(`[Session: ${id}] reopened on a fresh tab (same auth, no Duo)`)
      this.emitHealth(id, 'healthy')
      st.lastStatus = 'healthy'
      st.autoRefreshCount = 0
      st.reopenCount = 0
      return true
    } finally {
      st.reloadInFlight = false
      this.setIdleReloadFlag(id, false)
    }
  }

  private reopenTarget(id: string, slot: SystemSlot): string {
    const sys = this.state.systems.find((s) => s.id === id)
    let target = sys?.resetUrl
    if (!target) {
      try {
        const u = slot.page.url()
        if (u && u !== 'about:blank' && !u.toLowerCase().startsWith('chrome-error') && !isLoginLikeUrl(u)) {
          target = u
        }
      } catch { log.debug("Reopen URL unavailable") }
    }
    return target ?? 'about:blank'
  }

  private async checkReopenedPage(id: string, newPage: Page, st: HealthMonitorState): Promise<boolean> {
    let newUrl = ''
    try { newUrl = newPage.url() } catch { log.debug("Reopened page URL unavailable") }
    if (isLoginLikeUrl(newUrl)) {
      try { await newPage.close() } catch { log.debug("Expired tab close failed") }
      this.emitHealth(id, 'failed', 'session expired — re-auth needed')
      st.lastStatus = 'failed'
      return false
    }
    let probed = false
    if (newUrl && newUrl !== 'about:blank' && !newUrl.toLowerCase().startsWith('chrome-error')) {
      try {
        probed = await Promise.race([
          newPage.evaluate(() => 1).then((v) => v === 1).catch(() => false),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5_000)),
        ])
      } catch { probed = false }
    }
    if (!probed) {
      try { await newPage.close() } catch { log.debug("Unhealthy tab close failed") }
      this.emitHealth(id, 'unhealthy', 'reopened tab did not become usable')
      st.lastStatus = 'unhealthy'
      return false
    }
    return true
  }

  async focusSystem(id: string): Promise<void> {
    const slot = this.state.browsers.get(id)
    if (!slot) throw new Error(`no browser for system: ${id}`)
    await slot.page.bringToFront()
  }

  async screenshotSystem(id: string): Promise<Buffer | null> {
    const slot = this.state.browsers.get(id)
    if (!slot) return null
    try {
      if (slot.page.isClosed()) return null
      return await slot.page.screenshot({ type: 'png' })
    } catch {
      return null
    }
  }

  async probeSystemHealth(id: string): Promise<boolean> {
    const slot = this.state.browsers.get(id)
    if (!slot) return false
    const st = this.ensureHealthState(id)
    const ok = await this.healthCheck(id)
    if (ok) {
      this.emitHealth(id, 'healthy')
      st.lastStatus = 'healthy'
      st.autoRefreshCount = 0
    } else {
      this.emitHealth(id, 'unhealthy', 'liveness probe failed')
      st.lastStatus = 'unhealthy'
    }
    return ok
  }

  protected startHealthMonitor(): void {
    if (this.healthTimer) return
    const tickMs = this.healthMonitorOverride?.tickMs ?? HEALTH_MONITOR_TICK_MS
    this.healthTimer = setInterval(() => {
      for (const systemId of this.state.browsers.keys()) {
        void this.tickHealthMonitor(systemId)
      }
    }, tickMs)
    this.healthTimer.unref()
  }

  protected stopHealthMonitor(): void {
    if (this.healthTimer) {
      clearInterval(this.healthTimer)
      this.healthTimer = null
    }
  }

  private async tickHealthMonitor(systemId: string): Promise<void> {
    const slot = this.state.browsers.get(systemId)
    if (!slot) return
    if (this.isAuthInProgress()) return
    if (this.idleGuard()) return
    const idle = this.idleStates.get(systemId)
    if (idle?.reloadInFlight) return
    const st = this.ensureHealthState(systemId)
    if (st.monitorBusy || st.reloadInFlight) return
    st.monitorBusy = true
    try {
      const verdict = await this.inspectSystemHealth(systemId)
      if (verdict.kind === 'ok') {
        if (st.lastStatus !== 'healthy') this.emitHealth(systemId, 'healthy')
        st.lastStatus = 'healthy'
        st.autoRefreshCount = 0
        st.reopenCount = 0
        return
      }
      if (verdict.kind === 'dead' || verdict.kind === 'expired') {
        if (st.lastStatus !== 'failed') this.emitHealth(systemId, 'failed', verdict.reason)
        st.lastStatus = 'failed'
        return
      }
      if (this.isAutoRecoveryPaused(systemId)) {
        if (st.lastStatus !== 'unhealthy') this.emitHealth(systemId, 'unhealthy', `${verdict.reason ?? 'unhealthy'} (auto-recovery paused)`)
        st.lastStatus = 'unhealthy'
        return
      }
      const maxRefreshes = this.healthMonitorOverride?.maxAutoRefreshes ?? HEALTH_MONITOR_MAX_AUTO_REFRESH
      const maxReopens = this.healthMonitorOverride?.maxReopens ?? HEALTH_MONITOR_MAX_REOPEN
      if (verdict.kind === 'soft' && st.autoRefreshCount < maxRefreshes) {
        st.autoRefreshCount++
        await this.refreshSystem(systemId)
        return
      }
      if (st.reopenCount < maxReopens) {
        st.reopenCount++
        await this.reopenSystem(systemId)
        return
      }
      if (st.lastStatus !== 'failed') this.emitHealth(systemId, 'failed', `${verdict.reason ?? 'unhealthy'} (recovery exhausted)`)
      st.lastStatus = 'failed'
    } catch (err) {
      log.warn(
        `[Session: ${systemId}] health monitor tick failed unexpectedly (recovery ladder skipped this tick): ${errorMessage(err)}`,
      )
    } finally {
      st.monitorBusy = false
    }
  }

}
