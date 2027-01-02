// The email that asks the sender of an invoice for a correction, the report to attach, and the email to a customer who
// gets an invoice again. All are written in the browser; nothing about the invoice goes into a link, only the IDs of the rules.
import type { Finding, Report } from "beleglint"
import type { ReadResult } from "beleglint/read"
import { ruleUrl, textOf, titleOf } from "../checker/verdict.ts"
import { formats } from "../viewer/format.ts"
import { paymentFacts } from "../viewer/payment.ts"
import { withoutInvisible } from "../viewer/untrusted.ts"
import type { Locale, Localized } from "../../lib/i18n.ts"
import { vatRelevance } from "../../lib/rule-vat.ts"
import { fieldText, schemeName } from "./field-text.ts"
import type { Change } from "./fields.ts"
import type { Fixed } from "./fix.ts"

export interface Mail {
  /** Empty if the invoice has no usable address. */
  readonly to: string
  readonly subject: string
  readonly body: string
}
/** Other people open these links, so they lead to the real site, also from a preview. */
const SITE = "https://beleglint.com"

type Titles = Readonly<Record<string, string>>

/** More would not be read. The report has all of them. */
const MAX_LISTED = 15
/** Windows and some email programs cut longer links. */
const MAX_LINK = 1900

const en = {
  subject: (invoice: string) => `Please correct ${invoice}`,
  invoice: (number: string) => `invoice ${number}`,
  unknown: "your invoice",
  dated: (date: string) => ` of ${date}`,
  start: (invoice: string) => `Hello,\n\nWe checked ${invoice} and found mistakes.`,
  startWithoutErrors: (invoice: string) => `Hello,\n\nSomething is wrong with ${invoice}:`,
  nothing: "[Describe here what is wrong]",
  format: "The file does not follow the technical format:",
  required: "These mistakes concern data that an invoice needs for VAT:",
  maybeRequired: "These mistakes can affect data that an invoice needs for VAT:",
  rest: "Other mistakes:",
  only: "These are the mistakes:",
  more: (n: number, atLeast: boolean) => (n > 0 ? `and ${atLeast ? "at least " : ""}${n} more, see the report` : "and more, see the report"),
  end: "Usually only the issuer can correct an invoice. Please send us a corrected e-invoice. The report of the check is attached.\n\nKind regards\n",
  endWithoutReport: "Usually only the issuer can correct an invoice. Please send us a corrected e-invoice.\n\nKind regards\n",
  report: { title: "Report of the invoice check", file: "File", invoice: "Invoice", seller: "Seller", checked: "Checked on", rules: "Rules", result: "Result", valid: "no errors", invalid: "invalid", incomplete: "invalid or not fully checked", place: "Place", line: "Line", hidden: (n: number) => `${n} more findings are not listed.`, severities: { error: "Error", warning: "Warning", information: "Note" } },
}
// Businesses write to each other with “Sie”.
const text: Localized<typeof en> = {
  en,
  de: {
    subject: (invoice) => `Bitte um Korrektur: ${invoice}`,
    invoice: (number) => `Rechnung ${number}`,
    unknown: "Ihre Rechnung",
    dated: (date) => ` vom ${date}`,
    start: (invoice) => `Guten Tag,\n\nwir haben ${invoice} geprüft und Fehler gefunden.`,
    startWithoutErrors: (invoice) => `Guten Tag,\n\nbei ${invoice.replace(/^Ihre Rechnung/, "Ihrer Rechnung")} stimmt etwas nicht:`,
    nothing: "[Beschreibe hier, was nicht stimmt]",
    format: "Die Datei hält das technische Format nicht ein:",
    required: "Diese Fehler betreffen Angaben, die eine Rechnung für die Umsatzsteuer braucht:",
    maybeRequired: "Diese Fehler können Angaben betreffen, die eine Rechnung für die Umsatzsteuer braucht:",
    rest: "Weitere Fehler:",
    only: "Das sind die Fehler:",
    more: (n, atLeast) => (n > 0 ? `und ${atLeast ? "mindestens " : ""}${n} weitere, siehe Prüfbericht` : "und weitere, siehe Prüfbericht"),
    end: "In der Regel kann nur der Aussteller eine Rechnung berichtigen. Bitte schicken Sie uns eine korrigierte E-Rechnung. Der Prüfbericht ist angehängt.\n\nViele Grüße\n",
    endWithoutReport: "In der Regel kann nur der Aussteller eine Rechnung berichtigen. Bitte schicken Sie uns eine korrigierte E-Rechnung.\n\nViele Grüße\n",
    report: { title: "Prüfbericht zur Rechnung", file: "Datei", invoice: "Rechnung", seller: "Verkäufer", checked: "Geprüft am", rules: "Regeln", result: "Ergebnis", valid: "keine Fehler", invalid: "ungültig", incomplete: "ungültig oder nicht vollständig geprüft", place: "Stelle", line: "Zeile", hidden: (n) => `${n} weitere Meldungen sind nicht aufgeführt.`, severities: { error: "Fehler", warning: "Warnung", information: "Hinweis" } },
  },
}

/** Text from a stranger's file as part of a line. */
const inline = (value: string | undefined, max = 100) => {
  const line = withoutInvisible(value ?? "").replace(/\s+/g, " ").trim()
  // By characters: half an emoji cannot be part of a link.
  const characters = [...line]
  return characters.length > max ? `${characters.slice(0, max).join("")}…` : line
}
/** A plain address, so that the link cannot get other recipients or fields. */
const address = (value: string | undefined) => (value && value.length <= 254 && /^[\w.+-]+@[a-z\d-]+(\.[a-z\d-]+)+$/i.test(value.trim()) ? value.trim() : undefined)

/** Self-billed invoices, credit notes and debit notes. */
const SELF_BILLED = new Set(["261", "389", "471", "473", "500", "501", "502", "527"])
export const isSelfBilled = ({ invoice }: ReadResult) => SELF_BILLED.has(invoice.typeCode ?? "")
/** Whoever wrote the invoice: usually the seller, with self-billing the buyer. */
const issuerOf = (read: ReadResult | undefined) => (read ? (isSelfBilled(read) ? read.invoice.buyer : read.invoice.seller) : undefined)
const addressOf = (party: { readonly contact?: { readonly email?: string | undefined }; readonly electronicAddress?: { readonly scheme?: string | undefined; readonly value?: string | undefined } } | undefined) =>
  address(party?.contact?.email) ?? (party?.electronicAddress?.scheme === "EM" ? address(party.electronicAddress.value) : undefined) ?? ""

/** "Rechnung 2027-14 vom 4. Januar 2027", as far as the file says so. */
const nameOf = (read: ReadResult | undefined, locale: Locale) => {
  const t = text[locale]
  const number = inline(read?.invoice.number)
  const date = inline(read?.invoice.issueDate)
  return `${number ? t.invoice(number) : t.unknown}${date ? t.dated(formats(locale).date(date)) : ""}`
}

/** The file breaks the format, not a rule about the content. */
const isFormat = (f: Finding) => f.ruleId === "XSD" || !ruleUrl(f, "en")
/** Each rule once. Errors in the format share an ID, and even two that look the same are two mistakes. */
export const distinct = (findings: ReadonlyArray<Finding>) => findings.filter((f, i) => isFormat(f) || findings.findIndex(({ ruleId }) => ruleId === f.ruleId) === i)

export const correctionMail = (read: ReadResult | undefined, report: Report, titles: Titles, locale: Locale): Mail => {
  const t = text[locale]
  const entry = (f: Finding) => {
    const url = ruleUrl(f, locale)
    const title = titleOf(f, titles, locale)
    const line = f.line ? ` (${t.report.line} ${f.line})` : ""
    const what = isFormat(f) ? `${title ? `${title}: ` : ""}${inline(textOf(f), 300)}${line}` : `${title ?? inline(textOf(f), 300)} (${f.ruleId})`
    return `- ${what}${url ? `\n  ${new URL(url, SITE).href}` : ""}`
  }
  const bucket = (f: Finding) => (isFormat(f) ? "format" : vatRelevance(f.ruleId) === "required" ? "required" : vatRelevance(f.ruleId) === "check" ? "check" : "rest")
  const errors = report.findings.filter((f) => f.severity === "error")
  const all = distinct(errors)
  const ordered = (["format", "required", "check", "rest"] as const).flatMap((k) => all.filter((f) => bucket(f) === k))
  const listed = ordered.slice(0, MAX_LISTED)
  const groupOf = (f: Finding) => (bucket(f) === "check" ? "required" : bucket(f))
  const groups = (["format", "required", "rest"] as const).flatMap((k) => {
    const list = listed.filter((f) => groupOf(f) === k)
    if (!list.length) return []
    const heading = k === "rest" && list.length === listed.length ? t.only : k === "required" && list.some((f) => vatRelevance(f.ruleId) === "check") ? t.maybeRequired : t[k]
    return [`${heading}\n${list.map(entry).join("\n")}`]
  })
  const more = ordered.length - listed.length
  const omitted = report.counts.error > errors.length
  const name = nameOf(read, locale)
  return {
    to: addressOf(issuerOf(read)),
    subject: t.subject(name),
    body: [groups.length ? t.start(name) : t.startWithoutErrors(name), ...(groups.length ? groups : [t.nothing]), ...(more > 0 || omitted ? [t.more(more, omitted)] : []), groups.length ? t.end : t.endWithoutReport].join("\n\n"),
  }
}

const again: Localized<{ subject: (invoice: string) => string; start: (invoice: string) => string; changed: string; pages: string; before: (value: string) => string; added: string; same: string; book: string; bookAndPay: string; account: string; end: string }> = {
  en: {
    subject: (invoice) => `Corrected file for ${invoice}`,
    start: (invoice) => `Hello,\n\nPlease find attached ${invoice} once more. This file replaces the one we sent before.`,
    changed: "We only changed:",
    pages: "The pages of the PDF were created anew, so they look different.",
    before: (value) => `before: ${value}`,
    added: "was missing",
    same: "The number, the date and the amounts are the same.",
    book: "Please record the document only once.",
    bookAndPay: "Please record and pay the invoice only once.",
    account: "Our bank details in the invoice have changed. Please check that before you pay, for example by calling a number of ours that you already know.",
    end: "Kind regards\n",
  },
  de: {
    subject: (invoice) => `Korrigierte Datei: ${invoice}`,
    start: (invoice) => `Guten Tag,\n\nim Anhang finden Sie noch einmal unsere ${invoice}. Die Datei ersetzt die vorherige.`,
    changed: "Geändert haben wir nur:",
    pages: "Die Seiten des PDFs wurden neu erstellt und sehen deshalb anders aus.",
    before: (value) => `vorher: ${value}`,
    added: "hat gefehlt",
    same: "Nummer, Datum und Beträge sind gleich geblieben.",
    book: "Bitte buchen Sie das Dokument nur einmal.",
    bookAndPay: "Bitte buchen und bezahlen Sie die Rechnung nur einmal.",
    account: "Die Bankverbindung in der Rechnung hat sich geändert. Bitte prüfen Sie das, bevor Sie überweisen, zum Beispiel mit einem Anruf unter einer Nummer, die Sie schon von uns kennen.",
    end: "Viele Grüße\n",
  },
}

/** To whoever got the invoice, with the corrected file. That is the customer, or with self-billing the seller. */
export const resendMail = (read: ReadResult, { changes, pages }: Pick<Fixed, "changes" | "pages">, locale: Locale): Mail => {
  const t = again[locale]
  const invoice = read.invoice.number ? nameOf(read, locale) : { en: "our invoice", de: "Rechnung" }[locale]
  // The address that was in the invoice was wrong, so it is not used any more.
  const isOwn = !isSelfBilled(read)
  const recipient = isOwn ? read.invoice.buyer : read.invoice.seller
  const changeOf = (id: Change["id"]) => changes.find((c) => c.id === id)
  const endpointChange = changeOf(isOwn ? "BT-49" : "BT-34")
  const contactChange = !isOwn ? changeOf("BT-43") : undefined
  const corrected = endpointChange?.after
  const superseded = new Set(
    [
      endpointChange?.before?.scheme === "EM" ? address(endpointChange.before.value)?.toLowerCase() : undefined,
      address(contactChange?.before?.value)?.toLowerCase(),
    ].filter((v): v is string => v !== undefined),
  )
  const fallbackEndpoint =
    recipient?.electronicAddress?.scheme === "EM" && superseded.has(address(recipient.electronicAddress.value)?.toLowerCase() ?? "")
      ? undefined
      : recipient?.electronicAddress
  const electronicAddress = corrected ?? fallbackEndpoint
  const contactEmail = contactChange?.after.value ?? (recipient?.contact?.email && !superseded.has(address(recipient.contact.email)?.toLowerCase() ?? "") ? recipient.contact.email : undefined)
  const email = contactEmail
  const entry = ({ id, before, after }: Change) => {
    const say = ({ value, scheme }: Change["after"]) => `${inline(value)}${scheme && before?.scheme !== after.scheme ? `, ${inline(schemeName(scheme, locale))}` : ""}`
    return `- ${fieldText[id].name[locale]}: ${say(after)} (${before?.value ? t.before(say(before)) : t.added})`
  }
  return {
    to: (corrected?.scheme === "EM" && address(corrected.value)) || addressOf({ contact: { email }, ...(electronicAddress ? { electronicAddress } : {}) }),
    subject: t.subject(invoice),
    body: [t.start(invoice), `${t.changed}\n${changes.map(entry).join("\n")}`, ...(pages?.kept === false ? [t.pages] : []), ...(isOwn && changes.some(({ id }) => id === "BT-84") ? [t.account] : []), `${t.same} ${isOwn && paymentFacts(read).owes ? t.bookAndPay : t.book}`, t.end].join("\n\n"),
  }
}

/** Opens the email program. Without the text if the link would be too long. */
export const mailLink = ({ to, subject, body }: Mail): { readonly href: string; readonly hasBody: boolean } => {
  const short = `mailto:${to ? encodeURIComponent(to).replace("%40", "@") : ""}?subject=${encodeURIComponent(subject)}`
  const long = `${short}&body=${encodeURIComponent(body.replace(/\r?\n/g, "\r\n"))}`
  return long.length <= MAX_LINK ? { href: long, hasBody: true } : { href: short, hasBody: false }
}

/** Everything the check found, as plain text that any program opens. */
export const reportText = (file: string, read: ReadResult | undefined, report: Report, titles: Titles, locale: Locale, today: string) => {
  const t = text[locale].report
  const hidden = report.counts.error + report.counts.warning + report.counts.information - report.findings.length
  return [
    t.title,
    [
      `${t.file}: ${inline(file)}`,
      `${t.invoice}: ${inline(read?.invoice.number) || "–"}`,
      `${t.seller}: ${inline(read?.invoice.seller?.name) || "–"}`,
      `${t.checked}: ${formats(locale).date(today)} (beleglint, ${new URL(SITE).host})`,
      ...(report.ruleSet ? [`${t.rules}: ${report.ruleSet.title}, ${report.ruleSet.id}@${report.ruleSet.version}`] : []),
      `${t.result}: ${!report.complete ? t.incomplete : report.valid ? t.valid : t.invalid}`,
    ].join("\n"),
    ...report.findings.map((f) => {
      const url = ruleUrl(f, locale)
      const title = titleOf(f, titles, locale)
      return [
        `${t.severities[f.severity]} ${f.ruleId}${title ? `: ${title}` : ""}`,
        inline(textOf(f), 1000),
        ...(f.location ? [`${t.place}: ${inline(f.location, 500)}`] : []),
        ...(f.line ? [`${t.line}: ${f.line}`] : []),
        ...(url ? [new URL(url, SITE).href] : []),
      ].join("\n")
    }),
    ...(hidden > 0 ? [t.hidden(hidden)] : []),
  ].join("\n\n") + "\n"
}
