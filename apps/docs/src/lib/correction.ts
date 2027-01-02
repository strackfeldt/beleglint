// What is usual under German law when an invoice has a mistake: a few questions that lead to a description of a typical case.
//
// General information, like a guide in print, and not advice on one invoice, which only tax advisers and lawyers may give
// (§§ 2, 5 StBerG). So: the same text for everybody who chooses the same case, nothing concluded from the user's file,
// “usually” instead of “you must”, a source for what the law says, and `unsettled` for what the sources leave open.
// Where the case itself matters, the answer is to ask a tax adviser. Only the issuer can correct an invoice (UStAE 14.11 (2)).
import type { Localized } from "./i18n.ts"

export interface Answers {
  /** Who is asking: the issuer or someone who acts for them, or the recipient. */
  readonly role?: "issuer" | "recipient"
  /** Where the invoice is. */
  readonly state?: "not-sent" | "rejected" | "delivered"
  /** What has to change. */
  readonly change?: "data" | "price" | "too-much-vat"
  /** Whether data that the law requires changes. */
  readonly required?: "yes" | "no" | "unsure"
}
export type QuestionId = keyof Answers
export type PathId = "request" | "send" | "resend" | "ask-first" | "correct" | "cancel" | "no-correction" | "adviser"
export type Step = { readonly question: QuestionId } | { readonly path: PathId }

/** The next question, or the case that the answers describe. */
export const nextStep = ({ role, state, change, required }: Answers): Step => {
  if (!role) return { question: "role" }
  if (role === "recipient") return { path: "request" }
  if (!state) return { question: "state" }
  if (state === "not-sent") return { path: "send" }
  if (!change) return { question: "change" }
  if (change === "price") return { path: "no-correction" }
  if (change === "too-much-vat") return { path: "adviser" }
  if (!required) return { question: "required" }
  // Not sure: also the correction. Its text says which invoices it is for.
  if (required !== "no") return { path: "correct" }
  return { path: state === "rejected" ? "resend" : "ask-first" }
}

/** What someone who knows what they need can choose directly. */
export const directPaths = ["resend", "correct", "cancel", "request"] as const satisfies ReadonlyArray<PathId>

// ---- Texts ----

export interface Question {
  readonly title: Localized
  readonly hint?: Localized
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
    hint: {
      en: "Name or address, tax number or VAT ID, invoice number or date, what was delivered and how much, time of delivery, amounts, VAT.",
      de: "Name oder Anschrift, Steuernummer oder USt-IdNr., Rechnungsnummer oder -datum, was und wie viel geliefert wurde, Zeitpunkt der Lieferung oder Leistung, Beträge, Umsatzsteuer.",
    },
    options: [
      { value: "yes", label: { en: "Yes, required VAT data", de: "Ja, eine Pflichtangabe" } },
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
const overchargedLaw: Source = { name: same("§ 14c UStG"), url: "https://www.gesetze-im-internet.de/ustg_1980/__14c.html" }
const letter2025: Source = { name: { en: "Ministry of Finance, 15 October 2025", de: "BMF-Schreiben vom 15.10.2025" }, url: "https://www.steuerschroeder.de/blog/wp-content/uploads/2025/10/2025-10-15-einfuehrung-obligatorische-e-rechnung.pdf" }
const letter2026: Source = { name: { en: "Ministry of Finance, 15 October 2026", de: "BMF-Schreiben vom 15.10.2026" }, url: "https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2026-10-15-obligatorische-elektronische-rechnung.pdf?__blob=publicationFile&v=2" }

export interface Path {
  readonly title: Localized
  /** When this is the usual way, and why. */
  readonly why: Localized
  /** How it usually goes: a description, not an instruction. */
  readonly steps: Localized<ReadonlyArray<string>>
  readonly sources: ReadonlyArray<Source>
  /** What the sources leave open. The page says so. */
  readonly unsettled?: Localized
}

const ownSoftware = {
  en: "The same change belongs in the invoicing software. Otherwise the books do not match, and the next invoice may have the same mistake.",
  de: "Dieselbe Änderung gehört auch ins Rechnungsprogramm. Sonst passt die Buchhaltung nicht dazu, und die nächste Rechnung hat vielleicht denselben Fehler.",
}
const keepBoth = { en: "Both files are kept, the original unchanged.", de: "Beide Dateien werden aufbewahrt, das Original unverändert." }
const sameNumber = {
  en: "No source says directly that the number may stay the same. We conclude it from the ministry’s letter and from UStAE 14c.1 (4).",
  de: "Dass die Nummer gleich bleiben darf, steht so in keiner Quelle. Wir schließen es aus dem BMF-Schreiben und aus UStAE 14c.1 Abs. 4.",
}

export const paths: Record<PathId, Path> = {
  request: {
    title: { en: "Ask the sender for a correction", de: "Den Absender um eine Korrektur bitten" },
    why: { en: "Usually only the business that issued an invoice can correct it. A file that the recipient changes on their own has no effect for VAT.", de: "In der Regel kann nur wer eine Rechnung ausgestellt hat sie berichtigen. Ändert der Empfänger die Datei eigenmächtig, gilt das für die Umsatzsteuer nicht." },
    steps: {
      en: ["The sender gets the list of mistakes. We prepare the email.", "The invoice and the report of the check are kept."],
      de: ["Der Absender bekommt die Liste der Fehler. Wir bereiten die E-Mail vor.", "Die Rechnung und der Prüfbericht werden aufbewahrt."],
    },
    sources: [correcting, letter2025],
  },
  send: {
    title: { en: "Correct the file, then send it", de: "Datei korrigieren, dann verschicken" },
    why: { en: "As long as nobody has the invoice, there is usually nothing to correct formally.", de: "Solange niemand die Rechnung hat, ist meist keine förmliche Berichtigung nötig." },
    steps: { en: ["The mistakes are corrected and the file is checked again.", ownSoftware.en], de: ["Die Fehler werden behoben, und die Datei wird noch einmal geprüft.", ownSoftware.de] },
    sources: [],
    unsettled: { en: "If the invoice is already booked, it may have to be cancelled in the books first. That depends on the software and on how the books are kept.", de: "Ist die Rechnung schon gebucht, muss sie vielleicht erst in der Buchhaltung storniert werden. Das hängt vom Programm und von der Buchführung ab." },
  },
  resend: {
    title: { en: "Send it again with the same number", de: "Mit derselben Nummer erneut senden" },
    why: { en: "This is for a rejected invoice in which no data that VAT law requires changes. It stays the same invoice, with the same number, date and amounts.", de: "Das passt zu einer abgelehnten Rechnung, bei der sich keine Pflichtangabe zur Umsatzsteuer ändert. Es bleibt dieselbe Rechnung, mit derselben Nummer, demselben Datum und denselben Beträgen." },
    steps: {
      en: ["Only the mistake is corrected, and the file is checked again.", "The customer learns that this file replaces the rejected one, so that nobody books or pays it twice.", ownSoftware.en, keepBoth.en],
      de: ["Nur der Fehler wird behoben, und die Datei wird noch einmal geprüft.", "Der Kunde erfährt, dass diese Datei die abgelehnte ersetzt. So wird nichts doppelt gebucht oder bezahlt.", ownSoftware.de, keepBoth.de],
    },
    sources: [letter2025, overcharged],
    unsettled: sameNumber,
  },
  "ask-first": {
    title: { en: "Ask the customer if they need a new file", de: "Den Kunden fragen, ob er eine neue Datei braucht" },
    why: { en: "If no data that VAT law requires is wrong and the customer has not rejected the invoice, a new file is often not needed. A second one could be booked twice.", de: "Ist keine Pflichtangabe zur Umsatzsteuer falsch und hat der Kunde die Rechnung nicht abgelehnt, ist eine neue Datei oft nicht nötig. Eine zweite könnte doppelt gebucht werden." },
    steps: {
      en: ["The customer learns what is wrong, for example that the bank details have changed.", "If they want a new file, it has the same number, date and amounts and says that it replaces the first one.", ownSoftware.en],
      de: ["Der Kunde erfährt, was nicht stimmt, zum Beispiel, dass die Bankverbindung neu ist.", "Möchte er eine neue Datei, hat sie dieselbe Nummer, dasselbe Datum und dieselben Beträge. Dazu kommt der Hinweis, dass sie die erste ersetzt.", ownSoftware.de],
    },
    sources: [letter2025],
    unsettled: sameNumber,
  },
  correct: {
    title: { en: "Corrected invoice", de: "Rechnungskorrektur" },
    why: { en: "This is for an invoice that the customer already has and in which data that VAT law requires is wrong or missing. The correction must clearly say which invoice it belongs to.", de: "Das passt zu einer Rechnung, die schon beim Kunden ist und in der eine Pflichtangabe zur Umsatzsteuer falsch ist oder fehlt. Die Korrektur muss klar sagen, zu welcher Rechnung sie gehört." },
    steps: {
      en: ["The corrected invoice has type 384 and names the number and date of the original.", "A note says that it replaces the original. Some recipients otherwise read type 384 as a credit.", "It often has a number of its own. The law does not require that, but some software rejects a number it already knows.", ownSoftware.en, keepBoth.en],
      de: ["Die korrigierte Rechnung hat den Typ 384 und nennt Nummer und Datum des Originals.", "Eine Bemerkung sagt, dass sie das Original ersetzt. Manche Empfänger verstehen Typ 384 sonst als Gutschrift.", "Oft hat sie eine eigene Nummer. Vorgeschrieben ist das nicht, aber manche Programme lehnen eine bekannte Nummer ab.", ownSoftware.de, keepBoth.de],
    },
    sources: [regulation, correcting, letter2026],
    unsettled: {
      en: "The ministry has not settled yet which type a correction has. And if an invoice portal refused the file before the customer got it, some expect a correction and others simply a new file. The portal or the customer can tell.",
      de: "Das Ministerium hat noch nicht festgelegt, welchen Typ eine Korrektur hat. Und hat ein Rechnungsportal die Datei abgewiesen, bevor der Kunde sie bekam, erwarten manche eine Korrektur und andere einfach eine neue Datei. Das wissen das Portal oder der Kunde.",
    },
  },
  cancel: {
    title: { en: "Cancellation and new invoice", de: "Storno und neue Rechnung" },
    why: { en: "The whole invoice is taken back and a new one issued. Many accounting programs work this way, and it is easy to follow in the books.", de: "Die ganze Rechnung wird zurückgenommen und eine neue ausgestellt. Viele Buchhaltungsprogramme machen es so, und es ist in den Büchern gut nachvollziehbar." },
    steps: {
      en: ["The accounting software creates the cancellation. It names the original and takes back all amounts.", "The new invoice has a new number.", "The customer gets both together, and all three files are kept."],
      de: ["Das Buchhaltungsprogramm erstellt die Stornorechnung. Sie nennt das Original und nimmt alle Beträge zurück.", "Die neue Rechnung hat eine neue Nummer.", "Der Kunde bekommt beide zusammen, und alle drei Dateien werden aufbewahrt."],
    },
    sources: [correcting, letter2026],
    unsettled: { en: "Programs differ in the type and the signs they use for a cancellation.", de: "Welchen Typ und welche Vorzeichen ein Storno hat, ist je nach Programm verschieden." },
  },
  "no-correction": {
    title: { en: "Usually no correction", de: "Meist keine Berichtigung" },
    why: { en: "If the invoice was right when it was written and only the price dropped later, VAT law usually does not ask for a correction.", de: "War die Rechnung beim Ausstellen richtig und ist nur der Preis später gesunken, verlangt das Umsatzsteuerrecht meist keine Berichtigung." },
    steps: {
      en: ["The customer gets the reduction in writing, and a copy is kept with the invoice.", "Both sides book the lower amount and the lower VAT. The customer also deducts less input VAT.", "It is different if what was delivered changed as well, for example fewer hours. That is the case “Something in it is wrong or missing”."],
      de: ["Der Kunde bekommt den Nachlass schriftlich, und eine Kopie kommt zur Rechnung.", "Beide buchen den niedrigeren Betrag und die niedrigere Umsatzsteuer. Auch der Kunde zieht dann weniger Vorsteuer ab.", "Anders ist es, wenn sich auch die Leistung geändert hat, zum Beispiel weniger Stunden. Das ist der Fall „Etwas ist falsch oder fehlt“."],
    },
    sources: [letter2025, correcting],
  },
  adviser: {
    title: { en: "A case for a tax adviser", de: "Ein Fall für die Steuerberatung" },
    why: { en: "Whoever shows too much VAT on an invoice to another business owes it all the same. With private customers this can be different. How to get it back depends on the case, for example on whether the customer has paid.", de: "Wer in einer Rechnung an ein anderes Unternehmen zu viel Umsatzsteuer ausweist, schuldet sie trotzdem. Bei Privatkunden kann das anders sein. Wie man sie zurückbekommt, hängt vom Einzelfall ab, zum Beispiel davon, ob der Kunde schon bezahlt hat." },
    steps: {
      en: ["A tax adviser needs the invoice, the payment and the VAT return.", "An important question is whether the customer has to be repaid before the VAT can be corrected."],
      de: ["Die Steuerberatung braucht die Rechnung, den Zahlungsbeleg und die Umsatzsteuer-Voranmeldung.", "Eine wichtige Frage ist, ob der Kunde erst Geld zurückbekommen muss, bevor die Steuer berichtigt werden kann."],
    },
    sources: [overchargedLaw, overcharged],
  },
}
