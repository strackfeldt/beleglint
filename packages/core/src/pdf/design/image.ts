// What the readers of PNG and JPEG share. The logo may come from anyone, so nothing in the file is trusted: its size is limited before anything is
// unpacked, and what the PDF gets is written anew (PNG) or taken over part by part (JPEG), without the metadata.
import { dict, pdfName, type PdfDocument, type PdfRef, type Value } from "../document.ts"
import { readIcc } from "../icc.ts"

export interface Logo {
  /** In pixels, as it is meant to be looked at. */
  readonly width: number
  readonly height: number
  /** How its unit square is turned or mirrored, as a photo may say that it lies on its side. */
  readonly turn: readonly [a: number, b: number, c: number, d: number, e: number, f: number]
  readonly add: (doc: PdfDocument) => Promise<PdfRef>
}

export const MB = 1024 * 1024
/** Of the file. */
export const MAX_BYTES = 5 * MB
/** Printed 8 cm wide, 1,900 pixels are 600 dpi. Unpacked, this many take up 40 MB. */
export const MAX_PIXELS = 10_000_000

/** What is wrong with a logo, to follow "design.logo". */
export class LogoError extends Error {}

export const checkSize = (width: number, height: number) => {
  if (width < 1 || height < 1) throw new LogoError("is damaged: it says that it has no pixels.")
  if (width * height > MAX_PIXELS) throw new LogoError(`has ${width.toLocaleString("en")} × ${height.toLocaleString("en")} pixels. At most ${MAX_PIXELS.toLocaleString("en")} pixels in all are allowed.`)
}
export const cutOff = () => new LogoError("is cut off: the end of the file is missing.")
export const damaged = (what: string) => new LogoError(`is damaged: ${what}.`)

export const UPRIGHT: Logo["turn"] = [1, 0, 0, 1, 0, 0]
export const DEVICE = { 1: "DeviceGray", 3: "DeviceRGB" } as const

/** The colour space of an image with this profile, or undefined if PDF/A does not allow the profile or it is for other colours. */
export const profiled = async (doc: PdfDocument, icc: Uint8Array | undefined, components: number): Promise<Value | undefined> => {
  if (!icc) return undefined
  const profile = readIcc(icc)
  if (profile?.components !== components || profile.space === "Lab") return undefined
  return [pdfName("ICCBased"), await doc.addCompressed(dict({ N: components }), icc)]
}
