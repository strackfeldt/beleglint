// beleglint/create: write XRechnung, EN 16931, Peppol and ZUGFeRD EXTENDED invoices from plain objects. Does not load the rules or the
// engine until an invoice is validated.
import { requireOptions } from "./arguments.ts"
import { build, CREATE_OPTIONS, NO_LIMIT } from "./create/build.ts"
import { publicError } from "./public-errors.ts"
import type { Explained } from "./advice.ts"
import type { CreatedInvoice, CreateOptions, InputFor, Profile } from "./create/types.ts"
import { PEPPOL_BILLING } from "./unsupported.ts"

export type * from "./create/types.ts"
export { calculateTotals } from "./create/build.ts"
export { CREDIT_NOTE_CODES, INVOICE_CODES, TRANSFER_CODES } from "./create/codes.ts"
export { formatPath, InvoiceInputError, InvoiceRejectedError } from "./create/errors.ts"

const refuse = (reason: Explained | undefined) => {
  if (reason) throw publicError("NoMatchingRuleSet", reason.message, { specificationId: PEPPOL_BILLING, ...(reason.advice ? { advice: reason.advice } : {}) })
}

/**
 * Write an XRechnung 3.0 invoice, or a plain EN 16931 one with `profile: "en16931"`, and check it with
 * the official rules. With `profile: "peppol"`, a Peppol BIS Billing 3 invoice; the `validator` must then have
 * the rules of OpenPeppol. With `profile: "extended"`, a ZUGFeRD/Factur-X invoice of the profile EXTENDED, in CII.
 *
 * Rejects with an `InvoiceInputError` if the input is wrong, with an `InvoiceRejectedError` if the
 * rules reject the invoice, with a `ValidationError` if the rules are missing or cannot be loaded,
 * and with a `TypeError` if an option is wrong or unknown.
 */
export const createInvoice = async <P extends Profile = "xrechnung">(input: InputFor<P>, options: CreateOptions<P>): Promise<CreatedInvoice> => {
  requireOptions<CreateOptions>("createInvoice", options as CreateOptions, CREATE_OPTIONS)
  const { xml, totals, remarks, unchecked, finish } = build(input, options)
  if (options.validate === false) return { xml, totals, issues: remarks }
  if (!options.validator) refuse(unchecked())
  const validator = options.validator ?? (await import("./index.ts"))
  const report = await validator.validate(xml, NO_LIMIT)
  refuse(unchecked(report))
  return finish(report)
}
