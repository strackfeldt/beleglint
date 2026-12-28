import type { Finding, Report } from "beleglint"

/** Most messages repeat the rule ID, as "[BR-01]-An Invoice shall …". */
export const textOf = (f: Finding) => f.message.replace(/^\[[^\]]+\]\s*-?\s*/, "")

/** A report that is not complete is neither a pass nor the whole list of mistakes. */
export const verdictOf = (report: Report) => (!report.complete ? "incomplete" : report.valid ? "valid" : "invalid")
