// Checks the design that was given.
import type { PdfDesign } from "../types.ts"
import { type Logo, readLogo } from "./image.ts"
import { parseColor } from "./color.ts"

export interface Design {
  readonly layout: PdfDesign["layout"]
  readonly logo: Logo | undefined
  readonly accent: ReturnType<typeof parseColor>
  readonly footerText: string
}
const PLAIN = { letter: "#000000", banner: "#24424a" }

export const readDesign = async (d: PdfDesign): Promise<Design> => ({
  layout: d.layout,
  logo: d.logo === undefined ? undefined : await readLogo(d.logo as Uint8Array),
  accent: parseColor(d.accentColor ?? PLAIN[d.layout]),
  footerText: d.footerText ?? "",
})
