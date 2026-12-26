// The part of createInvoice that needs no rules: input → XML, and report → result.
import type { Explained } from "../advice.ts"
import type { Report } from "../types.ts"
import { PEPPOL_RULE_SETS, uncheckedPeppol } from "../unsupported.ts"
import { checkInput } from "./check.ts"
import { toCii } from "./cii.ts"
import { InvoiceRejectedError } from "./errors.ts"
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
  issues.throwIfAny()
  const calculated = calculate(input, issues)
  if (syntax) checkSyntax(input, calculated, syntax, issues)
  issues.throwIfAny()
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
  /** Why the invoice cannot be checked, or has not been checked by the rules of its profile. Without a report: with the rules of beleglint alone. */
  readonly unchecked: (report?: Report) => Explained | undefined
  /** The created invoice; throws an InvoiceRejectedError if the report is not a pass. */
  readonly finish: (report: Report) => CreatedInvoice
}

/** What we wrote ourselves is no attack, however long. */
export const NO_LIMIT = { maxTags: Infinity } as const

export const build = (input: CoreInvoiceInput, options: { readonly syntax: CreateOptions["syntax"]; readonly profile?: Profile } | undefined): Built => {
  const syntax = options?.syntax
  if (syntax !== "ubl" && syntax !== "cii") throw new TypeError('createInvoice needs the option syntax: "ubl" or "cii".')
  const profile = profileOf(options?.profile)
  if (profile.isPeppol && syntax !== "ubl") throw new TypeError('Peppol invoices can only be created as UBL. Use syntax: "ubl".')
  const calculated = checked(input, options?.profile, syntax)
  const document: Document = (syntax === "ubl" ? toUbl : toCii)(input, calculated, profile)
  const serialised: Serialised = serialise(document.root, document.namespaces)
  const { xml } = serialised
  return {
    xml,
    totals: calculated.totals,
    unchecked: (report) => {
      if (!profile.isPeppol || report?.ruleSet?.id.startsWith(PEPPOL_RULE_SETS)) return undefined
      return uncheckedPeppol(report ? `The Peppol invoice was checked with other rules (${report.ruleSet?.id ?? "none"}), not with those of OpenPeppol.` : "The rules of OpenPeppol, which a Peppol invoice must follow, are not part of beleglint.")
    },
    finish: (report) => {
      const issues = issuesOf(report, document.root, serialised)
      if (!report.valid || !report.complete) throw new InvoiceRejectedError(issues, xml, report)
      // The title of these rule sets says so, too.
      if (profile.isPeppol && /-(?:modified|unverified)$/.test(report.ruleSet?.version ?? ""))
        issues.push({ path: [], exact: false, source: "rule", severity: "warning", message: `Not checked with the official rules: ${report.ruleSet!.title}` })
      return { xml, totals: calculated.totals, issues, report }
    },
  }
}
