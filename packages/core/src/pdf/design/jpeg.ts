// JPEG (ITU-T T.81). PDF holds it as it is, but its parts are checked, that its pixels are complete too, and only what
// is needed to show it is taken over. Notes such as where a photo was taken stay out of the invoice.
import { concat, dict, pdfName, type PdfDocument, type Value } from "../document.ts"
import { checkSize, cutOff, damaged, DEVICE, type Logo, LogoError, profiled, UPRIGHT } from "./image.ts"
import { type Frame, Scans } from "./jpeg-scans.ts"

/** For the eight ways a photo can be stored (EXIF): how it is turned and mirrored to stand upright. */
const TURNS: Readonly<Record<number, Logo["turn"]>> = {
  1: UPRIGHT,
  2: [-1, 0, 0, 1, 1, 0],
  3: [-1, 0, 0, -1, 1, 1],
  4: [1, 0, 0, -1, 0, 1],
  5: [0, -1, -1, 0, 1, 1],
  6: [0, -1, 1, 0, 0, 1],
  7: [0, 1, 1, 0, 0, 0],
  8: [0, 1, -1, 0, 1, 0],
}

/** The way a photo is stored, from the first list of its EXIF data. */
const orientationOf = (b: Uint8Array): number => {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length < 20 || view.getUint32(0) !== 0x45786966) return 1
  const little = view.getUint16(6) === 0x4949
  const list = 6 + view.getUint32(10, little)
  if (list + 2 > b.length) return 1
  const count = view.getUint16(list, little)
  for (let i = 0, at = list + 2; i < count && at + 12 <= b.length; i++, at += 12) if (view.getUint16(at, little) === 0x0112) return view.getUint16(at + 8, little)
  return 1
}

const starts = (b: Uint8Array, s: string) => b.length >= s.length && Array.from(s).every((c, i) => b[i] === c.charCodeAt(0))

/** The part that says how large the picture is and what it consists of. */
const readFrame = (b: Uint8Array, progressive: boolean): Frame => {
  if (b.length < 6 || b.length !== 6 + b[5]! * 3) throw damaged("its header has the wrong size")
  const [height, width, count] = [(b[1]! << 8) | b[2]!, (b[3]! << 8) | b[4]!, b[5]!]
  checkSize(width, height)
  if (b[0] !== 8) throw new LogoError(`has ${b[0]} bits for each colour. Save it with 8.`)
  if (count !== 1 && count !== 3 && count !== 4) throw new LogoError(`has ${count} colour channels. Save it as RGB, CMYK or greyscale.`)
  const components = Array.from({ length: count }, (_, i) => ({ id: b[6 + i * 3]!, h: b[7 + i * 3]! >> 4, v: b[7 + i * 3]! & 15, table: b[8 + i * 3]! }))
  if (components.some(({ h, v, table }) => h < 1 || h > 4 || v < 1 || v > 4 || table > 3)) throw damaged("its header has values that JPEG does not have")
  return { width, height, progressive, components }
}

export const readJpeg = (b: Uint8Array): Logo => {
  const kept: Uint8Array[] = [b.subarray(0, 2)]
  const profile = new Map<number, Uint8Array>()
  let profileParts = 0
  let frame: Frame | undefined
  let scans: Scans | undefined
  const tables: Array<readonly [marker: number, body: Uint8Array]> = []
  /** 0: the colours are stored as they are. Undefined if the file does not say it. */
  let adobe: number | undefined
  let orientation = 1
  let ended = false
  for (let at = 2; !ended; ) {
    if (at >= b.length) throw cutOff()
    if (b[at] !== 0xff) throw damaged("something in it is not where it belongs")
    while (b[at] === 0xff) at++
    if (at >= b.length) throw cutOff()
    const marker = b[at++]!
    if (marker === 0xd9) {
      ended = true
      continue
    }
    if (at + 2 > b.length) throw cutOff()
    const length = (b[at]! << 8) | b[at + 1]!
    if (length < 2 || marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8)) throw damaged("something in it is not where it belongs")
    if (at + length > b.length) throw cutOff()
    const body = b.subarray(at + 2, at + length)
    const from = at - 2
    at += length
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (marker > 0xc2) throw new LogoError("is a rare kind of JPEG that many programs cannot show. Save it as a normal JPEG or as PNG.")
      if (frame) throw damaged("it has two images")
      frame = readFrame(body, marker === 0xc2)
    } else if (marker === 0xe1 && starts(body, "Exif")) {
      orientation = orientationOf(body)
      continue
    } else if (marker === 0xe2 && starts(body, "ICC_PROFILE\0") && body.length > 14) {
      profile.set(body[12]!, body.subarray(14))
      profileParts = body[13]!
      continue
    } else if (marker === 0xee && starts(body, "Adobe") && body.length >= 12) adobe = body[11]!
    else if (marker >= 0xe0 || marker === 0xdc) {
      if (marker === 0xdc) throw damaged("its height is not where it belongs")
      continue
    } else if (scans) scans.table(marker, body)
    else tables.push([marker, body])
    if (marker === 0xda) {
      if (!frame) throw damaged("its header is missing")
      const pixels = at
      // The pixels go on until the next marker. A zero after ff makes it a value, and restarts belong to the pixels.
      for (; at < b.length; at++) {
        if (b[at] !== 0xff) continue
        const from = at
        while (b[at + 1] === 0xff) at++
        const next = b[at + 1]
        if (next !== 0 && !(next! >= 0xd0 && next! <= 0xd7)) {
          at = from
          break
        }
      }
      if (at + 1 >= b.length) throw cutOff()
      if (at === pixels) throw damaged("it has no pixels")
      scans ??= new Scans(frame, tables)
      scans.scan(body, b.subarray(pixels, at))
    }
    kept.push(Uint8Array.of(0xff), b.subarray(from + 1, at))
  }
  if (!frame || !scans) throw damaged("it has no pixels")
  scans.finish()
  const { width, height } = frame
  const components = frame.components.length as 1 | 3 | 4
  const file = concat([...kept, Uint8Array.of(0xff, 0xd9)])
  const parts = Array.from({ length: profileParts }, (_, i) => profile.get(i + 1))
  const icc = parts.length && parts.every((p) => p !== undefined) ? concat(parts) : undefined
  const turned = orientation >= 5 && orientation <= 8

  return {
    width: turned ? height : width,
    height: turned ? width : height,
    turn: TURNS[orientation] ?? UPRIGHT,
    add: async (doc) => {
      const space = (await profiled(doc, icc, components)) ?? (components === 4 ? await cmyk(doc) : pdfName(DEVICE[components]))
      // Without a note from Adobe, colours called R, G and B are stored as they are.
      const direct = components === 3 && adobe === undefined && frame.components.every(({ id }, i) => id === "RGB".charCodeAt(i))
      return doc.add(
        dict({
          Type: pdfName("XObject"), Subtype: pdfName("Image"), Width: width, Height: height, BitsPerComponent: 8, ColorSpace: space, Filter: pdfName("DCTDecode"),
          DecodeParms: direct ? (dict({ ColorTransform: 0 }) as never) : undefined,
          // Adobe's programs, and those that follow them, store the four colours the other way round.
          Decode: components === 4 && adobe !== undefined ? [1, 0, 1, 0, 1, 0, 1, 0] : undefined,
        }), // prettier-ignore
        file,
      )
    },
  }
}

/** Four printing colours that do not say which ones exactly: PDF/A wants to know how they look, so here they are mixed like light. */
const cmyk = async (doc: PdfDocument): Promise<Value> => {
  const mix = "{ 1 exch sub 4 1 roll 1 exch sub 3 index mul 4 1 roll 1 exch sub 2 index mul 3 1 roll 1 exch sub mul 3 1 roll exch }"
  const tint = await doc.addCompressed(dict({ FunctionType: 4, Domain: [0, 1, 0, 1, 0, 1, 0, 1], Range: [0, 1, 0, 1, 0, 1] }), new TextEncoder().encode(mix))
  return [pdfName("DeviceN"), ["Cyan", "Magenta", "Yellow", "Black"].map(pdfName), pdfName("DeviceRGB"), tint]
}
