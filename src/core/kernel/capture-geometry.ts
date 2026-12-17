import { numEnv } from '@hr-automation/platform/env'

export function formatCaptureFilename(args: {
  workflow: string
  itemId: string
  kind: 'form' | 'error' | 'manual' | 'step'
  label: string
  system: string
  ts: number
  chunk?: number
}): string {
  const chunkSuffix =
    args.chunk !== undefined ? `-c${String(args.chunk + 1).padStart(2, '0')}` : ''
  return `${args.workflow}-${args.itemId}-${args.kind}-${args.label}-${args.system}-${args.ts}${chunkSuffix}.png`
}

export const CAPTURE = {
  width: numEnv('HRAUTO_CAPTURE_WIDTH', 1280),
  maxWidth: numEnv('HRAUTO_CAPTURE_MAX_WIDTH', 6000),
  sliceHeight: numEnv('HRAUTO_CAPTURE_SLICE_HEIGHT', 1200),
  sliceOverlap: numEnv('HRAUTO_CAPTURE_SLICE_OVERLAP', 120),
  maxSlices: numEnv('HRAUTO_CAPTURE_MAX_SLICES', 30),
} as const

export function computeSliceOffsets(
  fullHeight: number,
  sliceHeight: number,
  overlap: number,
  maxSlices: number,
): number[] {
  if (!Number.isFinite(fullHeight) || fullHeight <= 0) return [0]
  if (fullHeight <= sliceHeight) return [0]
  const maxY = fullHeight - sliceHeight
  const step = Math.max(1, sliceHeight - overlap)
  const ys: number[] = []
  for (let y = 0; ys.length < maxSlices; y += step) {
    const clamped = Math.min(y, maxY)
    if (ys.length && ys[ys.length - 1] === clamped) break
    ys.push(clamped)
    if (clamped >= maxY) break
  }
  return ys
}

export function shouldAutoStitchOffsets(
  offsets: number[],
  bandHeight: number,
  overlap: number,
): boolean {
  if (offsets.length < 2) return false
  const designStep = Math.max(1, bandHeight - overlap)
  const lastGap = offsets[offsets.length - 1] - offsets[offsets.length - 2]
  if (lastGap >= designStep) return false
  if (offsets.length > 2 && offsets[1] - offsets[0] >= designStep) return false
  return true
}
