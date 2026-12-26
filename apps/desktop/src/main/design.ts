// Remembers how the pages of the user's invoices look.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import type { Design } from "../shared/types.ts"

/** For someone who has never opened the settings. */
const DEFAULT: Design = { version: 1, layout: "letter" }

const isText = (value: unknown) => value === undefined || typeof value === "string"
const SETTINGS = new Set(["version", "layout", "logo", "accentColor", "footerText"])
/** Only the shape. Whether a logo or a text can be drawn turns out when it is. */
const isDesign = (d: unknown): d is Design => {
  if (typeof d !== "object" || d === null) return false
  // The engine refuses settings it does not know, so with one of them no invoice could be drawn.
  if (!Object.keys(d).every((key) => SETTINGS.has(key))) return false
  const { version, layout, logo, accentColor, footerText } = d as Record<string, unknown>
  return version === 1 && (layout === "letter" || layout === "banner") && isText(logo) && isText(footerText) && (accentColor === undefined || /^#[\da-f]{6}$/i.test(String(accentColor)))
}

const load = (file: string): Design => {
  try {
    const saved: unknown = JSON.parse(readFileSync(file, "utf8"))
    if (isDesign(saved)) return saved
  } catch {
    // not changed yet, or the file is damaged
  }
  return DEFAULT
}

export const createDesignStore = (file: string) => {
  let design = load(file)
  let timer: NodeJS.Timeout | undefined
  const flush = () => {
    if (!timer) return
    clearTimeout(timer)
    timer = undefined
    try {
      mkdirSync(dirname(file), { recursive: true })
      // A crash while writing must not cost the old settings.
      writeFileSync(`${file}.new`, JSON.stringify(design))
      renameSync(`${file}.new`, file)
    } catch (e) {
      console.error(e) // It stays as chosen until the app is closed.
    }
  }
  return {
    get: () => design,
    /** Typing and choosing a colour change it many times a second, so it is written once that pauses. */
    set: (next: unknown) => {
      if (!isDesign(next)) throw new Error("These are not settings for the pages.")
      design = next
      timer ??= setTimeout(flush, 500)
    },
    flush,
  }
}
