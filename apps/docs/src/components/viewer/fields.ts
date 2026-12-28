// Names for the fields of a ReadResult, to say in words where two invoices differ.
import type { Difference } from "beleglint/read"
import type { Locale, Localized } from "@/lib/i18n"
import { formats } from "./format"
import { own, pathOf, termOf, text } from "./text"

const MORE: Localized<Readonly<Record<string, string>>> = {
  en: {
    address: "Address", line1: "Line 1", line2: "Line 2", line3: "Line 3", postalCode: "Postcode", city: "City", subdivision: "Region", country: "Country",
    name: "Name", value: "Value", scheme: "Scheme", text: "Text", date: "Date", start: "Start", end: "End", code: "Code", method: "Method",
    lines: "Line", attributes: "Property", number: "Number", typeCode: "Kind of invoice", description: "Description", subjectCode: "Subject", creditorIdOwner: "Whose creditor identifier",
    unit: "Unit", priceBaseQuantity: "Quantity for the price", category: "VAT category", exemptionCode: "Code for the exemption", list: "List", listVersion: "Version of the list",
    percent: "Percentage", baseAmount: "Base amount", amount: "Amount", reason: "Reason", reasonCode: "Code for the reason", dueDate: "Due date", days: "Days", until: "Until",
    url: "Web address", filename: "File name", mimeType: "File type", content: "File", id: "Number", vatBreakdown: "VAT by rate", taxCurrency: "VAT in another currency",
  },
  de: {
    address: "Anschrift", line1: "Zeile 1", line2: "Zeile 2", line3: "Zeile 3", postalCode: "Postleitzahl", city: "Ort", subdivision: "Region", country: "Land",
    name: "Name", value: "Wert", scheme: "Schema", text: "Text", date: "Datum", start: "Beginn", end: "Ende", code: "Code", method: "Art",
    lines: "Position", attributes: "Eigenschaft", number: "Nummer", typeCode: "Art der Rechnung", description: "Beschreibung", subjectCode: "Thema", creditorIdOwner: "Inhaber der Gläubiger-ID",
    unit: "Einheit", priceBaseQuantity: "Menge für den Preis", category: "Umsatzsteuerkategorie", exemptionCode: "Code der Steuerbefreiung", list: "Verzeichnis", listVersion: "Version des Verzeichnisses",
    percent: "Prozentsatz", baseAmount: "Grundbetrag", amount: "Betrag", reason: "Grund", reasonCode: "Code des Grunds", dueDate: "Fälligkeitsdatum", days: "Tage", until: "Bis",
    url: "Webadresse", filename: "Dateiname", mimeType: "Dateityp", content: "Datei", id: "Nummer", vatBreakdown: "Umsatzsteuer nach Sätzen", taxCurrency: "Umsatzsteuer in anderer Währung",
  },
}

const labels = (locale: Locale): Readonly<Record<string, string>> => {
  const t = text[locale]
  return {
    ...MORE[locale],
    issueDate: t.issued, delivery: t.delivery, period: t.period, buyerReference: t.yourReference, orderReference: t.order, salesOrderReference: t.salesOrder, contractReference: t.contract,
    projectReference: t.project, tenderReference: t.tender, despatchAdviceReference: t.despatch, receivingAdviceReference: t.receiving, deliveryNoteReference: t.deliveryNote, invoicedObject: t.object, accountingReference: t.booking, paymentDiscounts: t.discount,
    taxPointDate: t.taxPoint, taxPointEvent: t.taxPoint, precedingInvoices: t.preceding, businessProcess: t.process, currency: t.currency, notes: t.note, note: t.note,
    seller: t.seller, buyer: t.buyer, payee: t.payee, taxRepresentative: t.taxRepresentative, tradingName: t.tradingName, vatId: t.vatId, taxNumber: t.taxNumber, registrationId: t.registration,
    electronicAddress: t.electronicAddress, contact: t.contact, phone: t.phone, email: t.email, identifier: t.identifier, identifiers: t.identifier, legalInfo: t.legal, locationId: t.location,
    payment: t.payBy, paymentTerms: t.terms, iban: t.iban, accountId: t.account, accountName: t.accountName, bic: t.bic, furtherAccounts: t.furtherAccount, reference: t.paymentReference,
    cardNumber: t.card, cardholder: t.cardholder, mandateId: t.mandate, creditorId: t.creditorId, debtorIban: t.debtorIban, attachments: t.attachments,
    quantity: t.quantity, unitPrice: t.price, grossPrice: t.grossPrice, priceDiscount: t.priceDiscount, sellerItemId: t.sellerItem, buyerItemId: t.buyerItem, standardItemId: t.standardItem,
    classifications: t.classification, originCountry: t.origin, orderLineId: t.orderLine, lineId: t.lineId, vat: t.vatTotal, rate: t.rate, exemptionReason: t.exemption, net: t.net,
    lineTotal: t.sum, allowances: t.allowances, charges: t.charges, gross: t.gross, prepaid: t.prepaid, prepaidAmount: t.prepaid, rounding: t.rounding, roundingAmount: t.rounding, due: t.due, taxable: t.taxable, tax: t.tax,
    otherFiles: t.otherFiles, syntax: t.syntax,
  }
}

/** The way to a field in words, for example "Line 2, Unit price". */
export const fieldOf = (path: Difference["path"], locale: Locale): string => {
  const t = text[locale]
  const names = labels(locale)
  const steps = ["invoice", "totals", "document"].includes(String(path[0])) ? path.slice(1) : path
  return (
    steps
      .flatMap((step, i) => {
        if (typeof step === "number") return []
        const next = steps[i + 1]
        const isTotal = path[0] === "totals" && step === "net" && i === 0
        const name = isTotal ? t.netTotal : typeof next === "number" && step === "allowances" ? t.allowance : typeof next === "number" && step === "charges" ? t.charge : (own(names, step) ?? step)
        // Only lines are counted by people; elsewhere a number is only needed from the second one on.
        return [typeof next === "number" && (step === "lines" || next > 0) ? `${name} ${next + 1}` : name]
      })
      .join(", ") || t.invoice
  )
}

const isUnmapped = (value: unknown): value is { readonly location: string; readonly value: string; readonly term?: string; readonly attributes?: Readonly<Record<string, string>> } => typeof value === "object" && value !== null && "location" in value && "value" in value

/** Where a difference is, and both values; undefined if a document has none. */
export const describe = ({ path, before, after }: Difference, locale: Locale) => {
  const names = labels(locale)
  const valueOf = (value: unknown): string | undefined => {
    if (value === undefined) return undefined
    if (isUnmapped(value)) {
      // Two amounts may only differ in the currency.
      const attributes = Object.entries(value.attributes ?? {}).map(([name, item]) => `${name} ${item}`)
      return attributes.length ? `${value.value} (${attributes.join(", ")})` : value.value
    }
    if (value instanceof Uint8Array) return formats(locale).bytes(value.length)
    if (Array.isArray(value)) return value.map(valueOf).join("; ")
    if (typeof value === "object" && value !== null) return Object.entries(value).map(([key, item]) => `${own(names, key) ?? key}: ${valueOf(item)}`).join(", ")
    return String(value)
  }
  const content = isUnmapped(before) ? before : isUnmapped(after) ? after : undefined
  return { field: content ? (termOf(content.term, locale) ?? pathOf(content.location, locale).join(", ")) : fieldOf(path, locale), before: valueOf(before), after: valueOf(after) }
}
