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
  readonly issues: ReadonlyArray<InvoiceIssue>
  constructor(issues: ReadonlyArray<InvoiceIssue>) {
    super(`The invoice input has problems:${summary(issues)}`)
    this.issues = issues
  }
}

/** The official rules reject the invoice, or could not be checked completely. */
export class InvoiceRejectedError extends Error {
  readonly _tag = "beleglint/InvoiceRejectedError"
  override readonly name = "InvoiceRejectedError"
  readonly issues: ReadonlyArray<InvoiceIssue>
  readonly xml: string
  readonly report: Report
  constructor(issues: ReadonlyArray<InvoiceIssue>, xml: string, report: Report) {
    super(report.complete ? `The invoice breaks official rules:${summary(issues)}` : `The invoice could not be checked completely.${summary(issues)}`)
    this.issues = issues
    this.xml = xml
    this.report = report
  }
}
