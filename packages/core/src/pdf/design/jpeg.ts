// JPEG (ITU-T T.81). PDF holds it as it is, so its pixels are not decoded, but its parts are checked, and only those
// that are needed to show it are taken over. Notes such as where a photo was taken stay out of the invoice.
import { concat, dict, pdfName, type PdfDocument, type Value } from "../document.ts"
import { checkSize, cutOff, damaged, DEVICE, type Logo, LogoError, profiled, UPRIGHT } from "./image.ts"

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

export const readJpeg = (b: Uint8Array): Logo => {
  const kept: Uint8Array[] = [b.subarray(0, 2)]
  const profile = new Map<number, Uint8Array>()
  let profileParts = 0
  let frame: Uint8Array | undefined
  /** 0: the colours are stored as they are. Undefined if the file does not say it. */
  let adobe: number | undefined
  let orientation = 1
  let scans = 0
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
      frame = body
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
    }
    if (marker === 0xda) {
      if (!frame) throw damaged("its header is missing")
      scans++
      const pixels = at
      // The pixels go on until the next marker. A zero after ff makes it a value, and restarts belong to the pixels.
      while (at < b.length && !(b[at] === 0xff && b[at + 1] !== 0 && !(b[at + 1]! >= 0xd0 && b[at + 1]! <= 0xd7))) at++
      if (at + 1 >= b.length) throw cutOff()
      if (at === pixels) throw damaged("it has no pixels")
    }
    kept.push(Uint8Array.of(0xff), b.subarray(from + 1, at))
  }
  if (!frame || !scans) throw damaged("it has no pixels")
  if (frame.length < 6 || frame.length !== 6 + frame[5]! * 3) throw damaged("its header has the wrong size")
  const [height, width, components] = [(frame[1]! << 8) | frame[2]!, (frame[3]! << 8) | frame[4]!, frame[5]!]
  checkSize(width, height)
  if (frame[0] !== 8) throw new LogoError(`has ${frame[0]} bits for each colour. Save it with 8.`)
  if (components !== 1 && components !== 3 && components !== 4) throw new LogoError(`has ${components} colour channels. Save it as RGB, CMYK or greyscale.`)
  const ids = Array.from({ length: components }, (_, i) => frame[6 + i * 3]!)
  for (let i = 0; i < components; i++) {
    const sampling = frame[7 + i * 3]!
    if ([sampling >> 4, sampling & 15].some((n) => n < 1 || n > 4) || frame[8 + i * 3]! > 3) throw damaged("its header has values that JPEG does not have")
  }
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
      const direct = components === 3 && adobe === undefined && ids.every((id, i) => id === "RGB".charCodeAt(i))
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
