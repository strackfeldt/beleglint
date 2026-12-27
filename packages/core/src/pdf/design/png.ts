// PNG (ISO/IEC 15948) of every kind: 1 to 16 bits, grey, colour or palette, with transparency, also interlaced.
import { dict, pdfName } from "../document.ts"
import { checkSize, cutOff, damaged, DEVICE, type Logo, profiled, UPRIGHT } from "./image.ts"

/** Of a colour profile. Those of common programs have a few kilobytes, large ones around 500. */
const MAX_PROFILE = 2 * 1024 * 1024

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  return c
})
const crc = (b: Uint8Array) => {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 255]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Channels by type of colour, and the bits each may have. */
const KINDS: Readonly<Record<number, { readonly channels: number; readonly bits: ReadonlyArray<number> }>> = {
  0: { channels: 1, bits: [1, 2, 4, 8, 16] },
  2: { channels: 3, bits: [8, 16] },
  3: { channels: 1, bits: [1, 2, 4, 8] },
  4: { channels: 2, bits: [8, 16] },
  6: { channels: 4, bits: [8, 16] },
}
/** Where each pass of an interlaced image begins, and its steps. */
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const // prettier-ignore

/** Hand over what is unpacked piece by piece, until `take` wants no more. False if the data is damaged or cut off. */
const unpack = async (parts: ReadonlyArray<Uint8Array>, take: (chunk: Uint8Array) => boolean): Promise<boolean> => {
  const ds = new DecompressionStream("deflate")
  const writer = ds.writable.getWriter()
  const reader = ds.readable.getReader()
  let stopped = false
  const feed = async () => {
    // In small pieces, as each may unpack to a thousand times its size at once.
    for (const p of parts) for (let at = 0; at < p.length && !stopped; at += 16_384) await writer.write(p.subarray(at, at + 16_384) as Uint8Array<ArrayBuffer>)
    if (!stopped) await writer.close()
  }
  // The reader gets the same error.
  feed().catch(() => undefined)
  for (;;) {
    let value: Uint8Array | undefined
    try {
      value = (await reader.read()).value
    } catch {
      return false
    }
    if (!value) return true
    if (take(value)) continue
    stopped = true
    await reader.cancel().catch(() => undefined)
    return true
  }
}

export const readPng = async (b: Uint8Array): Promise<Logo> => {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  // --- Chunks --------------------------------------------------------------------------------------
  let header: Uint8Array | undefined
  let palette: Uint8Array | undefined
  let transparent: Uint8Array | undefined
  let compressedProfile: Uint8Array | undefined
  const data: Uint8Array[] = []
  for (let at = 8, ended = false; !ended; ) {
    if (at + 12 > b.length) throw cutOff()
    const length = view.getUint32(at)
    if (at + 12 + length > b.length) throw cutOff()
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8))
    const body = b.subarray(at + 8, at + 8 + length)
    const isNeeded = b[at + 4]! < 0x60
    // Damage in what is left out does not matter.
    const isWhole = (isNeeded || type === "tRNS" || type === "iCCP") && crc(b.subarray(at + 4, at + 8 + length)) === view.getUint32(at + 8 + length)
    if ((isNeeded || type === "tRNS") && !isWhole) throw damaged("a checksum in it is wrong")
    if (!header !== (type === "IHDR")) throw damaged("its header is missing or there twice")
    if (type === "IHDR") header = body
    else if (type === "PLTE") palette = body
    else if (type === "tRNS") transparent = body
    else if (type === "iCCP" && isWhole) compressedProfile = body
    else if (type === "IDAT") data.push(body)
    else if (type === "IEND") ended = true
    else if (isNeeded) throw damaged("it has a part of an unknown kind")
    at += 12 + length
  }
  if (header?.length !== 13) throw damaged("its header has the wrong size")
  const head = new DataView(header.buffer, header.byteOffset, 13)
  const [width, height] = [head.getUint32(0), head.getUint32(4)]
  const [bits, type, compression, filtering, interlace] = header.subarray(8) as unknown as [number, number, number, number, number]
  checkSize(width, height)
  const kind = KINDS[type]
  if (!kind?.bits.includes(bits) || compression || filtering || interlace > 1) throw damaged("its header has values that PNG does not have")
  if (type === 3 && (!palette?.length || palette.length % 3 || palette.length > 768)) throw damaged("its palette is missing or has the wrong size")
  if (!data.length) throw damaged("it has no pixels")

  // --- Pixels --------------------------------------------------------------------------------------
  const { channels } = kind
  const isGrey = type === 0 || type === 4
  const components = isGrey ? 1 : 3
  const color = new Uint8Array(width * height * components)
  const alpha = type === 4 || type === 6 || transparent ? new Uint8Array(width * height).fill(255) : undefined
  /** The colour that is transparent, for images without another kind of transparency. */
  const key = transparent && (type === 0 || type === 2) ? Array.from({ length: channels }, (_, i) => ((transparent[i * 2] ?? 0) << 8) | (transparent[i * 2 + 1] ?? 0)) : undefined
  const samples = new Uint16Array(width * channels)
  const scale = bits < 8 ? 255 / ((1 << bits) - 1) : 1
  const put = (count: number, x0: number, step: number, y: number) => {
    for (let i = 0; i < count; i++) {
      const at = y * width + x0 + i * step
      const s = i * channels
      if (type === 3) {
        const entry = samples[s]!
        if (entry * 3 >= palette!.length) throw damaged("a pixel has a colour that is not in its palette")
        for (let k = 0; k < 3; k++) color[at * 3 + k] = palette![entry * 3 + k]!
        if (alpha) alpha[at] = transparent![entry] ?? 255
        continue
      }
      for (let k = 0; k < components; k++) color[at * components + k] = bits === 16 ? samples[s + k]! >> 8 : samples[s + k]! * scale
      if (key) {
        if (key.every((v, k) => v === samples[s + k])) alpha![at] = 0
      } else if (alpha) alpha[at] = bits === 16 ? samples[s + components]! >> 8 : samples[s + components]!
    }
  }

  const passes = (interlace ? PASSES : [[0, 0, 1, 1] as const])
    .map(([x, y, dx, dy]) => ({ x, y, dx, dy, columns: Math.ceil((width - x) / dx), rows: Math.ceil((height - y) / dy) }))
    .filter((p) => p.columns > 0 && p.rows > 0)
  /** From a byte to the one of the pixel before it. */
  const back = Math.max(1, (channels * bits) >> 3)
  let pass = 0
  let rowNumber = 0
  let size = 0
  let line = new Uint8Array(0)
  let above = new Uint8Array(0)
  let filter = -1
  let filled = 0
  const beginPass = () => {
    if (pass >= passes.length) return
    size = Math.ceil((passes[pass]!.columns * channels * bits) / 8)
    line = new Uint8Array(size)
    above = new Uint8Array(size)
    rowNumber = 0
  }
  beginPass()
  const endRow = () => {
    if (filter > 4) throw damaged("a row of its pixels has an unknown filter")
    for (let i = 0; i < size && filter; i++) {
      const left = i >= back ? line[i - back]! : 0
      const up = above[i]!
      if (filter === 1) line[i]! += left
      else if (filter === 2) line[i]! += up
      else if (filter === 3) line[i]! += (left + up) >> 1
      else {
        const corner = i >= back ? above[i - back]! : 0
        const p = left + up - corner
        const [toLeft, toUp, toCorner] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)]
        line[i]! += toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner
      }
    }
    const { x, y, dx, dy, columns, rows } = passes[pass]!
    for (let i = 0; i < columns * channels; i++)
      samples[i] = bits === 8 ? line[i]! : bits === 16 ? (line[i * 2]! << 8) | line[i * 2 + 1]! : (line[(i * bits) >> 3]! >> (8 - bits - ((i * bits) & 7))) & ((1 << bits) - 1)
    put(columns, x, dx, y + rowNumber * dy)
    ;[line, above] = [above, line]
    filter = -1
    filled = 0
    if (++rowNumber < rows) return
    pass++
    beginPass()
  }
  let problem: unknown
  const whole = await unpack(data, (chunk) => {
    try {
      for (let at = 0; at < chunk.length && pass < passes.length; ) {
        if (filter < 0) filter = chunk[at++]!
        const part = chunk.subarray(at, at + size - filled)
        line.set(part, filled)
        filled += part.length
        at += part.length
        if (filled === size) endRow()
      }
    } catch (e) {
      problem = e
      return false
    }
    // More than its pixels says nothing.
    return pass < passes.length
  })
  if (problem) throw problem
  if (pass < passes.length) throw whole ? damaged("some of its pixels are missing") : damaged("its pixels cannot be unpacked")

  const isOpaque = !alpha || alpha.every((a) => a === 255)
  const icc = compressedProfile && (await readProfile(compressedProfile))
  return {
    width,
    height,
    turn: UPRIGHT,
    add: async (doc) => {
      const image = async (pixels: Uint8Array, n: 1 | 3, more: Parameters<typeof dict>[0]) =>
        doc.addCompressed(
          dict({ Type: pdfName("XObject"), Subtype: pdfName("Image"), Width: width, Height: height, BitsPerComponent: 8, ColorSpace: pdfName(DEVICE[n]), ...more, DecodeParms: dict({ Predictor: 15, Colors: n, BitsPerComponent: 8, Columns: width }) as never }),
          filtered(pixels, width * n, n),
        )
      const mask = isOpaque ? undefined : await image(alpha!, 1, {})
      const space = await profiled(doc, icc, components)
      return image(color, components, { ...(space ? { ColorSpace: space } : {}), SMask: mask })
    },
  }
}

/** Name, a zero, the method and the compressed profile. */
const readProfile = async (body: Uint8Array): Promise<Uint8Array | undefined> => {
  const end = body.indexOf(0)
  if (end < 1 || end > 79) return undefined
  const chunks: Uint8Array[] = []
  let size = 0
  const whole = await unpack([body.subarray(end + 2)], (chunk) => {
    chunks.push(chunk)
    return (size += chunk.length) <= MAX_PROFILE
  })
  return whole && size <= MAX_PROFILE ? new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer()) : undefined
}

/** Rows as their difference to the pixel before or above, whichever is smaller, as that takes up less space. */
const filtered = (pixels: Uint8Array, stride: number, back: number): Uint8Array => {
  const rows = pixels.length / stride
  const out = new Uint8Array(pixels.length + rows)
  for (let y = 0; y < rows; y++) {
    const from = y * stride
    const sums = [0, 0, 0]
    const value = (kind: number, i: number) => (kind === 0 ? pixels[from + i]! : (pixels[from + i]! - (kind === 1 ? (i >= back ? pixels[from + i - back]! : 0) : y ? pixels[from + i - stride]! : 0)) & 255)
    for (let kind = 0; kind < 3; kind++) for (let i = 0; i < stride; i++) sums[kind]! += Math.min(value(kind, i), 256 - value(kind, i))
    const best = sums.indexOf(Math.min(...sums))
    out[from + y] = best
    for (let i = 0; i < stride; i++) out[from + y + 1 + i] = value(best, i)
  }
  return out
}
