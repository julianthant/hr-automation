import { log } from "@hr-automation/tracker/log"
import { formatCaptureFilename } from './capture-geometry.js'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { PATHS } from '@hr-automation/services/config'
import type { CaptureFileOpts } from "@hr-automation/runtime/kernel/types"
import type { Page } from "playwright"
import type { SessionState } from "./session-state.js"
import type { Session } from "./session.js"

type Capture = Pick<typeof Session, "captureFullPage" | "captureViewportCenteredOnElement">

export async function screenshotAll(state: SessionState, capture: Capture, prefix: string): Promise<string[]> {
  const paths: string[] = []
  const outDir = state.screenshotDir ?? PATHS.screenshotDir
  try {
    await fs.mkdir(outDir, { recursive: true })
  } catch { log.debug("Screenshot directory creation failed") }
  for (const [id, slot] of state.browsers.entries()) {
    try {
      if (slot.page.isClosed()) continue
    } catch { continue }
    const base = join(outDir, `${prefix}-${id}-${Date.now()}.png`)
    const slicePath = (chunk: number | null): string =>
      chunk === null ? base : base.replace(/\.png$/, `-c${String(chunk + 1).padStart(2, '0')}.png`)
    try {
      const written = await capture.captureFullPage(slot.page, slicePath)
      paths.push(...written)
    } catch { continue }
  }
  return paths
}

export async function captureAll(state: SessionState, capture: Capture, opts: CaptureFileOpts): Promise<Array<{ system: string; path: string; bytes: number }>> {
  const outDir = state.screenshotDir ?? PATHS.screenshotDir
  try {
    await fs.mkdir(outDir, { recursive: true })
  } catch { log.debug("Capture directory creation failed") }
  const wanted = new Set(opts.systems ?? Array.from(state.browsers.keys()))
  const results: Array<{ system: string; path: string; bytes: number }> = []
  for (const [id, slot] of state.browsers.entries()) {
    if (!wanted.has(id)) continue
    results.push(...await captureOnePage(capture, outDir, opts, id, slot.page))
  }
  for (const pg of opts.pages ?? []) {
    results.push(...await captureOnePage(capture, outDir, opts, 'ad-hoc', pg))
  }
  return results
}

async function captureOnePage(
  capture: Capture,
  outDir: string,
  opts: CaptureFileOpts,
  system: string,
  page: Page,
): Promise<Array<{ system: string; path: string; bytes: number }>> {
  const out: Array<{ system: string; path: string; bytes: number }> = []
  const fileMeta = async (p: string): Promise<void> => {
    try {
      const stat = await fs.stat(p)
      out.push({ system, path: p, bytes: stat.size })
    } catch { return }
  }
  const p = join(outDir, formatCaptureFilename({
    workflow: opts.workflow, itemId: opts.itemId, kind: opts.kind,
    label: opts.label, system, ts: opts.ts,
  }))
  try {
    if (opts.centerSelector) {
      const written = await capture.captureViewportCenteredOnElement(page, opts.centerSelector, p)
      if (written) await fileMeta(written)
      return out
    }
    const slicePath = (chunk: number | null): string =>
      chunk === null ? p : join(outDir, formatCaptureFilename({
        workflow: opts.workflow, itemId: opts.itemId, kind: opts.kind,
        label: opts.label, system, ts: opts.ts, chunk,
      }))
    const written = await capture.captureFullPage(page, slicePath, { stitch: opts.stitch })
    for (const w of written) await fileMeta(w)
    return out
  } catch {
    return out
  }
}
