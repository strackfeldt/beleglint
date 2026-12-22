// The part of createInvoice that needs no rules: input → XML, and report → result.
import type { Report } from "../types.ts"
import { checkInput } from "./check.ts"
import { toCii } from "./cii.ts"
import { InvoiceInputError, InvoiceRejectedError } from "./errors.ts"
import { issuesOf } from "./findings.ts"
import type { Document } from "./shared.ts"
import { calculate, type Calculated } from "./totals.ts"
import { type Serialised, serialise } from "./tree.ts"
import type { CreatedInvoice, CreateOptions, InvoiceInput, InvoiceTotals } from "./types.ts"
import { toUbl } from "./ubl.ts"

const checked = (input: InvoiceInput, syntax?: CreateOptions["syntax"]): Calculated => {
  const issues = checkInput(input)
  if (issues.list.length) throw new InvoiceInputError(issues.list)
  if (syntax === "cii" && (input.precedingInvoices?.length ?? 0) > 1)
    issues.add(["precedingInvoices", 1], "CII holds one preceding invoice. Use UBL to refer to several.")
  const calculated = calculate(input, issues)
  if (issues.list.length) throw new InvoiceInputError(issues.list)
  return calculated
}

/**
 * Totals of an invoice, calculated as EN 16931 prescribes. Works offline and without rules, for
 * example in a form.
 * @throws {InvoiceInputError}
 */
export const calculateTotals = (input: InvoiceInput): InvoiceTotals => checked(input).totals

export interface Built {
  readonly xml: string
  readonly totals: InvoiceTotals
  /** The created invoice; throws an InvoiceRejectedError if the report is not a pass. */
  readonly finish: (report: Report) => CreatedInvoice
}

export const build = (input: InvoiceInput, syntax: CreateOptions["syntax"]): Built => {
  if (syntax !== "ubl" && syntax !== "cii") throw new TypeError('createInvoice needs the option syntax: "ubl" or "cii".')
  const calculated = checked(input, syntax)
  const document: Document = syntax === "ubl" ? toUbl(input, calculated) : toCii(input, calculated)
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
