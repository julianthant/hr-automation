import { CAPTURE, computeSliceOffsets, shouldAutoStitchOffsets } from './capture-geometry.js'
import { promises as fs } from 'node:fs'
import { log } from '@hr-automation/tracker/log'
import { stitchCaptureBands, estimateStitchedPixels, shouldStitchComposite, MAX_STITCH_PIXELS, type CaptureBand } from './capture-stitch.js'
import type { Page } from 'playwright'

export async function captureFullPage(
  page: Page,
  slicePath: (chunk: number | null) => string,
  opts?: { stitch?: boolean },
): Promise<string[]> {
  let restoreViewport: (() => Promise<void>) | null = null
  let restorePlan: (() => Promise<void>) | null = null
  const written: string[] = []
  const fallbackFullPage = async (): Promise<void> => {
    if (written.length > 0) return
    try {
      const p = slicePath(null)
      await page.screenshot({ path: p, fullPage: true })
      written.push(p)
    } catch { return }
  }
  try {
    await page.waitForLoadState?.('networkidle', { timeout: 1_000 }).catch(() => {})
    const pin = await setCaptureWidth(page, CAPTURE.width)
    restoreViewport = pin.restore

    const plan = await planScrollCapture(page)
    restorePlan = async () => {
      try {
        await page.evaluate(() => {
          const w = window as unknown as { __hrcapRestore?: () => void }
          w.__hrcapRestore?.()
        })
      } catch { return }
    }
    if (!plan || !Number.isFinite(plan.scrollHeight) || plan.scrollHeight <= 0) {
      await fallbackFullPage()
      return written
    }

    const bandHeight = Math.max(1, Math.min(plan.clientHeight || CAPTURE.sliceHeight, CAPTURE.sliceHeight))
    const offsets = computeSliceOffsets(plan.scrollHeight, bandHeight, CAPTURE.sliceOverlap, CAPTURE.maxSlices)
    const autoStitch = shouldAutoStitchOffsets(offsets, bandHeight, CAPTURE.sliceOverlap)
    const single = offsets.length === 1

    await writeSlices(page, slicePath, written, offsets, single, plan.mode, opts?.stitch !== false || autoStitch)
    if (written.length === 0) await fallbackFullPage()
    return written
  } catch {
    await fallbackFullPage()
    return written
  } finally {
    if (restorePlan) await restorePlan()
    if (restoreViewport) await restoreViewport()
  }
}

type SlicePath = (chunk: number | null) => string

async function writeSlices(
  page: Page, slicePath: SlicePath, written: string[], offsets: number[], single: boolean, mode: string, stitch: boolean,
) {
  if (single && mode === 'window') {
    const p = slicePath(null)
    await page.screenshot({ path: p, fullPage: true })
    written.push(p)
    return
  }

  if (stitch) {
    await writeBands(page, offsets, slicePath, written)
    return
  }
  for (let i = 0; i < offsets.length; i++) {
    const clip = await scrollCaptureTo(page, offsets[i])
    await page.waitForTimeout?.(250).catch(() => {})
    const p = single ? slicePath(null) : slicePath(i)
    try {
      if (clip) await page.screenshot({ path: p, clip })
      else await page.screenshot({ path: p })
      written.push(p)
    } catch { continue }
  }
}

async function writeBands(page: Page, offsets: number[], slicePath: SlicePath, written: string[]) {
  const bands: Array<{ buffer: Buffer; offsetCss: number; clipHeightCss: number | null }> = []
  for (let i = 0; i < offsets.length; i++) {
    const clip = await scrollCaptureTo(page, offsets[i])
    await page.waitForTimeout?.(250).catch(() => {})
    try {
      const buffer = clip ? await page.screenshot({ clip }) : await page.screenshot()
      bands.push({ buffer, offsetCss: offsets[i], clipHeightCss: clip ? clip.height : null })
    } catch { continue }
  }
  if (bands.length === 1) {
    const p = slicePath(null)
    try { await fs.writeFile(p, bands[0].buffer); written.push(p) } catch { log.debug("Single capture write failed") }
  } else if (bands.length > 1 && bands.every((b) => b.clipHeightCss && b.clipHeightCss > 0)) {
    const estPixels = estimateStitchedPixels(bands as CaptureBand[])
    if (!shouldStitchComposite(estPixels)) {
      log.warn({
        message: `[Session] Capture stitch skipped — estimated composite ${estPixels}px exceeds cap ${MAX_STITCH_PIXELS}px; degrading to ${bands.length} -cNN page slices`,
        count: bands.length,
      })
    } else {
      try {
        const stitched = stitchCaptureBands(bands as CaptureBand[])
        const p = slicePath(null)
        await fs.writeFile(p, stitched)
        written.push(p)
      } catch { log.debug("Composite capture unavailable") }
    }
  }
  if (written.length === 0 && bands.length > 0) {
    for (let i = 0; i < bands.length; i++) {
      const p = bands.length === 1 ? slicePath(null) : slicePath(i)
      try { await fs.writeFile(p, bands[i].buffer); written.push(p) } catch { continue }
    }
  }
}

async function planScrollCapture(page: Page) {
  try {
    return await page.evaluate(prepareScroll)
  } catch {
    return null
  }
}

function prepareScroll() {
  const vw = window.innerWidth, vh = window.innerHeight
  const docH = Math.max(document.documentElement?.scrollHeight ?? 0, document.body?.scrollHeight ?? 0)
  const MIN_OVERFLOW = 40
  const all = document.querySelectorAll<HTMLElement>('*')
  const scanN = Math.min(all.length, 25_000)
  const frames = document.querySelectorAll('iframe')
  let mode: 'window' | 'element' | 'iframe' = 'window'
  let scrollHeight = docH, clientHeight = vh, best = Math.max(0, docH - vh)
  let target: HTMLElement | null = null
  for (let i = 0; i < scanN + frames.length; i++) {
    const frame = i >= scanN
    const el = frame ? frames[i - scanN] : all[i]
    let scroller: Element = el
    if (frame) {
      let doc: Document | null
      try { doc = (el as HTMLIFrameElement).contentDocument } catch { continue }
      if (!doc?.documentElement) continue
      scroller = doc.scrollingElement || doc.documentElement
    } else if (!['auto', 'scroll'].includes(getComputedStyle(el).overflowY)) continue
    const overflow = scroller.scrollHeight - scroller.clientHeight
    if (overflow <= MIN_OVERFLOW || overflow < best) continue
    if (overflow === best && !(frame && mode === 'element')) continue
    const r = el.getBoundingClientRect()
    if (r.height < vh * 0.35 || r.width < vw * 0.3) continue
    let visible = false
    for (let x = 0; x < 3 && !visible; x++) {
      for (let y = 0; y < 3 && !visible; y++) {
        const px = Math.min(vw - 1, Math.max(0, r.left + r.width * (0.25 + x * 0.25)))
        const py = Math.min(vh - 1, Math.max(0, r.top + r.height * (0.3 + y * 0.2)))
        try { visible = el.contains(document.elementFromPoint(px, py)) } catch { continue }
      }
    }
    if (!visible) continue
    mode = frame ? 'iframe' : 'element'
    best = overflow
    target = el
    scrollHeight = scroller.scrollHeight
    clientHeight = Math.max(1, Math.min(frame ? vh : el.clientHeight, r.height, vh))
  }
  target?.setAttribute(mode === 'iframe' ? 'data-hrcap-frame' : 'data-hrcap', '1')
  const hidden: Array<[HTMLElement, string]> = []
  for (let i = 0; i < scanN; i++) {
    const el = all[i]
    if (!['fixed', 'sticky'].includes(getComputedStyle(el).position) || el.contains(target)) continue
    hidden.push([el, el.style.display])
    el.style.display = 'none'
  }
  ;(window as unknown as { __hrcapRestore?: () => void }).__hrcapRestore = () => {
    for (const [el, display] of hidden) { try { el.style.display = display } catch { continue } }
    document.querySelector('[data-hrcap-frame]')?.removeAttribute('data-hrcap-frame')
    document.querySelector('[data-hrcap]')?.removeAttribute('data-hrcap')
    try { window.scrollTo(0, 0) } catch { return } finally {
      delete (window as unknown as { __hrcapRestore?: () => void }).__hrcapRestore
    }
  }
  return { mode, scrollHeight, clientHeight }
}

async function scrollCaptureTo(
  page: Page,
  y: number,
): Promise<{ x: number; y: number; width: number; height: number } | null> {
  try {
    return await page.evaluate((offset: number) => {
      const vw = window.innerWidth
      const vh = window.innerHeight
      let rect: { left: number; top: number; width: number; height: number } | null
      const frame = document.querySelector<HTMLIFrameElement>('[data-hrcap-frame]')
      if (frame) {
        try { frame.contentWindow?.scrollTo(0, offset) } catch (scrollError) { void scrollError }
        const r = frame.getBoundingClientRect()
        rect = { left: r.left, top: r.top, width: r.width, height: r.height }
      } else {
        const el = document.querySelector<HTMLElement>('[data-hrcap]')
        if (el) {
          el.scrollTop = offset
          const r = el.getBoundingClientRect()
          rect = { left: r.left, top: r.top, width: r.width, height: r.height }
        } else {
          window.scrollTo(0, offset)
          rect = { left: 0, top: 0, width: vw, height: vh }
        }
      }
      const x0 = Math.max(0, rect.left)
      const y0 = Math.max(0, rect.top)
      const x1 = Math.min(vw, rect.left + rect.width)
      const y1 = Math.min(vh, rect.top + rect.height)
      return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) }
    }, y)
  } catch {
    return null
  }
}

async function setCaptureWidth(page: Page, minWidth: number): Promise<{ restore: () => Promise<void>; width: number }> {
  const noop = { restore: async (): Promise<void> => {}, width: minWidth }
  const maybeResize = page as unknown as {
    setViewportSize?: (size: { width: number; height: number }) => Promise<void>
    waitForTimeout?: (ms: number) => Promise<void>
    frames?: () => Array<{ evaluate: (fn: () => number) => Promise<number> }>
  }
  if (typeof maybeResize.setViewportSize !== 'function') return noop
  try {
    const metrics = await page.evaluate(() => ({
      innerWidth: window.innerWidth || 0,
      innerHeight: window.innerHeight || 0,
      docWidth: Math.max(
        document.documentElement?.scrollWidth ?? 0,
        document.body?.scrollWidth ?? 0,
      ),
    })).catch(() => null)
    if (!metrics || metrics.innerHeight <= 0) return noop

    let widest = Math.max(metrics.docWidth, metrics.innerWidth)
    try {
      for (const fr of maybeResize.frames?.() ?? []) {
        const w = await fr.evaluate(() => Math.max(
          document.documentElement?.scrollWidth ?? 0,
          document.body?.scrollWidth ?? 0,
        )).catch(() => 0)
        if (typeof w === 'number') widest = Math.max(widest, w)
      }
    } catch { log.debug("Frame width probe unavailable") }

    const target = Math.min(Math.max(minWidth, widest + 24), CAPTURE.maxWidth)
    if (metrics.innerWidth === target) return { restore: async () => {}, width: target }
    await maybeResize.setViewportSize({ width: target, height: metrics.innerHeight })
    await maybeResize.waitForTimeout?.(200).catch(() => {})
    return {
      restore: async () => {
        try { await maybeResize.setViewportSize!({ width: metrics.innerWidth, height: metrics.innerHeight }) } catch { return }
      },
      width: target,
    }
  } catch {
    return noop
  }
}

export async function captureViewportCenteredOnElement(
  page: Page,
  selector: string,
  path: string,
): Promise<string | null> {
  try {
    await page.evaluate((sel: string) => {
      const el = document.querySelector(sel)
      if (el) (el as HTMLElement).scrollIntoView({ block: 'center', behavior: 'auto' })
    }, selector).catch(() => {})
    const maybeWait = page as unknown as { waitForTimeout?: (ms: number) => Promise<void> }
    await maybeWait.waitForTimeout?.(400).catch(() => {})
  } catch { log.debug("Element centering unavailable") }
  try {
    await page.screenshot({ path })
    return path
  } catch {
    return null
  }
}
