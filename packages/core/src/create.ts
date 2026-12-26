// beleglint/create: write XRechnung and EN 16931 invoices from plain objects. Does not load the rules or the
// engine until an invoice is validated.
import { build, NO_LIMIT } from "./create/build.ts"
import type { CreatedInvoice, CreateOptions, InputFor, Profile } from "./create/types.ts"

export type * from "./create/types.ts"
export { calculateTotals } from "./create/build.ts"
export { CREDIT_NOTE_CODES, INVOICE_CODES, TRANSFER_CODES } from "./create/codes.ts"
export { formatPath, InvoiceInputError, InvoiceRejectedError } from "./create/errors.ts"

/**
 * Write an XRechnung 3.0 invoice, or a plain EN 16931 one with `profile: "en16931"`, and check it with
 * the official rules.
 *
 * Rejects with an `InvoiceInputError` if the input is wrong, with an `InvoiceRejectedError` if the
 * rules reject the invoice, and with a `ValidationError` if the rules cannot be loaded.
 */
export const createInvoice = async <P extends Profile = "xrechnung">(input: InputFor<P>, options: CreateOptions<P>): Promise<CreatedInvoice> => {
  const { xml, totals, finish } = build(input, options)
  if (options.validate === false) return { xml, totals, issues: [] }
  const validator = options.validator ?? (await import("./index.ts"))
  return finish(await validator.validate(xml, NO_LIMIT))
}
