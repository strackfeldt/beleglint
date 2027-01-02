import type { Localized } from "@/lib/i18n"
import type { CheckError } from "./validator.worker.ts"

/** What beleglint can check, but not here. */
const isPeppol = (e: NoRuleSet) => /^urn:cen\.eu:en16931:2017#compliant#urn:fdc:peppol\.eu:2017:poacc:billing:3\.0(#|::|$)/.test(e.specificationId ?? "")
type NoRuleSet = Extract<CheckError, { kind: "NoMatchingRuleSet" }>

export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const en = {
  drop: "Drop invoices or a folder to check them",
  choose: "Choose files",
  folder: "Choose a folder",
  sample: "Sample invoice",
  samples: { broken: "Sample with mistakes", valid: "Corrected" },
  sheets: {
    broken: "Sample invoice with three mistakes: the buyer reference is missing, the unit “Stunden” is not a valid code, and the amount due is 1,279.00 instead of 1,297.00 euros",
    valid: "The corrected sample invoice: with a buyer reference, the unit code HUR, and 1,297.00 euros due",
  },
  reset: "Back to the sample",
  another: "Check others",
  read: "Read the invoice",
  correct: "Correct the invoice",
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
  moreProblems: (n: number) => `${n} more could not be evaluated`,
  severities: { error: "Error", warning: "Warning", information: "Note" },
  line: (n: number) => `Line ${n}`,
  more: (n: number) => `${n} more not shown`,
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
  noRuleSet: (e: NoRuleSet): string => `No rule set matches this document${e.specificationId ? ` (specification identifier “${e.specificationId}”${e.profile ? `, ${e.profile}` : ""})` : ""}.${isPeppol(e) ? " This website has no Peppol rules. beleglint can check such an invoice on the command line if it is in UBL, but not in CII; the documentation says how under “Peppol”." : ""}`,
  error: (e: CheckError): string => {
    if (e.kind === "start") return "The checker could not start. Reload the page and try again."
    if (e.kind === "crash") return "The check stopped unexpectedly. The file may be too large for this browser. Reload the page before you try again."
    if (e.kind === "cancelled") return "The check was stopped. Try again."
    if (e.kind === "insecure") return "This page needs a secure connection to check invoices. Open it with https:// at the start of the address."
    if (e.kind === "outdated") return "There is a newer version of this page. Reload it to check with the current rules."
    if (e.kind === "rules") return `The rules could not be loaded. Check your connection, then reload the page and try again. (${e.message})`
    if (e.kind === "NoMatchingRuleSet") return `${en.noRuleSet(e)} ${isPeppol(e) ? "Here, you can only choose rules for other invoices." : "Choose one manually."}`
    if (e.kind === "RuleSetNotFound") return `Unknown rule set “${e.requested}”.`
    return e.message
  },
}

export type CheckerText = typeof en

export const text: Localized<CheckerText> = {
  en,
  de: {
    drop: "Loslassen zum Prüfen",
    choose: "Dateien wählen",
    folder: "Ordner wählen",
    sample: "Beispielrechnung",
    samples: { broken: "Beispiel mit Fehlern", valid: "Korrigiert" },
    sheets: {
      broken: "Beispielrechnung mit drei Fehlern: Die Käuferreferenz fehlt, die Einheit „Stunden“ ist kein gültiger Code, und zu zahlen sind 1.279,00 statt 1.297,00 Euro",
      valid: "Die korrigierte Beispielrechnung: mit Käuferreferenz, dem Einheitencode HUR und 1.297,00 Euro zu zahlen",
    },
    reset: "Zurück zum Beispiel",
    another: "Andere prüfen",
    read: "Rechnung lesen",
    correct: "Rechnung korrigieren",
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
    moreProblems: (n) => `${n} weitere ${n === 1 ? "konnte" : "konnten"} nicht ausgewertet werden`,
    severities: { error: "Fehler", warning: "Warnung", information: "Hinweis" },
    line: (n) => `Zeile ${n}`,
    more: (n) => `${n} weitere nicht aufgeführt`,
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
    noRuleSet: (e) => `Zu diesem Dokument passt kein Regelsatz${e.specificationId ? ` (Spezifikationskennung „${e.specificationId}“${e.profile ? `, ${e.profile}` : ""})` : ""}.${isPeppol(e) ? " Diese Website hat keine Peppol-Regeln. Auf der Kommandozeile kann beleglint so eine Rechnung in UBL prüfen, in CII aber nicht. Wie das geht, steht in der Dokumentation unter „Peppol“." : ""}`,
    error: (e) => {
      if (e.kind === "start") return "Die Prüfung konnte nicht starten. Lade die Seite neu und versuch es noch einmal."
      if (e.kind === "crash") return "Die Prüfung wurde unerwartet beendet. Vielleicht ist die Datei zu groß für diesen Browser. Lade die Seite neu, bevor du es noch einmal versuchst."
      if (e.kind === "cancelled") return "Die Prüfung wurde beendet. Versuch es noch einmal."
      if (e.kind === "insecure") return "Diese Seite braucht eine sichere Verbindung, um Rechnungen zu prüfen. Öffne sie mit https:// am Anfang der Adresse."
      if (e.kind === "outdated") return "Es gibt eine neuere Version dieser Seite. Lade sie neu, um mit den aktuellen Regeln zu prüfen."
      if (e.kind === "rules") return `Die Regeln konnten nicht geladen werden. Prüf deine Verbindung, lade dann die Seite neu und versuch es noch einmal. (${e.message})`
      if (e.kind === "NoMatchingRuleSet") return `${text.de.noRuleSet(e)} ${isPeppol(e) ? "Hier kannst du nur Regeln für andere Rechnungen auswählen." : "Wähle selbst einen aus."}`
      if (e.kind === "RuleSetNotFound") return `Unbekannter Regelsatz „${e.requested}“.`
      if (e.kind === "InputError") return `Die Datei ist weder lesbares XML noch ein PDF mit eingebetteter Rechnung. Technische Meldung: ${e.message}`
      return e.message
    },
  },
}
