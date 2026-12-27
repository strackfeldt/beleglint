// Whether the pixels of a JPEG are all there. PDF viewers show what they can of a damaged one, such as a black or grey
// area, without a word. So its scans are read here like a viewer does (ITU-T T.81, annexes F and G), up to the point
// where the colours would be worked out. JPEG has no checksums: wrong pixels that can be read stay unnoticed.
import { damaged, LogoError } from "./image.ts"

export interface Component {
  readonly id: number
  /** How many blocks of 8 × 8 pixels it has across and down in each unit that is stored together. */
  readonly h: number
  readonly v: number
  readonly table: number
}
export interface Frame {
  readonly width: number
  readonly height: number
  readonly progressive: boolean
  readonly components: ReadonlyArray<Component>
}

/** Programs write about ten. Each one visits every block of the picture, so many would take long, here and in a viewer. */
const MAX_SCANS = 100
const missing = () => damaged("some of its pixels are missing")
const wrong = () => damaged("its pixels cannot be unpacked")

/** The codes of one Huffman table. */
class Codes {
  private readonly values: Uint8Array
  /** For each length, the first code that is longer, and where the values of this length begin. */
  private readonly end = new Int32Array(17)
  private readonly offset = new Int32Array(17)
  /** The length and the value for the codes of up to 9 bits, by what follows. Made when it is needed. */
  private short: Uint16Array | undefined
  constructor(counts: Uint8Array, values: Uint8Array) {
    this.values = values
    for (let length = 1, code = 0, k = 0; length <= 16; length++) {
      const count = counts[length - 1]!
      this.offset[length] = k - code
      code += count
      k += count
      // The code of nothing but ones is not allowed.
      if (count && code >= 1 << length) throw damaged("one of its tables is wrong")
      this.end[length] = code
      code <<= 1
    }
  }
  /** Of the code that these 16 bits begin with: its length times 256, and its value. */
  find(bits: number): number {
    this.short ??= Uint16Array.from({ length: 512 }, (_, i) => this.search(i << 7, 9))
    return this.short[bits >> 7]! || this.search(bits, 16)
  }
  private search(bits: number, longest: number): number {
    for (let length = 1; length <= longest; length++) {
      const code = bits >> (16 - length)
      if (code < this.end[length]!) return (length << 8) | this.values[code + this.offset[length]!]!
    }
    return 0
  }
}

/** The bits between two restarts. */
class Bits {
  private readonly bytes: Uint8Array
  private at: number
  private readonly end: number
  /** `bytes` go on for at least three more after `to`. */
  constructor(bytes: Uint8Array, from: number, to: number) {
    this.bytes = bytes
    this.at = from * 8
    this.end = to * 8
  }
  private next16() {
    const i = this.at >> 3
    return ((((this.bytes[i]! << 16) | (this.bytes[i + 1]! << 8) | this.bytes[i + 2]!) >> (8 - (this.at & 7))) & 0xffff)
  }
  skip(count: number) {
    this.at += count
    if (this.at > this.end) throw missing()
  }
  read(count: number): number {
    const value = count ? this.next16() >> (16 - count) : 0
    this.skip(count)
    return value
  }
  code(codes: Codes): number {
    const found = codes.find(this.next16())
    if (!found) throw this.at + 16 > this.end ? missing() : wrong()
    this.skip(found >> 8)
    return found & 255
  }
}

/** Takes the parts of the file that the scans need, in their order. */
export class Scans {
  private readonly frame: Frame
  private readonly quantization = new Set<number>()
  private readonly codes = new Map<number, Codes>()
  /** For each component that has begun, how many bits of each of its 64 values are still to come. -1: all of them. */
  private readonly left = new Map<Component, Int8Array>()
  /** Of a progressive picture: a bit for each value that is not zero so far, as later scans depend on it. */
  private readonly known = new Map<Component, Uint32Array>()
  private interval = 0
  private count = 0

  constructor(frame: Frame, before: ReadonlyArray<readonly [marker: number, body: Uint8Array]>) {
    this.frame = frame
    for (const [marker, body] of before) this.table(marker, body)
  }

  /** The tables may change between two scans. */
  table(marker: number, b: Uint8Array) {
    const wrongTable = () => damaged("one of its tables is wrong")
    if (marker === 0xdd) {
      if (b.length !== 2) throw wrongTable()
      this.interval = (b[0]! << 8) | b[1]!
    } else if (marker === 0xdb) {
      for (let at = 0; at < b.length; ) {
        const [precision, id] = [b[at]! >> 4, b[at]! & 15]
        const values = b.subarray(at + 1, (at += 1 + 64 * (precision + 1)))
        if (precision > 1 || id > 3 || values.length !== 64 * (precision + 1)) throw wrongTable()
        for (let i = 0; i < 64; i++) if (precision ? !(values[2 * i]! | values[2 * i + 1]!) : !values[i]) throw wrongTable()
        this.quantization.add(id)
      }
    } else if (marker === 0xc4) {
      for (let at = 0; at < b.length; ) {
        const id = b[at]!
        const counts = b.subarray(at + 1, at + 17)
        const size = counts.reduce((sum, n) => sum + n, 0)
        const values = b.subarray(at + 17, (at += 17 + size))
        if ((id & 0xef) > 3 || size > 256 || counts.length !== 16 || values.length !== size || (id < 16 && values.some((v) => v > 15))) throw wrongTable()
        this.codes.set(id, new Codes(counts, values))
      }
    }
  }

  scan(header: Uint8Array, pixels: Uint8Array) {
    const { progressive, components } = this.frame
    if (++this.count > MAX_SCANS) throw new LogoError(`is stored in more than ${MAX_SCANS} steps. Save it as a normal JPEG or as PNG.`)
    const size = header[0]!
    if (size < 1 || size > 4 || header.length !== 4 + 2 * size) throw damaged("its header has the wrong size")
    const [first, last, high, low] = [header[1 + 2 * size]!, header[2 + 2 * size]!, header[3 + 2 * size]! >> 4, header[3 + 2 * size]! & 15]
    if (progressive && (low > 13 || (high && low !== high - 1) || last > 63 || first > last || (first === 0) !== (last === 0) || (first && size > 1))) throw damaged("its header has values that JPEG does not have")
    /** Those of a progressive picture come in several steps; only the first one for these values has their size. */
    const refines = progressive && high > 0
    const parts = Array.from({ length: size }, (_, i) => {
      const component = components.find((c) => c.id === header[1 + 2 * i])
      if (!component) throw damaged("its header has values that JPEG does not have")
      if (!this.quantization.has(component.table)) throw damaged("one of its tables is missing")
      const codes = (kind: number, isNeeded: boolean) => {
        const id = kind ? header[2 + 2 * i]! & 15 : header[2 + 2 * i]! >> 4
        const found = this.codes.get((kind << 4) | id)
        if (!found && isNeeded) throw damaged("one of its tables is missing")
        return found!
      }
      return { component, dc: codes(0, progressive ? first === 0 && !refines : true), ac: codes(1, progressive ? first > 0 : true) }
    })
    if (new Set(parts.map((p) => p.component)).size !== size) throw damaged("its header has values that JPEG does not have")

    for (const { component } of parts) {
      const left = this.left.get(component) ?? new Int8Array(64).fill(-1)
      if (progressive) {
        // Every step goes on where the one before ended, and the average colour comes first.
        if (first && left[0] === -1) throw missing()
        for (let k = first; k <= last; k++) {
          if (left[k] === -1 ? high : left[k] !== high || !high) throw missing()
          left[k] = low
        }
      }
      this.left.set(component, left)
    }

    const { bytes, ends } = withoutMarkers(pixels)
    let segment = 0
    let bits = new Bits(bytes, 0, ends[0]!)
    /** How many blocks still have nothing more in this scan. */
    let empty = 0
    const next = () => {
      if (segment + 1 >= ends.length) throw missing()
      bits = new Bits(bytes, ends[segment++]!, ends[segment]!)
      empty = 0
    }

    const all = (dc: Codes, ac: Codes) => {
      bits.skip(bits.code(dc))
      for (let k = 1; k < 64; k++) {
        const code = bits.code(ac)
        k += code >> 4
        if (code & 15) {
          if (k > 63) throw wrong()
          bits.skip(code & 15)
        } else if (code !== 0xf0) return
      }
    }
    /** The number of blocks that a code without a value stands for. */
    const run = (length: number) => (1 << length) + bits.read(length)
    const begin = (ac: Codes, known: Uint32Array, block: number) => {
      if (empty) return void empty--
      for (let k = first; k <= last; k++) {
        const code = bits.code(ac)
        if (!(code & 15) && code !== 0xf0) return void (empty = run(code >> 4) - 1)
        k += code >> 4
        if (!(code & 15)) continue
        if (k > last) throw wrong()
        bits.skip(code & 15)
        known[2 * block + (k >> 5)]! |= 1 << (k & 31)
      }
    }
    const refine = (ac: Codes, known: Uint32Array, block: number) => {
      const isKnown = (k: number) => (known[2 * block + (k >> 5)]! >>> (k & 31)) & 1
      let k = first
      while (!empty && k <= last) {
        const code = bits.code(ac)
        let zeros = code >> 4
        const isNew = (code & 15) !== 0
        if ((code & 15) > 1) throw wrong()
        if (isNew) bits.skip(1)
        else if (zeros < 15) {
          empty = run(zeros)
          break
        }
        // Values that are known already have a bit each on the way.
        for (; k <= last; k++) {
          if (isKnown(k)) bits.skip(1)
          else if (--zeros < 0) break
        }
        if (isNew) {
          if (k > last) throw wrong()
          known[2 * block + (k >> 5)]! |= 1 << (k & 31)
        }
        k++
      }
      if (!empty) return
      empty--
      if (known[2 * block]! | known[2 * block + 1]!) for (; k <= last; k++) if (isKnown(k)) bits.skip(1)
    }

    const [across, down] = [Math.max(...components.map((c) => c.h)), Math.max(...components.map((c) => c.v))]
    const [columns, rows] = [Math.ceil(this.frame.width / (8 * across)), Math.ceil(this.frame.height / (8 * down))]
    const read = parts.map(({ component, dc, ac }) => {
      if (!progressive) return () => all(dc, ac)
      if (first === 0) return refines ? () => bits.skip(1) : () => bits.skip(bits.code(dc))
      const known = this.known.get(component) ?? new Uint32Array(2 * columns * component.h * rows * component.v)
      this.known.set(component, known)
      return refines ? (block: number) => refine(ac, known, block) : (block: number) => begin(ac, known, block)
    })
    let units = 0
    const unit = () => {
      if (this.interval && units && units % this.interval === 0) next()
      units++
    }
    if (size === 1) {
      // One component alone has only the blocks that it needs.
      const { h, v } = parts[0]!.component
      const [wide, high] = [Math.ceil(Math.ceil((this.frame.width * h) / across) / 8), Math.ceil(Math.ceil((this.frame.height * v) / down) / 8)]
      for (let y = 0; y < high; y++) {
        for (let x = 0; x < wide; x++) {
          unit()
          read[0]!(y * columns * h + x)
        }
      }
    } else {
      for (let i = columns * rows; i > 0; i--) {
        unit()
        for (let p = 0; p < size; p++) for (let n = parts[p]!.component.h * parts[p]!.component.v; n > 0; n--) read[p]!(0)
      }
    }
  }

  /** A picture that ends after some steps is only less sharp, but every component has to begin. */
  finish() {
    if (this.left.size !== this.frame.components.length) throw missing()
  }
}

/** The bytes as they were before zeros and restarts were put between them, and where each restart was. */
const withoutMarkers = (pixels: Uint8Array): { readonly bytes: Uint8Array; readonly ends: ReadonlyArray<number> } => {
  const bytes = new Uint8Array(pixels.length + 3)
  const ends: number[] = []
  let to = 0
  for (let at = 0; at < pixels.length; at++) {
    const byte = pixels[at]!
    if (byte === 0xff) {
      // More of them may stand before a marker, and mean nothing.
      while (pixels[at + 1] === 0xff) at++
      const marker = pixels[++at]
      if (marker !== 0) {
        if (marker !== 0xd0 + (ends.length & 7)) throw damaged("some of its pixels are missing")
        ends.push(to)
        continue
      }
    }
    bytes[to++] = byte
  }
  return { bytes, ends: [...ends, to] }
}
