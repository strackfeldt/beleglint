// PNG files of every kind, for the logo.
import { crc32, deflateSync } from "node:zlib"

export const chunk = (type: string, data: Uint8Array): Buffer => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length)
  out.set(body, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}
export const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
export const header = (width: number, height: number, bits: number, type: number, interlace = 0) => {
  const h = Buffer.alloc(13)
  h.writeUInt32BE(width)
  h.writeUInt32BE(height, 4)
  h.set([bits, type, 0, 0, interlace], 8)
  return chunk("IHDR", h)
}
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const // prettier-ignore

export interface PngOptions {
  readonly width: number
  readonly height: number
  readonly bits: number
  readonly type: number
  readonly interlace?: boolean
  /** The samples of a pixel, each up to 2 ** bits - 1. */
  readonly pixel: (x: number, y: number) => ReadonlyArray<number>
  /** Between the header and the pixels. */
  readonly more?: ReadonlyArray<Uint8Array>
}
export const makePng = ({ width, height, bits, type, interlace, pixel, more = [] }: PngOptions): Uint8Array => {
  const channels = CHANNELS[type]!
  const back = Math.max(1, (channels * bits) >> 3)
  const rows: Buffer[] = []
  let filter = 0
  for (const [x0, y0, dx, dy] of interlace ? PASSES : ([[0, 0, 1, 1]] as const)) {
    const columns = Math.ceil((width - x0) / dx)
    if (columns <= 0) continue
    let above = Buffer.alloc(Math.ceil((columns * channels * bits) / 8))
    for (let y = y0; y < height; y += dy) {
      const row = Buffer.alloc(above.length)
      for (let i = 0; i < columns; i++)
        pixel(x0 + i * dx, y).forEach((v, k) => {
          const at = (i * channels + k) * bits
          if (bits === 16) row.writeUInt16BE(v, at / 8)
          else row[at >> 3]! |= v << (8 - bits - (at & 7))
        })
      // Each filter in turn.
      const kind = filter++ % 5
      const coded = row.map((v, i) => {
        const [a, b, c] = [row[i - back] ?? 0, above[i]!, i >= back ? above[i - back]! : 0]
        const p = a + b - c
        const paeth = [a, b, c].reduce((best, n) => (Math.abs(p - n) < Math.abs(p - best) ? n : best))
        return v - [0, a, b, (a + b) >> 1, paeth][kind]!
      })
      rows.push(Buffer.from([kind]), Buffer.from(coded))
      above = row
    }
  }
  const data = deflateSync(Buffer.concat(rows))
  const half = data.length >> 1
  return new Uint8Array(Buffer.concat([SIGNATURE, header(width, height, bits, type, interlace ? 1 : 0), ...more, chunk("IDAT", data.subarray(0, half)), chunk("IDAT", data.subarray(half)), chunk("IEND", Buffer.alloc(0))]))
}

/** A logo with soft edges on a transparent ground. */
export const LOGO = makePng({ width: 60, height: 20, bits: 8, type: 6, pixel: (x, y) => [31, 92, 70, Math.min(255, x * 8, y * 25)] })
