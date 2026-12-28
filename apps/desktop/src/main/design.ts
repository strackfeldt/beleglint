// Remembers how the pages of the user's invoices look.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import type { Design } from "../shared/types.ts"

/** For someone who has never opened the settings. */
const DEFAULT: Design = { version: 1, layout: "letter" }

/** Whether invoices can be drawn with it. */
type Check = (design: Design) => Promise<boolean>

/** What the file says, as far as it can be used: with a damaged logo in it, no invoice could be drawn. */
const load = async (file: string, isUsable: Check): Promise<Design> => {
  let saved: { readonly [setting: string]: unknown }
  try {
    saved = JSON.parse(readFileSync(file, "utf8")) as typeof saved
  } catch {
    return DEFAULT // not changed yet, or the file is damaged
  }
  if (saved?.version !== 1) return DEFAULT
  const found = (["layout", "logo", "accentColor", "footerText"] as const).filter((setting) => saved[setting] !== undefined)
  const all = { ...DEFAULT, ...Object.fromEntries(found.map((setting) => [setting, saved[setting]])) } as Design
  if (await isUsable(all)) return all
  let design = DEFAULT
  for (const setting of found) {
    const next = { ...design, [setting]: saved[setting] } as Design
    if (await isUsable(next)) design = next
  }
  return design
}

export const createDesignStore = (file: string, isUsable: Check) => {
  let design: Design | undefined
  let loading: Promise<Design> | undefined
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
    get: async (): Promise<Design> => {
      loading ??= load(file, isUsable)
      const loaded = await loading
      return (design ??= loaded)
    },
    /** Typing and choosing a colour change it many times a second, so it is written once that pauses. */
    set: (next: Design) => {
      design = next
      timer ??= setTimeout(flush, 500)
    },
    flush,
  }
}
