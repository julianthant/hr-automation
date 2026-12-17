import { PNG } from 'pngjs'

export interface CaptureBand {
  buffer: Buffer
  offsetCss: number
  clipHeightCss: number
}

export const MAX_STITCH_PIXELS = 40_000_000

function readPngHeaderSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) return null
  if (buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) return null
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  if (!(width > 0) || !(height > 0)) return null
  return { width, height }
}

export function estimateStitchedPixels(
  bands: ReadonlyArray<Pick<CaptureBand, 'buffer' | 'offsetCss' | 'clipHeightCss'>>,
): number {
  if (bands.length === 0) return Number.NaN
  const head0 = readPngHeaderSize(bands[0].buffer)
  if (!head0 || !(bands[0].clipHeightCss > 0)) return Number.NaN
  const scale = head0.height / bands[0].clipHeightCss
  const baseOffset = bands[0].offsetCss
  let canvasWidth = 0
  let canvasHeight = 0
  for (const b of bands) {
    const h = readPngHeaderSize(b.buffer)
    if (!h) return Number.NaN
    const top = Math.max(0, Math.round((b.offsetCss - baseOffset) * scale))
    canvasWidth = Math.max(canvasWidth, h.width)
    canvasHeight = Math.max(canvasHeight, top + h.height)
  }
  return canvasWidth * canvasHeight
}

export function shouldStitchComposite(
  estPixels: number,
  maxPixels: number = MAX_STITCH_PIXELS,
): boolean {
  return !(Number.isFinite(estPixels) && estPixels > maxPixels)
}

export function stitchCaptureBands(bands: CaptureBand[]): Buffer {
  if (bands.length === 0) throw new Error('stitchCaptureBands: no bands to stitch')
  const pngs = bands.map((b) => PNG.sync.read(b.buffer))
  if (pngs.length === 1) return PNG.sync.write(pngs[0])

  const scale = bands[0].clipHeightCss > 0 ? pngs[0].height / bands[0].clipHeightCss : 1
  const baseOffset = bands[0].offsetCss
  const tops = bands.map((b) => Math.max(0, Math.round((b.offsetCss - baseOffset) * scale)))

  const canvasWidth = Math.max(...pngs.map((p) => p.width))
  const canvasHeight = Math.max(...pngs.map((p, i) => tops[i] + p.height))

  const out = new PNG({ width: canvasWidth, height: canvasHeight })
  out.data.fill(0xff)

  for (let i = 0; i < pngs.length; i++) {
    const src = pngs[i]
    PNG.bitblt(src, out, 0, 0, src.width, src.height, 0, tops[i])
  }
  return PNG.sync.write(out)
}
