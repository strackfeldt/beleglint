import type { Locale, Localized } from "../../lib/i18n.ts"
import type { FieldId } from "./fields.ts"

interface FieldText {
  readonly name: Localized
  readonly hint?: Localized
  /** What nearly every invoice has here. */
  readonly usual?: string
}
/** `name` also goes into the email to the customer. */
export const fieldText: Readonly<Record<FieldId, FieldText>> = {
  "BT-10": { name: { en: "Buyer reference", de: "Käuferreferenz" }, hint: { en: "For German authorities this is the Leitweg-ID.", de: "Bei Behörden ist das die Leitweg-ID." } },
  "BT-13": { name: { en: "Order number", de: "Bestellnummer" }, hint: { en: "The customer’s number for the order.", de: "Die Nummer, unter der der Kunde bestellt hat." } },
  "BT-12": { name: { en: "Contract number", de: "Vertragsnummer" } },
  "BT-49": { name: { en: "Customer’s electronic address", de: "Elektronische Adresse des Kunden" }, hint: { en: "Where the e-invoice goes, often an email address.", de: "Wohin die E-Rechnung geht, oft eine E-Mail-Adresse." } },
  "BT-34": { name: { en: "Seller’s electronic address", de: "Elektronische Adresse des Verkäufers" }, hint: { en: "Your own, often an email address.", de: "Deine eigene, oft eine E-Mail-Adresse." } },
  "BT-41": { name: { en: "Contact name", de: "Ansprechpartner" }, hint: { en: "In your business, for questions about the invoice.", de: "In deinem Betrieb, für Fragen zur Rechnung." } },
  "BT-42": { name: { en: "Contact phone number", de: "Telefonnummer für Rückfragen" } },
  "BT-43": { name: { en: "Contact email address", de: "E-Mail-Adresse für Rückfragen" } },
  "BT-84": { name: { en: "IBAN", de: "IBAN" }, hint: { en: "The account the customer pays into.", de: "Das Konto, auf das der Kunde überweist." } },
  "BT-23": { name: { en: "Business process", de: "Geschäftsprozess" }, hint: { en: "A technical identifier.", de: "Eine technische Kennung." }, usual: "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0" },
}

/** Kinds of electronic addresses that are common in Germany. */
export const schemes: ReadonlyArray<readonly [code: string, name: Localized]> = [
  ["EM", { en: "Email address", de: "E-Mail-Adresse" }],
  ["0204", { en: "Leitweg-ID", de: "Leitweg-ID" }],
  ["9930", { en: "German VAT ID", de: "Deutsche USt-IdNr." }],
  ["0088", { en: "GLN", de: "GLN" }],
]
export const schemeName = (code: string, locale: Locale) => schemes.find(([c]) => c === code)?.[1][locale] ?? code
