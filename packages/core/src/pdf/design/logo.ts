// The logo: which kind of file it is.
import { MAX_LOGO } from "../limits.ts"
import { type Logo, LogoError, MB } from "./image.ts"
import { readJpeg } from "./jpeg.ts"
import { readPng } from "./png.ts"

export const readLogo = async (b: Uint8Array): Promise<Logo> => {
  if (b.length > MAX_LOGO) throw new LogoError(`has ${(b.length / MB).toFixed(1)} MB. At most ${MAX_LOGO / MB} MB are allowed.`)
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((c, i) => b[i] === c)) return readPng(b)
  if (b[0] === 0xff && b[1] === 0xd8) return readJpeg(b)
  const start = new TextDecoder("latin1").decode(b.subarray(0, 1024))
  if (/<svg[\s>]/i.test(start)) throw new LogoError("is an SVG file, which is not supported. Save it as PNG, with at least 1,000 pixels on its longer side.")
  throw new LogoError(`is ${b.length ? "not a PNG or JPEG file" : "empty"}.`)
}
