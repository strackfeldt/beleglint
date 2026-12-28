// beleglint/pdf: ZUGFeRD and Factur-X invoices, which are PDFs with the invoice as XML inside. Loads
// neither the rules nor the engine. The fonts are loaded when a page is drawn.
import { xmlParser } from "./lazy.ts"
import { embedInvoice as embed } from "./pdf/embed.ts"
import { createDraftPdf as draft, createInvoicePdf as create } from "./pdf/render.ts"
import type { CreatePdfOptions, DraftPdf, DraftPdfOptions, EmbedOptions, InvoicePdf } from "./pdf/types.ts"
import type { Input } from "./types.ts"

export type * from "./pdf/types.ts"
export type { Input } from "./types.ts"
export type { Advice } from "./advice.ts"
export { OutputProfileError, PdfConformanceError, PdfDesignError, PdfInputError } from "./pdf/errors.ts"

xmlParser.loadWith(() => import("./xml.ts"))

/**
 * Embed a CII invoice in an existing PDF and make it a ZUGFeRD / Factur-X file (PDF/A-3b).
 *
 * The profile is read from the invoice. Does not check the invoice itself; pass the result to
 * `validate` for that. Rejects with a `PdfConformanceError` if the PDF cannot be made PDF/A-3, and
 * with a `PdfInputError` if the PDF or the XML cannot be used, and with an `OutputProfileError` if that option cannot.
 */
export const embedInvoice = (pdf: Uint8Array | ArrayBuffer, xml: Input, options?: EmbedOptions): Promise<InvoicePdf> => embed(pdf, xml, options)

/**
 * Draw a plain, readable PDF from a CII invoice and embed the invoice in it.
 *
 * Rejects with a `PdfInputError` if the XML cannot be used or has characters the font lacks, and with a
 * `PdfDesignError` that names the setting if the option `design` cannot be used.
 */
export const createInvoicePdf = (xml: Input, options: CreatePdfOptions): Promise<InvoicePdf> => create(xml, options)

/**
 * Draw the pages that `createInvoicePdf` draws, to show them before the invoice is finished: "Draft" or "Entwurf" stands
 * across every page, and the invoice is not embedded, so nobody can take the file for an invoice.
 *
 * Rejects like `createInvoicePdf`.
 */
export const createDraftPdf = (xml: Input, options: DraftPdfOptions): Promise<DraftPdf> => draft(xml, options)
