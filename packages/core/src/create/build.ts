// The part of createInvoice that needs no rules: input → XML, and report → result.
import type { Report } from "../types.ts"
import { checkInput } from "./check.ts"
import { toCii } from "./cii.ts"
import { InvoiceInputError, InvoiceRejectedError } from "./errors.ts"
import { issuesOf } from "./findings.ts"
import { profileOf } from "./profiles.ts"
import type { Document } from "./shared.ts"
import { checkSyntax } from "./syntax.ts"
import { calculate, type Calculated } from "./totals.ts"
import { type Serialised, serialise } from "./tree.ts"
import type { CoreInvoiceInput, CreatedInvoice, CreateOptions, InputFor, InvoiceInput, InvoiceTotals, Profile, ProfileOption } from "./types.ts"
import { toUbl } from "./ubl.ts"

const checked = (input: CoreInvoiceInput, profile: Profile | undefined, syntax?: CreateOptions["syntax"]): Calculated => {
  const issues = checkInput(input, profileOf(profile))
  if (issues.list.length) throw new InvoiceInputError(issues.list)
  const calculated = calculate(input, issues)
  if (syntax) checkSyntax(input, calculated, syntax, issues)
  if (issues.list.length) throw new InvoiceInputError(issues.list)
  return calculated
}

/**
 * Totals of an invoice, calculated as EN 16931 prescribes. Works offline and without rules, for
 * example in a form.
 * @throws {InvoiceInputError}
 */
export function calculateTotals<P extends Profile = "xrechnung">(input: InputFor<P>, ...[options]: "xrechnung" extends P ? [options?: ProfileOption<P>] : [options: ProfileOption<P>]): InvoiceTotals
/** For `invoices.map(calculateTotals)`. */
export function calculateTotals(input: InvoiceInput): InvoiceTotals
export function calculateTotals(input: CoreInvoiceInput, options?: ProfileOption): InvoiceTotals {
  return checked(input, options?.profile).totals
}

export interface Built {
  readonly xml: string
  readonly totals: InvoiceTotals
  /** The created invoice; throws an InvoiceRejectedError if the report is not a pass. */
  readonly finish: (report: Report) => CreatedInvoice
}

/** What we wrote ourselves is no attack, however long. */
export const NO_LIMIT = { maxTags: Infinity } as const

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
