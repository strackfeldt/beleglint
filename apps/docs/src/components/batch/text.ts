import { count, text as checker } from "@/components/checker/text"
import type { Locale, Localized } from "@/lib/i18n"
import { MAX_BYTES } from "./files"
import type { BatchError } from "./check-file"

export type Status = "invalid" | "incomplete" | "failed" | "valid"

const megabytes = MAX_BYTES / 1024 / 1024

const en = {
  drop: "Drop invoices or a whole folder here",
  dropNow: "Drop to check them",
  formats: "XML and PDF files, also in subfolders",
  files: "Choose files",
  folder: "Choose a folder",
  native: "When you choose a folder, your browser may ask whether to “upload” the files. It only lets this page read them; nothing leaves your computer.",
  nothing: "No XML or PDF files found",
  skipped: (n: number) => `${count(n, "other file was", "other files were")} left out, because only XML and PDF files can be invoices.`,
  collecting: "Looking for invoices…",
  running: "Checking…",
  progress: (done: number, all: number) => `${done} of ${all}`,
  cancel: "Cancel",
  stopped: (left: number) => `Stopped, ${count(left, "file", "files")} not checked`,
  resume: "Continue",
  done: (n: number) => count(n, "file checked", "files checked"),
  csv: "Download CSV",
  clear: "Check others",
  show: "Show",
  all: "All",
  statuses: { valid: "Valid", invalid: "Invalid", incomplete: "Not fully checked", failed: "Could not be checked" } satisfies Record<Status, string>,
  waiting: "Not checked",
  none: "No files here so far",
  more: (n: number) => `Show ${n} more`,
  hidden: (n: number) => `${count(n, "more finding is", "more findings are")} not listed here. Check the file on the home page to see all of them.`,
  hiddenShort: (n: number) => `${n} more`,
  columns: ["File", "Result", "Errors", "Warnings", "Notes", "Findings", "Rule set", "Specification", "Remark"],
  separator: "," as "," | ";",
  file: "invoice-check",
  error: {
    unreadable: "The browser could not open it. It may have been moved, or you may not be allowed to read it.",
    size: `Larger than ${megabytes} MB. Check it on its own on the home page.`,
    timeout: "The check took too long and was ended.",
    crash: "The check stopped unexpectedly. The file may be too large for this browser.",
    start: "The checker could not start. Check your connection, then continue. The results so far are kept.",
    rules: "The rules could not be loaded. Check your connection, then continue. The results so far are kept.",
  },
}
export type BatchText = typeof en

export const text: Localized<BatchText> = {
  en,
  de: {
    drop: "Zieh Rechnungen oder einen ganzen Ordner hierher",
    dropNow: "Loslassen, um sie zu prüfen",
    formats: "XML- und PDF-Dateien, auch in Unterordnern",
    files: "Dateien wählen",
    folder: "Ordner wählen",
    native: "Wenn du einen Ordner wählst, fragt dein Browser vielleicht, ob du die Dateien „hochladen“ willst. Damit darf nur diese Seite sie lesen; nichts verlässt deinen Computer.",
    nothing: "Keine XML- oder PDF-Dateien gefunden",
    skipped: (n) => `${count(n, "andere Datei wurde", "andere Dateien wurden")} ausgelassen, denn nur XML- und PDF-Dateien können Rechnungen sein.`,
    collecting: "Rechnungen werden gesucht …",
    running: "Wird geprüft …",
    progress: (done, all) => `${done} von ${all}`,
    cancel: "Abbrechen",
    stopped: (left) => `Angehalten, ${count(left, "Datei", "Dateien")} nicht geprüft`,
    resume: "Fortsetzen",
    done: (n) => count(n, "Datei geprüft", "Dateien geprüft"),
    csv: "CSV herunterladen",
    clear: "Andere prüfen",
    show: "Anzeigen",
    all: "Alle",
    statuses: { valid: "Gültig", invalid: "Ungültig", incomplete: "Nicht vollständig geprüft", failed: "Nicht prüfbar" },
    waiting: "Nicht geprüft",
    none: "Hier sind bisher keine Dateien",
    more: (n) => `${n} weitere anzeigen`,
    hidden: (n) => `${count(n, "weitere Meldung ist", "weitere Meldungen sind")} hier nicht aufgeführt. Prüf die Datei auf der Startseite, um alle zu sehen.`,
    hiddenShort: (n) => `${n} weitere`,
    columns: ["Datei", "Ergebnis", "Fehler", "Warnungen", "Hinweise", "Meldungen", "Regelsatz", "Spezifikation", "Bemerkung"],
    separator: ";",
    file: "rechnungspruefung",
    error: {
      unreadable: "Der Browser konnte sie nicht öffnen. Vielleicht wurde sie verschoben, oder du darfst sie nicht lesen.",
      size: `Größer als ${megabytes} MB. Prüf sie einzeln auf der Startseite.`,
      timeout: "Die Prüfung hat zu lange gedauert und wurde beendet.",
      crash: "Die Prüfung wurde unerwartet beendet. Vielleicht ist die Datei zu groß für diesen Browser.",
      start: "Die Prüfung konnte nicht starten. Prüf deine Verbindung und setz sie dann fort. Die bisherigen Ergebnisse bleiben erhalten.",
      rules: "Die Regeln konnten nicht geladen werden. Prüf deine Verbindung und setz die Prüfung dann fort. Die bisherigen Ergebnisse bleiben erhalten.",
    },
  },
}

/** Why a file has no report. */
export const reasonOf = (e: BatchError, locale: Locale) => {
  switch (e.kind) {
    case "unreadable":
    case "size":
    case "timeout":
    case "crash":
    case "start":
      return text[locale].error[e.kind]
    case "rules":
      return `${text[locale].error.rules} (${e.message})`
    case "NoMatchingRuleSet": // choosing a rule set is only possible on the home page
      return checker[locale].noRuleSet(e)
    default:
      return checker[locale].error(e)
  }
}
