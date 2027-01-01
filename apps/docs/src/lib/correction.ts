// What to do about a mistake in an invoice under German law: a few questions, and the answer they lead to.
// Everybody gets the same answers; who knows what they need can choose one directly.
//
// Only the issuer can correct an invoice (UStAE 14.11 (2)). Nothing here decides about tax: where that would be
// needed, the answer is to ask a tax adviser. `toConfirm` says what a tax adviser still has to confirm before launch.
import type { Localized } from "./i18n.ts"
import type { VatRelevance } from "./rule-vat.ts"

export interface Answers {
  /** Who is asking: the issuer or someone who acts for them, or the recipient. */
  readonly role?: "issuer" | "recipient"
  /** Where the invoice is. */
  readonly state?: "not-sent" | "rejected" | "delivered"
  /** What has to change. */
  readonly change?: "data" | "price" | "too-much-vat"
  /** Whether data that the law requires changes. Only asked if the check of the file does not say so. */
  readonly required?: "yes" | "no" | "unsure"
}
export type QuestionId = keyof Answers
export type PathId = "request" | "send" | "resend" | "ask-first" | "correct" | "cancel" | "no-correction" | "adviser"
export type Step = { readonly question: QuestionId } | { readonly path: PathId }

/** The next question, or the answer. `found`: what the mistakes in the file mean, if it was checked. */
export const nextStep = ({ role, state, change, required }: Answers, found?: VatRelevance): Step => {
  if (!role) return { question: "role" }
  if (role === "recipient") return { path: "request" }
  if (!state) return { question: "state" }
  if (state === "not-sent") return { path: "send" }
  if (!change) return { question: "change" }
  if (change === "price") return { path: "no-correction" }
  if (change === "too-much-vat") return { path: "adviser" }
  const known = found === "required" ? "yes" : found === "other" ? "no" : required
  if (!known) return { question: "required" }
  // Not sure: a correction is also right if only other data changes.
  if (known !== "no") return { path: "correct" }
  return { path: state === "rejected" ? "resend" : "ask-first" }
}

/** What someone who knows what they need can choose directly. */
export const directPaths = ["resend", "correct", "cancel", "request"] as const satisfies ReadonlyArray<PathId>

// ---- Texts ----

export interface Question {
  readonly title: Localized
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: Localized; readonly hint?: Localized }>
}

export const questions: Record<QuestionId, Question> = {
  role: {
    title: { en: "Whose invoice is it?", de: "Von wem ist die Rechnung?" },
    options: [
      { value: "issuer", label: { en: "I wrote it", de: "Ich habe sie geschrieben" }, hint: { en: "Or you act for the business that did", de: "Oder du handelst für den Betrieb, der sie geschrieben hat" } },
      { value: "recipient", label: { en: "I received it", de: "Ich habe sie bekommen" }, hint: { en: "From a supplier, for example", de: "Zum Beispiel von einem Lieferanten" } },
    ],
  },
  state: {
    title: { en: "Where is the invoice now?", de: "Wo ist die Rechnung jetzt?" },
    options: [
      { value: "not-sent", label: { en: "I have not sent it yet", de: "Ich habe sie noch nicht verschickt" } },
      { value: "rejected", label: { en: "It was rejected", de: "Sie wurde abgelehnt" }, hint: { en: "By the customer or an invoice portal", de: "Vom Kunden oder von einem Rechnungsportal" } },
      { value: "delivered", label: { en: "The customer has it", de: "Der Kunde hat sie" }, hint: { en: "And has not rejected it", de: "Und hat sie nicht abgelehnt" } },
    ],
  },
  change: {
    title: { en: "What has to change?", de: "Was muss sich ändern?" },
    options: [
      { value: "data", label: { en: "Something in it is wrong or missing", de: "Etwas ist falsch oder fehlt" } },
      { value: "price", label: { en: "We agreed on a lower price afterwards", de: "Wir haben uns nachträglich auf einen niedrigeren Preis geeinigt" }, hint: { en: "For example Skonto or a discount after a complaint. The work itself stays the same", de: "Zum Beispiel Skonto oder ein Nachlass nach einer Reklamation. Die Leistung selbst bleibt gleich" } },
      { value: "too-much-vat", label: { en: "It charges too much VAT", de: "Es ist zu viel Umsatzsteuer ausgewiesen" }, hint: { en: "For example 19 % instead of 7 %, or VAT although none is due", de: "Zum Beispiel 19 % statt 7 % oder Umsatzsteuer, obwohl keine anfällt" } },
    ],
  },
  required: {
    title: { en: "Does any of this change?", de: "Ändert sich etwas davon?" },
    options: [
      {
        value: "yes",
        label: { en: "Yes", de: "Ja" },
        hint: {
          en: "Name or address, tax number or VAT ID, invoice number or date, what was delivered and how much, time of delivery, amounts, VAT",
          de: "Name oder Anschrift, Steuernummer oder USt-IdNr., Rechnungsnummer oder -datum, was und wie viel geliefert wurde, Zeitpunkt der Lieferung oder Leistung, Beträge, Umsatzsteuer",
        },
      },
      { value: "no", label: { en: "No, only something else", de: "Nein, nur etwas anderes" }, hint: { en: "For example the Leitweg-ID, an order number, a contact or the bank details", de: "Zum Beispiel Leitweg-ID, Bestellnummer, Ansprechpartner oder Bankverbindung" } },
      { value: "unsure", label: { en: "I am not sure", de: "Ich bin nicht sicher" } },
    ],
  },
}

export interface Source {
  readonly name: Localized
  readonly url: string
}
const same = (name: string) => ({ en: name, de: name })
const correcting: Source = { name: same("UStAE 14.11"), url: "https://www.steuerschroeder.de/steuergesetze/ustae/14.11" }
const regulation: Source = { name: same("§ 31 (5) UStDV"), url: "https://www.gesetze-im-internet.de/ustdv_1980/__31.html" }
const overcharged: Source = { name: same("UStAE 14c.1"), url: "https://www.steuerschroeder.de/steuergesetze/ustae/14c.1" }
const letter2025: Source = { name: { en: "Ministry of Finance, 15 October 2025", de: "BMF-Schreiben vom 15.10.2025" }, url: "https://www.steuerschroeder.de/blog/wp-content/uploads/2025/10/2025-10-15-einfuehrung-obligatorische-e-rechnung.pdf" }
const letter2026: Source = { name: { en: "Ministry of Finance, 15 October 2026", de: "BMF-Schreiben vom 15.10.2026" }, url: "https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2026-10-15-obligatorische-elektronische-rechnung.pdf?__blob=publicationFile&v=2" }

export interface Path {
  readonly title: Localized
  /** Why this is the answer. */
  readonly why: Localized
  readonly steps: Localized<ReadonlyArray<string>>
  readonly sources: ReadonlyArray<Source>
  /** For us, not for the page. */
  readonly toConfirm?: string
}

const ownSoftware = {
  en: "Make the same change in your invoicing software. Otherwise your books do not match, and the next invoice may have the same mistake.",
  de: "Ändere dasselbe in deinem Rechnungsprogramm. Sonst passt deine Buchhaltung nicht dazu, und die nächste Rechnung hat vielleicht denselben Fehler.",
}
const keepBoth = { en: "Keep both files, the original unchanged.", de: "Bewahre beide Dateien auf, das Original unverändert." }

export const paths: Record<PathId, Path> = {
  request: {
    title: { en: "Ask the sender for a correction", de: "Bitte den Absender um eine Korrektur" },
    why: { en: "Only the business that issued an invoice can correct it. If you change the file yourself, that has no effect for VAT.", de: "Nur wer eine Rechnung ausgestellt hat, kann sie berichtigen. Änderst du die Datei selbst, gilt das für die Umsatzsteuer nicht." },
    steps: {
      en: ["Send the sender the list of mistakes. We prepare the email.", "Keep the invoice and the report of the check.", "If required VAT data is wrong, wait for the correction before you deduct the input VAT."],
      de: ["Schick dem Absender die Liste der Fehler. Wir bereiten die E-Mail vor.", "Bewahre die Rechnung und den Prüfbericht auf.", "Sind Pflichtangaben zur Umsatzsteuer falsch, warte mit dem Vorsteuerabzug auf die Korrektur."],
    },
    sources: [correcting, letter2025],
    toConfirm: "Whether “wait with the input VAT” is right as general advice. Exception not shown: self-billing agreed beforehand.",
  },
  send: {
    title: { en: "Fix it, then send it", de: "Korrigieren und dann verschicken" },
    why: { en: "Nobody has the invoice yet, so there is nothing to correct formally.", de: "Noch hat niemand die Rechnung. Deshalb ist keine förmliche Berichtigung nötig." },
    steps: { en: ["Correct the mistakes and check the file again.", ownSoftware.en], de: ["Behebe die Fehler und prüf die Datei noch einmal.", ownSoftware.de] },
    sources: [],
    toConfirm: "Whether an invoice that is already booked but not sent needs a cancellation in the books.",
  },
  resend: {
    title: { en: "Fix it and send it again with the same number", de: "Korrigieren und mit derselben Nummer erneut senden" },
    why: { en: "Nothing that VAT law requires changes. It stays the same invoice, so number, date and amounts stay as they are.", de: "Es ändert sich keine Pflichtangabe zur Umsatzsteuer. Es bleibt dieselbe Rechnung, also bleiben auch Nummer, Datum und Beträge gleich." },
    steps: {
      en: ["Correct only the mistake and check the file again.", "Tell the customer that this file replaces the rejected one, so that nobody books or pays it twice.", ownSoftware.en, keepBoth.en],
      de: ["Behebe nur den Fehler und prüf die Datei noch einmal.", "Sag dem Kunden, dass diese Datei die abgelehnte ersetzt. So wird nichts doppelt gebucht oder bezahlt.", ownSoftware.de, keepBoth.de],
    },
    sources: [letter2025, overcharged],
    toConfirm: "The same number when sending again: our reading of no. 35a together with UStAE 14c.1 (4). No source says it directly.",
  },
  "ask-first": {
    title: { en: "Ask the customer if they need a new file", de: "Frag den Kunden, ob er eine neue Datei braucht" },
    why: { en: "The mistake does not matter for VAT, and the customer has not rejected the invoice. A second file could be booked twice.", de: "Für die Umsatzsteuer spielt der Fehler keine Rolle, und der Kunde hat die Rechnung nicht abgelehnt. Eine zweite Datei könnte doppelt gebucht werden." },
    steps: {
      en: ["Tell the customer what is wrong, for example the new bank details.", "If they want a new file, send it with the same number, date and amounts, and say that it replaces the first one.", ownSoftware.en],
      de: ["Sag dem Kunden, was nicht stimmt, zum Beispiel die Bankverbindung.", "Möchte er eine neue Datei, schick sie mit derselben Nummer, demselben Datum und denselben Beträgen. Schreib dazu, dass sie die erste ersetzt.", ownSoftware.de],
    },
    sources: [letter2025],
    toConfirm: "The same number, as for sending again.",
  },
  correct: {
    title: { en: "Create a corrected invoice", de: "Eine Rechnungskorrektur erstellen" },
    why: { en: "Data that VAT law requires may change, and the customer already has the first invoice. The correction must clearly say which invoice it belongs to.", de: "Es kann sich eine Pflichtangabe zur Umsatzsteuer ändern, und die erste Rechnung ist schon beim Kunden. Die Korrektur muss klar sagen, zu welcher Rechnung sie gehört." },
    steps: {
      en: ["Create an invoice of type 384 that names the number and date of the original.", "State in a note that it replaces the original. Some recipients otherwise read type 384 as a credit.", "We suggest a number of its own. The law does not require it, but some software rejects a number it already knows.", "If an invoice portal refused the file before the customer got it, ask there whether they expect a correction or simply a new file.", ownSoftware.en, keepBoth.en],
      de: ["Erstelle eine Rechnung vom Typ 384, die Nummer und Datum des Originals nennt.", "Schreib in eine Bemerkung, dass sie das Original ersetzt. Manche Empfänger verstehen Typ 384 sonst als Gutschrift.", "Wir empfehlen eine eigene Nummer. Vorgeschrieben ist sie nicht, aber manche Programme lehnen eine bekannte Nummer ab.", "Hat ein Rechnungsportal die Datei abgewiesen, bevor der Kunde sie bekam, frag dort nach, ob eine Korrektur oder einfach eine neue Datei erwartet wird.", ownSoftware.de, keepBoth.de],
    },
    sources: [regulation, correcting, letter2026],
    toConfirm: "Type 384 as a full replacement with a note. The ministry has not settled the type yet (letter of 2026, no. 20-21), and the federal portal describes 384 as a credit.",
  },
  cancel: {
    title: { en: "Cancel it and write a new invoice", de: "Stornieren und neu ausstellen" },
    why: { en: "You take back the whole invoice and issue a new one. Many accounting programs work this way, and it is easy to follow in the books.", de: "Du nimmst die ganze Rechnung zurück und stellst eine neue aus. Viele Buchhaltungsprogramme machen es so, und es ist in den Büchern gut nachvollziehbar." },
    steps: {
      en: ["Create the cancellation in your accounting software. It names the original and takes back all amounts.", "Write a new invoice with a new number.", "Send both together, and keep all three files."],
      de: ["Erstelle die Stornorechnung in deinem Buchhaltungsprogramm. Sie nennt das Original und nimmt alle Beträge zurück.", "Schreib eine neue Rechnung mit neuer Nummer.", "Schick beide zusammen, und bewahre alle drei Dateien auf."],
    },
    sources: [correcting, letter2026],
    toConfirm: "Type code and signs of the cancellation, and that the input VAT deduction then goes back to the first invoice.",
  },
  "no-correction": {
    title: { en: "You usually do not need to correct the invoice", de: "Du musst die Rechnung meist nicht berichtigen" },
    why: { en: "The invoice was right when you wrote it. Only the price changed later, and VAT law does not ask for a correction then.", de: "Die Rechnung war richtig, als du sie geschrieben hast. Nur der Preis ist später gesunken, und dann verlangt das Umsatzsteuerrecht keine Berichtigung." },
    steps: {
      en: ["Confirm the reduction to the customer in writing and keep that with the invoice.", "Book the lower amount and the lower VAT. The customer also deducts less input VAT.", "If what you delivered changed as well, for example fewer hours, go back and choose “Something in it is wrong or missing”."],
      de: ["Bestätige dem Kunden den Nachlass schriftlich und leg das zur Rechnung.", "Buche den niedrigeren Betrag und die niedrigere Umsatzsteuer. Auch der Kunde zieht dann weniger Vorsteuer ab.", "Hat sich auch die Leistung geändert, zum Beispiel weniger Stunden, geh zurück und wähle „Etwas ist falsch oder fehlt“."],
    },
    sources: [letter2025, correcting],
  },
  adviser: {
    title: { en: "Talk to your tax adviser first", de: "Sprich zuerst mit deiner Steuerberatung" },
    why: { en: "You owe the VAT that is on the invoice, even if it is too high. How you get it back depends on whether the customer has paid.", de: "Du schuldest die ausgewiesene Umsatzsteuer, auch wenn sie zu hoch ist. Wie du sie zurückbekommst, hängt davon ab, ob der Kunde schon bezahlt hat." },
    steps: {
      en: ["Do not send a changed invoice yet.", "Have the invoice, the payment and your VAT return ready.", "Ask whether you have to repay the customer before you can correct the VAT."],
      de: ["Schick noch keine geänderte Rechnung.", "Leg Rechnung, Zahlung und Umsatzsteuer-Voranmeldung bereit.", "Frag, ob du dem Kunden erst etwas zurückzahlen musst, bevor du die Steuer berichtigen kannst."],
    },
    sources: [overcharged],
  },
}
