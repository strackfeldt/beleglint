// beleglint/create: write XRechnung invoices from plain objects. Does not load the rules or the
// engine until an invoice is validated.
import { build } from "./create/build.ts"
import type { CreatedInvoice, CreateOptions, InvoiceInput } from "./create/types.ts"

export type * from "./create/types.ts"
export { calculateTotals } from "./create/build.ts"
export { formatPath, InvoiceInputError, InvoiceRejectedError } from "./create/errors.ts"

/**
 * Write an XRechnung 3.0 invoice and check it with the official rules.
 *
 * Rejects with an `InvoiceInputError` if the input is wrong, with an `InvoiceRejectedError` if the
 * rules reject the invoice, and with a `ValidationError` if the rules cannot be loaded.
 */
export const createInvoice = async (input: InvoiceInput, options: CreateOptions): Promise<CreatedInvoice> => {
  const { xml, totals, finish } = build(input, options?.syntax)
  if (options.validate === false) return { xml, totals, issues: [] }
  const validator = options.validator ?? (await import("./index.ts"))
  return finish(await validator.validate(xml))
}
