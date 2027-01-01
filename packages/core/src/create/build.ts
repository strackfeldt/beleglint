// The part of createInvoice that needs no rules: input → XML, and report → result.
import type { Explained } from "../advice.ts"
import { flag, fun, having, type Kinds, oneOf, requireAwaited, requireOptions, text } from "../arguments.ts"
import type { Report } from "../types.ts"
import { isPeppolReport, isUnofficialPeppol, uncheckedPeppol } from "../unsupported.ts"
import { checkInput } from "./check.ts"
import { toCii } from "./cii.ts"
import { InvoiceRejectedError } from "./errors.ts"
import { issuesOf } from "./findings.ts"
import { profileOf } from "./profiles.ts"
import type { Document } from "./shared.ts"
import { checkSyntax } from "./syntax.ts"
import { calculate, type Calculated } from "./totals.ts"
import { type Serialised, serialise } from "./tree.ts"
import type { CoreInvoiceInput, CreatedInvoice, CreateOptions, InputFor, InvoiceInput, InvoiceIssue, InvoiceTotals, Profile, ProfileOption } from "./types.ts"
import { toUbl } from "./ubl.ts"

const checked = (input: CoreInvoiceInput, profile: Profile | undefined, syntax?: CreateOptions["syntax"]): Calculated => {
  const issues = checkInput(input, profileOf(profile))
  issues.throwIfAny()
  const calculated = calculate(input, issues)
  if (syntax) checkSyntax(input, calculated, syntax, issues)
  issues.throwIfAny()
  return calculated
}

export const CREATE_OPTIONS: Kinds<CreateOptions> = {
  syntax: oneOf("ubl", "cii"),
  profile: text, // see profileOf
  validate: flag,
  validator: having("a validator, such as createValidator returns", { validate: fun }),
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
  // The second argument may be an index, see above. The options of createInvoice may be given here, too.
  if (typeof options !== "number") requireOptions<CreateOptions>("calculateTotals", options as CreateOptions | undefined, CREATE_OPTIONS)
  requireAwaited("calculateTotals", input)
  return checked(input, options?.profile).totals
}

export interface Built {
  readonly xml: string
  readonly totals: InvoiceTotals
  /** What to say about the input, whatever the rules say about the invoice. */
  readonly remarks: ReadonlyArray<InvoiceIssue>
  /** Why the invoice cannot be checked, or has not been checked by the rules of its profile. Without a report: with the rules of beleglint alone. */
  readonly unchecked: (report?: Report) => Explained | undefined
  /** The created invoice; throws an InvoiceRejectedError if the report is not a pass. */
  readonly finish: (report: Report) => CreatedInvoice
}

/** Whether an invoice has something for which EN 16931 in CII has no field, or that its rules refuse. */
const needsExtended = (input: CoreInvoiceInput) => {
  if (input.paymentDiscounts?.length) return true
  try {
    checked(input, "en16931", "cii")
    return false
  } catch {
    return true
  }
}

/** What we wrote ourselves is no attack, however long. */
export const NO_LIMIT = { maxTags: Infinity } as const

export const build = (input: CoreInvoiceInput, options: { readonly syntax: CreateOptions["syntax"]; readonly profile?: Profile } | undefined): Built => {
  const syntax = options?.syntax
  if (syntax !== "ubl" && syntax !== "cii") throw new TypeError('createInvoice needs the option syntax: "ubl" or "cii".')
  requireAwaited("createInvoice", input)
  const profile = profileOf(options?.profile)
  if (profile.isPeppol && syntax !== "ubl") throw new TypeError('Peppol invoices can only be created as UBL. Use syntax: "ubl".')
  if (profile.isExtended && syntax !== "cii") throw new TypeError('The ZUGFeRD profile EXTENDED only exists in CII. Use syntax: "cii".')
  const calculated = checked(input, options?.profile, syntax)
  const remarks: ReadonlyArray<InvoiceIssue> = profile.isExtended && !needsExtended(input)
    ? [{ path: [], exact: false, source: "input", severity: "warning", message: 'Nothing in this invoice needs the profile EXTENDED, which recipients do not have to accept. Use "en16931" instead.' }]
    : []
  const document: Document = (syntax === "ubl" ? toUbl : toCii)(input, calculated, profile)
  const serialised: Serialised = serialise(document.root, document.namespaces)
  const { xml } = serialised
  return {
    xml,
    totals: calculated.totals,
    remarks,
    unchecked: (report) => {
      if (!profile.isPeppol || (report && isPeppolReport(report))) return undefined
      return uncheckedPeppol(report ? `The Peppol invoice was checked with other rules (${report.ruleSet?.id ?? "none"}), not with those of OpenPeppol.` : "The rules of OpenPeppol, which a Peppol invoice must follow, are not part of beleglint.")
    },
    finish: (report) => {
      const issues = [...remarks, ...issuesOf(report, document.root, serialised)]
      if (isUnofficialPeppol(report))
        issues.push({ path: [], exact: false, source: "rule", severity: "warning", message: `Not checked with the official rules: ${report.ruleSet!.title}` })
      if (!report.valid || !report.complete) throw new InvoiceRejectedError(issues, xml, report)
      return { xml, totals: calculated.totals, issues, report }
    },
  }
}
