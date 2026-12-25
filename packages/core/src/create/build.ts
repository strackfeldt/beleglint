// The part of createInvoice that needs no rules: input → XML, and report → result.
import type { Report } from "../types.ts"
import { checkInput, type Issues, vatEntries } from "./check.ts"
import { toCii } from "./cii.ts"
import { isCreditNote } from "./codes.ts"
import { InvoiceInputError, InvoiceRejectedError } from "./errors.ts"
import { issuesOf } from "./findings.ts"
import { profileOf } from "./profiles.ts"
import type { Document } from "./shared.ts"
import { calculate, type Calculated, rateOf } from "./totals.ts"
import { type Serialised, serialise } from "./tree.ts"
import type { CoreInvoiceInput, CreatedInvoice, CreateOptions, InputFor, InvoiceTotals, Profile, ProfileOption } from "./types.ts"
import { toUbl } from "./ubl.ts"

/** What one syntax cannot hold, or its rules do not accept. */
const checkSyntax = (input: CoreInvoiceInput, syntax: CreateOptions["syntax"] | undefined, issues: Issues) => {
  if (syntax === "cii") {
    if ((input.precedingInvoices?.length ?? 0) > 1) issues.add(["precedingInvoices", 1], "CII holds one preceding invoice. Use UBL to refer to several.")
    // The CII rules have the IDs of L and M the wrong way round, and want more than 0 for L.
    for (const { vat, path } of vatEntries(input))
      if (vat.category === "L" && rateOf(vat) === "0") issues.add([...path, "rate"], "The official CII rules do not accept rate 0 for category L. Use UBL.", "BR-IP-05")
  }
  // The UBL rule for split payment tests every country in the document, also that of an item.
  if (syntax === "ubl" && vatEntries(input).some(({ vat }) => vat.category === "B"))
    input.lines.forEach(({ originCountry }, i) => {
      if (originCountry !== undefined && originCountry !== "IT") issues.add(["lines", i, "originCountry"], "With VAT category B, the official UBL rules only accept items from Italy. Use CII, or leave the country out.", "BR-B-01")
    })
  if (syntax === "ubl" && isCreditNote(input.typeCode) && input.dueDate !== undefined && !input.payment)
    issues.add(["payment"], "A UBL credit note states the due date with the payment instructions. Add them, or leave dueDate out.")
}

const checked = (input: CoreInvoiceInput, profile: Profile | undefined, syntax?: CreateOptions["syntax"]): Calculated => {
  const issues = checkInput(input, profileOf(profile))
  if (issues.list.length) throw new InvoiceInputError(issues.list)
  checkSyntax(input, syntax, issues)
  const calculated = calculate(input, issues)
  if (issues.list.length) throw new InvoiceInputError(issues.list)
  return calculated
}

/**
 * Totals of an invoice, calculated as EN 16931 prescribes. Works offline and without rules, for
 * example in a form.
 * @throws {InvoiceInputError}
 */
export const calculateTotals = <P extends Profile = "xrechnung">(
  input: InputFor<P>,
  ...[options]: "xrechnung" extends P ? [options?: ProfileOption<P>] : [options: ProfileOption<P>]
): InvoiceTotals => checked(input, options?.profile).totals

export interface Built {
  readonly xml: string
  readonly totals: InvoiceTotals
  /** The created invoice; throws an InvoiceRejectedError if the report is not a pass. */
  readonly finish: (report: Report) => CreatedInvoice
}

export const build = (input: CoreInvoiceInput, options: { readonly syntax: CreateOptions["syntax"]; readonly profile?: Profile } | undefined): Built => {
  const syntax = options?.syntax
  if (syntax !== "ubl" && syntax !== "cii") throw new TypeError('createInvoice needs the option syntax: "ubl" or "cii".')
  const calculated = checked(input, options?.profile, syntax)
  const document: Document = (syntax === "ubl" ? toUbl : toCii)(input, calculated, profileOf(options?.profile))
  const serialised: Serialised = serialise(document.root, document.namespaces)
  const { xml } = serialised
  return {
    xml,
    totals: calculated.totals,
    finish: (report) => {
      const issues = issuesOf(report, document.root, serialised)
      if (!report.valid || !report.complete) throw new InvoiceRejectedError(issues, xml, report)
      return { xml, totals: calculated.totals, issues, report }
    },
  }
}
