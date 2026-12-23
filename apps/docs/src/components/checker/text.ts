import type { Localized } from "@/lib/i18n"
import type { CheckError } from "./validator.worker.ts"

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const en = {
  drop: "Drop your invoice here",
  choose: "Choose a file",
  privacy: "XML (UBL or CII), or a ZUGFeRD or Factur-X PDF. It is checked in this browser tab and never uploaded.",
  specimen: "Sample invoice: total 1,297.00 euros, amount due 1,279.00 euros",
  sample: "No invoice at hand? This one has three mistakes.",
  checkSample: "Check this invoice",
  checkCorrected: "Check the corrected one",
  sampleFailed: (status: number) => `Could not load the sample (HTTP ${status}).`,
  reset: "Start over",
  another: "Check another file",
  busy: "Checking…",
  busyText: "The first check loads the rules and takes a little longer.",
  failed: "Could not be checked",
  how: "How it was checked",
  verdicts: { valid: "Valid", invalid: "Invalid", incomplete: "Not fully checked" },
  errors: (n: number) => count(n, "error", "errors"),
  warnings: (n: number) => count(n, "warning", "warnings"),
  notes: (n: number) => count(n, "note", "notes"),
  noFindings: "No errors, no warnings",
  incomplete: "Some rules did not run, so there may be more to fix.",
  problem: "could not be evaluated:",
  severities: { error: "Error", warning: "Warning", information: "Note" },
  line: (n: number) => `Line ${n}`,
  ruleSet: "Rule set",
  embeddedFile: "Embedded file",
  specification: "Specification",
  steps: "Steps",
  statuses: { passed: "Passed", failed: "Failed", skipped: "Skipped" },
  /** Why a step was skipped, as the report says it. */
  reason: (reason: string) => reason,
  time: "Time",
  checkWith: "Check with",
  auto: "The rules the invoice names",
  byDate: "version by date",
  date: "Rules valid on (default: issue date)",
  error: (e: CheckError): string => {
    if (e.kind === "start") return "The checker could not start. Reload the page and try again."
    if (e.kind === "NoMatchingRuleSet")
      return `No rule set matches this document${e.specificationId ? ` (specification identifier “${e.specificationId}”${e.profile ? `, ${e.profile}` : ""})` : ""}. Choose one manually.`
    if (e.kind === "RuleSetNotFound") return `Unknown rule set “${e.requested}”.`
    return e.message
  },
}

export type CheckerText = typeof en

export const text: Localized<CheckerText> = {
  en,
  de: {
    drop: "Zieh deine Rechnung hierher",
    choose: "Datei auswählen",
    privacy: "XML (UBL oder CII) oder ein ZUGFeRD- oder Factur-X-PDF. Geprüft wird in diesem Browser-Tab, die Datei wird nicht hochgeladen.",
    specimen: "Beispielrechnung: Gesamtbetrag 1.297,00 Euro, zu zahlen 1.279,00 Euro",
    sample: "Keine Rechnung zur Hand? Diese hier hat drei Fehler.",
    checkSample: "Diese Rechnung prüfen",
    checkCorrected: "Korrigierte Fassung prüfen",
    sampleFailed: (status) => `Das Beispiel konnte nicht geladen werden (HTTP ${status}).`,
    reset: "Von vorn",
    another: "Andere Datei prüfen",
    busy: "Wird geprüft …",
    busyText: "Die erste Prüfung lädt die Regeln und dauert etwas länger.",
    failed: "Konnte nicht geprüft werden",
    how: "So wurde geprüft",
    verdicts: { valid: "Gültig", invalid: "Ungültig", incomplete: "Nicht vollständig geprüft" },
    errors: (n) => `${n} Fehler`,
    warnings: (n) => count(n, "Warnung", "Warnungen"),
    notes: (n) => count(n, "Hinweis", "Hinweise"),
    noFindings: "Keine Fehler, keine Warnungen",
    incomplete: "Einige Regeln wurden nicht ausgeführt, es kann also weitere Fehler geben.",
    problem: "konnte nicht ausgewertet werden:",
    severities: { error: "Fehler", warning: "Warnung", information: "Hinweis" },
    line: (n) => `Zeile ${n}`,
    ruleSet: "Regelsatz",
    embeddedFile: "Eingebettete Datei",
    specification: "Spezifikation",
    steps: "Schritte",
    statuses: { passed: "Bestanden", failed: "Nicht bestanden", skipped: "Übersprungen" },
    reason: (reason) => (reason === "XML Schema validation failed" ? "wegen Fehlern im XML-Schema" : reason),
    time: "Dauer",
    checkWith: "Prüfen mit",
    auto: "Regeln laut Rechnung",
    byDate: "Version nach Datum",
    date: "Regeln gültig am (sonst: Rechnungsdatum)",
    error: (e) => {
      if (e.kind === "start") return "Die Prüfung konnte nicht starten. Lade die Seite neu und versuch es noch einmal."
      if (e.kind === "NoMatchingRuleSet")
        return `Zu diesem Dokument passt kein Regelsatz${e.specificationId ? ` (Spezifikationskennung „${e.specificationId}“${e.profile ? `, ${e.profile}` : ""})` : ""}. Wähle selbst einen aus.`
      if (e.kind === "RuleSetNotFound") return `Unbekannter Regelsatz „${e.requested}“.`
      if (e.kind === "InputError") return `Die Datei ist weder lesbares XML noch ein PDF mit eingebetteter Rechnung. Technische Meldung: ${e.message}`
      return e.message
    },
  },
}
