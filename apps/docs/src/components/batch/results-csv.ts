// The results of many invoices as CSV, for the website and the desktop app.
import type { Report } from "beleglint"
import { bySeverity } from "../checker/severity.ts"
import { textOf, verdictOf } from "../checker/verdict.ts"
import { accountingProfileOf, accountingText } from "../../lib/accounting-profiles.ts"
import { toCsv } from "./csv.ts"

export type Status = "invalid" | "incomplete" | "failed" | "valid"

const en = {
  statuses: { valid: "Valid", invalid: "Invalid", incomplete: "Not fully checked", failed: "Could not be checked" } as Readonly<Record<Status, string>>,
  waiting: "Not checked",
  hiddenShort: (n: number) => `${n} more`,
  columns: ["File", "Result", "Errors", "Warnings", "Notes", "Findings", "Rule set", "Specification", "Remark"] as ReadonlyArray<string>,
  separator: "," as "," | ";",
  file: "invoice-check",
}
export const csvText: Readonly<Record<"en" | "de", typeof en>> = {
  en,
  de: {
    statuses: { valid: "Gültig", invalid: "Ungültig", incomplete: "Nicht vollständig geprüft", failed: "Nicht prüfbar" },
    waiting: "Nicht geprüft",
    hiddenShort: (n) => `${n} weitere`,
    columns: ["Datei", "Ergebnis", "Fehler", "Warnungen", "Hinweise", "Meldungen", "Regelsatz", "Spezifikation", "Bemerkung"],
    separator: ";",
    file: "rechnungspruefung",
  },
}

export interface CheckedFile {
  readonly path: string
  /** Missing if the file has not been checked. `failure`: why there is no report. */
  readonly result?: { readonly report: Report } | { readonly failure: string } | undefined
}

/** Findings that are counted, but not in the report. */
export const hiddenOf = (report: Report) => report.counts.error + report.counts.warning + report.counts.information - report.findings.length

/** The day is the local one. */
export const csvName = (locale: "en" | "de") => `${csvText[locale].file}-${new Date().toLocaleDateString("sv")}.csv`

export const resultsCsv = (files: ReadonlyArray<CheckedFile>, locale: "en" | "de", titleOf: (ruleId: string) => string | undefined) => {
  const t = csvText[locale]
  const rows = files.map(({ path, result }) => {
    if (!result) return [path, t.waiting, "", "", "", "", "", "", ""]
    if ("failure" in result) return [path, t.statuses.failed, "", "", "", result.failure, "", "", ""]
    const { report } = result
    const { error, warning, information } = report.counts
    // A rule often fires on many lines of an invoice; once is enough here.
    const findings = new Set(report.findings.toSorted(bySeverity).map((f) => `${f.ruleId}: ${titleOf(f.ruleId) ?? textOf(f).trim()}`))
    const hidden = hiddenOf(report)
    const profile = accountingProfileOf(report)
    return [
      path,
      t.statuses[verdictOf(report)],
      error,
      warning,
      information,
      [...findings, ...(hidden > 0 ? [t.hiddenShort(hidden)] : [])].join("; "),
      report.ruleSet ? `${report.ruleSet.id}@${report.ruleSet.version}` : "",
      report.document.specificationId?.trim() ?? "",
      profile ? accountingText[locale].one(profile) : "",
    ]
  })
  return toCsv([t.columns, ...rows], t.separator)
}
