// Draws a ZUGFeRD PDF from a CII invoice. Whether the invoice follows the rules is checked by the caller.
import { createDraftPdf, createInvoicePdf, type PdfDesign, PdfInputError } from "beleglint/pdf"
import type { Locale } from "@/lib/i18n"

/** Why there can be no PDF of a readable invoice. */
export type Refusal =
  | { readonly reason: "characters"; /** The first ones that the font lacks. */ readonly characters: ReadonlyArray<string> }
  | { readonly reason: "size" | "zugferd20" | "profile" }
export type Drawn = { readonly pdf: Uint8Array } | { readonly refusal: Refusal }

/** `isDraft`: marked, and without the invoice inside. */
export const drawPdf = async (xml: Uint8Array | string, language: Locale, specificationId: string | undefined, { design, isDraft }: { readonly design?: PdfDesign | undefined; readonly isDraft?: boolean } = {}): Promise<Drawn> => {
  try {
    return { pdf: (await (isDraft ? createDraftPdf : createInvoicePdf)(xml, { language, ...(design ? { design } : {}) })).pdf }
  } catch (e) {
    if (!(e instanceof PdfInputError)) throw e
    if (e.reason === "size") return { refusal: { reason: "size" } }
    if (e.reason === "xml") return { refusal: { reason: specificationId?.includes("urn:zugferd.de:2p0:") ? "zugferd20" : "profile" } }
    // The error names the characters only in its message, each as "≥ (U+2265)".
    if (e.reason === "characters") return { refusal: { reason: "characters", characters: Array.from(e.message.matchAll(/\(U\+([\dA-F]{4,6})\)/g), ([, code]) => String.fromCodePoint(parseInt(code!, 16))) } }
    throw e
  }
}
