// beleglint/read: turn received e-invoices into plain objects. Does not load the rules or the engine.
import { xmlParser } from "./lazy.ts"
import { publicError } from "./public-errors.ts"
import { read } from "./read/read.ts"
import type { ReadOptions, ReadResult } from "./read/types.ts"
import type { Input } from "./types.ts"

export { compareInvoices, type Difference } from "./read/compare.ts"
export type * from "./read/types.ts"
export type { Advice } from "./advice.ts"
export type { Input, Syntax } from "./types.ts"
export { InputError } from "./public-errors.ts"
// The files in a PDF, without reading the invoice.
export { extractInvoiceFromPdf, listAttachments, type Attachment } from "./pdf/extract.ts"

xmlParser.loadWith(() => import("./xml.ts"))

/**
 * Read an XML invoice (string or bytes) or a ZUGFeRD/Factur-X PDF. Works on invoices that break rules
 * or lack fields: `invoice` has what the document states, and `unmapped` lists everything that has no
 * place in it. The invoice is not validated.
 *
 * Rejects with an `InputError` if the input is not an invoice, or is too large.
 */
export const readInvoice = async (input: Input, options: ReadOptions = {}): Promise<ReadResult> => {
  const result = await read(input, options)
  if (!result.ok) throw publicError("InputError", result.error, result.advice ? { advice: result.advice } : {})
  return result.value
}
