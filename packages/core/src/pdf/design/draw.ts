// Pages with a design. Loaded only if there is one.
import { dict, type PdfDict, type PdfDocument } from "../document.ts"
import { MAX_PAGES } from "../render.ts"
import type { PdfDesign } from "../types.ts"
import type { InvoiceView } from "../view.ts"
import type { Words } from "../words.ts"
import { banner } from "./banner.ts"
import { inksOf } from "./color.ts"
import { Engine } from "./engine.ts"
import { letter } from "./letter.ts"
import { readDesign } from "./settings.ts"

const LAYOUTS = { letter, banner }

export const drawDesign = async (doc: PdfDocument, words: Words, view: InvoiceView, given: PdfDesign): Promise<{ readonly contents: string[]; readonly images: PdfDict | undefined }> => {
  const design = await readDesign(given)
  const engine = new Engine(words, { inks: inksOf(design.accent), logo: design.logo, pageOf: view.labels.page })
  const contents = engine.draw(LAYOUTS[design.layout](view, design, engine, words), MAX_PAGES)
  words.check()
  return { contents, images: design.logo && dict({ Logo: await design.logo.add(doc) }) }
}
