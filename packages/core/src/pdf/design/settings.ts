// Checks the design. It may come from a file that somebody wrote by hand, so every message names the setting.
import { PdfDesignError } from "../errors.ts"
import type { PdfDesign } from "../types.ts"
import { MAX_LOGO } from "../limits.ts"
import type { Words } from "../words.ts"
import { parseColor } from "./color.ts"
import { type Logo, LogoError, MB } from "./image.ts"
import { readLogo } from "./logo.ts"

export interface Design {
  readonly layout: PdfDesign["layout"]
  readonly logo: Logo | undefined
  readonly accent: ReturnType<typeof parseColor>
  readonly footerText: string
}

const PLAIN: Readonly<Record<PdfDesign["layout"], string>> = { letter: "#000000", banner: "#24424a" }
const SETTINGS = ["version", "layout", "logo", "accentColor", "footerText"]
const MAX_FOOTER = 500
const MAX_FOOTER_LINES = 5

/** A value in a message. */
const shown = (v: unknown) => {
  const s = typeof v === "string" ? JSON.stringify(v) : typeof v === "object" && v !== null ? (Array.isArray(v) ? "a list" : "an object") : String(v)
  return s.length > 60 ? `${s.slice(0, 60)}…` : s
}

const bytesOf = (logo: unknown): Uint8Array => {
  if (logo instanceof Uint8Array) return logo
  const what = "must be the bytes of a PNG or JPEG file as a Uint8Array, or a data URL such as data:image/png;base64,…"
  if (typeof logo !== "string") throw new LogoError(`${what}, not ${shown(logo)}.`)
  const start = /^data:image\/(?:png|jpe?g|svg\+xml);base64,/i.exec(logo)?.[0]
  if (!start) throw new LogoError(`${what}.`)
  if (logo.length > (MAX_LOGO * 4) / 3 + 100) throw new LogoError(`is too long. At most ${MAX_LOGO / MB} MB are allowed.`)
  try {
    return Uint8Array.from(atob(logo.slice(start.length)), (c) => c.charCodeAt(0))
  } catch {
    throw new LogoError("is a data URL that is not valid base64.")
  }
}

export const readDesign = async (given: PdfDesign, words: Words): Promise<Design> => {
  if (typeof given !== "object" || given === null || Array.isArray(given)) throw new PdfDesignError(undefined, `must be an object such as { version: 1, layout: "letter" }, not ${shown(given)}.`)
  // Checked as if nothing were known about it.
  const d: { readonly [K in keyof PdfDesign]: unknown } = given
  if (d.version !== 1) throw new PdfDesignError("version", `must be 1, not ${shown(d.version)}.${typeof d.version === "number" && d.version > 1 ? " A newer version of beleglint may know this one." : ""}`)
  const unknown = Object.keys(d).find((key) => !SETTINGS.includes(key))
  if (unknown !== undefined) throw new PdfDesignError(undefined, `has an unknown setting: ${shown(unknown)}. There are ${SETTINGS.slice(0, -1).join(", ")} and ${SETTINGS.at(-1)}.`)
  const { layout, accentColor, footerText = "" } = d
  if (layout !== "letter" && layout !== "banner") throw new PdfDesignError("layout", `must be "letter" or "banner", not ${shown(layout)}.`)
  if (accentColor !== undefined && !(typeof accentColor === "string" && /^#[\da-f]{6}$/i.test(accentColor))) throw new PdfDesignError("accentColor", `must be a colour such as "#1f5c46", not ${shown(accentColor)}.`)
  if (typeof footerText !== "string") throw new PdfDesignError("footerText", `must be a text, not ${shown(footerText)}.`)
  if (footerText.length > MAX_FOOTER) throw new PdfDesignError("footerText", `has ${footerText.length.toLocaleString("en")} characters. At most ${MAX_FOOTER} are allowed.`)
  if (footerText.trim().split(/\r\n?|\n/).length > MAX_FOOTER_LINES) throw new PdfDesignError("footerText", `has more than ${MAX_FOOTER_LINES} lines.`)
  const missing = words.unshown(footerText)
  if (missing.length) throw new PdfDesignError("footerText", `has characters that the font of the PDF cannot show: ${missing.slice(0, 10).join(", ")}.`)
  let logo: Logo | undefined
  try {
    logo = d.logo === undefined ? undefined : await readLogo(bytesOf(d.logo))
  } catch (e) {
    throw e instanceof LogoError ? new PdfDesignError("logo", e.message) : e
  }
  return { layout, logo, accent: parseColor(accentColor ?? PLAIN[layout]), footerText: footerText.trim() }
}
