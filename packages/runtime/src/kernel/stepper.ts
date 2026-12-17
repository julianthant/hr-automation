import { classifyError, isBrowserClosedError } from '@hr-automation/domain/errors'
import { log } from '@hr-automation/tracker/log'
import { CancelledError, type ScreenshotFn } from './types.js'

export interface StepperOpts {
  workflow: string
  itemId: string
  runId: string
  emitStep: (name: string) => void
  emitData: (data: Record<string, unknown>) => void
  emitFailed: (step: string, error: string) => void
  emitSkipped?: (name: string) => void
  screenshotFn?: ScreenshotFn
  pageAccess?: () => { seq: number; system: string | null }
  isCancelRequested?: () => boolean
  hadBrowserDisconnect?: () => boolean
  skipSteps?: ReadonlySet<string>
  signal?: AbortSignal
}

export class Stepper {
  private data: Record<string, unknown> = {}
  private currentStep: string | null = null
  private stepDepth = 0
  private explicitScreenshotsDuringStep = 0
  constructor(private opts: StepperOpts) {}
  private throwCancelled(reason: string): never {
    this.currentStep = 'cancelled'
    log.warn({
      message: `Cancel requested at step '${reason}'`,
      event: 'cancel:requested',
      category: 'queue',
      occasion: 'cancelled',
      step: reason,
    })
    this.opts.emitStep('cancelled')
    throw new CancelledError(reason)
  }
  private announce(name: string, emit: (name: string) => void = this.opts.emitStep): void {
    this.currentStep = name
    log.step({ message: `Phase: ${name}`, event: "step:start", step: name })
    emit(name)
  }
  async step<R>(name: string, fn: () => Promise<R>): Promise<R> {
    if (this.opts.isCancelRequested?.()) {
      this.throwCancelled(name)
    }
    this.announce(name)
    this.stepDepth++
    if (this.stepDepth === 1) this.explicitScreenshotsDuringStep = 0
    const startedAt = Date.now()
    const accessSeqBefore = this.opts.pageAccess?.().seq ?? null
    try {
      const result = await fn()
      log.step({ message: `Phase done: ${name}`, event: "step:done", step: name, durationMs: Date.now() - startedAt })
      if (this.opts.screenshotFn && accessSeqBefore !== null && this.stepDepth === 1) {
        const access = this.opts.pageAccess?.()
        if (
          access?.system &&
          access.seq > accessSeqBefore &&
          this.explicitScreenshotsDuringStep === 0
        ) {
          try {
            await this.opts.screenshotFn({
              kind: 'step',
              label: name,
              systems: [access.system],
              stitch: true,
            })
          } catch { log.debug("Step screenshot unavailable") }
        }
      }
      return result
    } catch (err) {
      if (err instanceof CancelledError) {
        throw err
      }
      if (
        isBrowserClosedError(err)
        && (this.opts.isCancelRequested?.() || this.opts.hadBrowserDisconnect?.())
      ) {
        this.throwCancelled('cancelled')
      }
      if (this.opts.isCancelRequested?.()) {
        this.throwCancelled('cancelled')
      }
      if (this.opts.screenshotFn) {
        try { await this.opts.screenshotFn({ kind: 'error', label: name }) } catch { log.debug("Error screenshot unavailable") }
      }
      const systemId = this.opts.pageAccess?.().system ?? undefined
      const classified = classifyError(err, { systemId })
      this.opts.emitFailed(name, classified)
      throw err
    } finally {
      this.stepDepth--
    }
  }
  markStep(name: string): void {
    this.announce(name)
  }
  skipStep(name: string): void {
    this.announce(name, (step) => this.opts.emitSkipped?.(step))
  }
  shouldSkipStep(name: string): boolean {
    return this.opts.skipSteps?.has(name) ?? false
  }
  updateData(patch: Record<string, unknown>): void {
    this.data = { ...this.data, ...patch }
    this.opts.emitData({ ...this.data })
  }
  private raceCancel<R>(work: Promise<R>): Promise<R> {
    const signal = this.opts.signal
    if (!signal) return work
    const stepName = this.currentStep ?? 'cancelled'
    return new Promise<R>((resolve, reject) => {
      const fail = (): void => {
        try {
          this.throwCancelled(stepName)
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)))
        }
      }
      if (signal.aborted) {
        fail()
        return
      }
      const onAbort = (): void => fail()
      signal.addEventListener('abort', onAbort, { once: true })
      work.then(
        (value) => {
          signal.removeEventListener('abort', onAbort)
          resolve(value)
        },
        (err) => {
          signal.removeEventListener('abort', onAbort)
          reject(err as Error)
        },
      )
    })
  }
  async parallel<T extends Record<string, () => Promise<unknown>>>(
    tasks: T,
  ): Promise<{ [K in keyof T]: PromiseSettledResult<Awaited<ReturnType<T[K]>>> }> {
    const entries = Object.entries(tasks) as Array<[keyof T, () => Promise<unknown>]>
    const settled = await this.raceCancel(Promise.allSettled(entries.map(([, fn]) => fn())))
    return Object.fromEntries(
      entries.map(([key], i) => [key, settled[i]]),
    ) as { [K in keyof T]: PromiseSettledResult<Awaited<ReturnType<T[K]>>> }
  }
  async parallelAll<T extends Record<string, () => Promise<unknown>>>(
    tasks: T,
  ): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
    const entries = Object.entries(tasks) as Array<[keyof T, () => Promise<unknown>]>
    const values = await this.raceCancel(Promise.all(entries.map(([, fn]) => fn())))
    return Object.fromEntries(
      entries.map(([key], i) => [key, values[i]]),
    ) as { [K in keyof T]: Awaited<ReturnType<T[K]>> }
  }
  setScreenshotFn(fn: ScreenshotFn): void {
    this.opts.screenshotFn = fn
  }
  setPageAccess(fn: () => { seq: number; system: string | null }): void {
    this.opts.pageAccess = fn
  }
  noteExplicitScreenshot(): void {
    if (this.stepDepth > 0) this.explicitScreenshotsDuringStep += 1
  }
  getData(): Record<string, unknown> {
    return { ...this.data }
  }
  getCurrentStep(): string | null {
    return this.currentStep
  }
  isInsideStep(): boolean {
    return this.stepDepth > 0
  }
}
