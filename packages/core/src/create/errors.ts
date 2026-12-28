import { isUnofficialPeppol } from "../unsupported.ts"
import type { Report } from "../types.ts"
import type { InvoiceIssue } from "./types.ts"

const summary = (issues: ReadonlyArray<InvoiceIssue>) =>
  issues
    .filter((i) => i.severity === "error")
    .map((i) => `\n  ${i.path.length ? `${formatPath(i.path)}: ` : ""}${i.message}${i.ruleId ? ` [${i.ruleId}]` : ""}`)
    .join("")

/** `["lines", 1, "unit"]` → `lines[1].unit` */
export const formatPath = (path: ReadonlyArray<string | number>): string =>
  path.map((p, i) => (typeof p === "number" ? `[${p}]` : i ? `.${p}` : p)).join("")

/** The input is wrong or incomplete; no XML was written. */
export class InvoiceInputError extends Error {
  readonly _tag = "beleglint/InvoiceInputError"
  override readonly name = "InvoiceInputError"
  /** At most 10,000, the first ones. */
  readonly issues: ReadonlyArray<InvoiceIssue>
  /** How many more there are. Missing if `issues` has all of them. */
  declare readonly omittedIssues?: number
  constructor(issues: ReadonlyArray<InvoiceIssue>, omittedIssues = 0) {
    super(`The invoice input has problems:${summary(issues)}${omittedIssues ? `\n  … and ${omittedIssues.toLocaleString("en")} more` : ""}`)
    this.issues = issues
    if (omittedIssues) this.omittedIssues = omittedIssues
  }
}

/** Why there is no invoice, without a full stop. */
export const rejection = (report: Report): string =>
  !report.complete ? "The invoice could not be checked completely" : isUnofficialPeppol(report) ? "The invoice breaks the rules, which are not the official ones" : "The invoice breaks official rules"

/** The rules reject the invoice, or could not be checked completely. */
export class InvoiceRejectedError extends Error {
  readonly _tag = "beleglint/InvoiceRejectedError"
  override readonly name = "InvoiceRejectedError"
  readonly issues: ReadonlyArray<InvoiceIssue>
  readonly xml: string
  readonly report: Report
  constructor(issues: ReadonlyArray<InvoiceIssue>, xml: string, report: Report) {
    super(`${rejection(report)}${report.complete ? ":" : "."}${summary(issues)}`)
    this.issues = issues
    this.xml = xml
    this.report = report
  }
}
