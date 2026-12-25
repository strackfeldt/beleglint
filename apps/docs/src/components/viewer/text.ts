import type { Locale, Localized } from "@/lib/i18n"
import type { ReadError } from "./read-file"

const en = {
  drop: "Drop an invoice here",
  formats: "XRechnung, ZUGFeRD or Factur-X, as XML or PDF",
  dropNow: "Drop the invoice to read it",
  open: "Open an invoice",
  another: "Open another",
  sample: "Show a sample",
  print: "Print or save as PDF",
  reading: "Reading…",
  failed: "The invoice cannot be shown",
  checking: "Checking against the official rules…",
  notChecked: "Could not be checked",
  noRuleSet: "There are no official rules for this kind of invoice here.",
  details: "What is wrong",
  report: "Report",
  errors: (error: ReadError): string => {
    if (error.kind === "size") return "The file is larger than 50 MB."
    if (error.kind === "unreadable") return "The browser could not read the file. It may have been moved or deleted. Choose it again."
    if (error.kind === "stalled") return "The file did not load in time. If it is on a network or cloud drive, check the connection and open it again."
    if (error.kind === "start") return "The part of this page that reads invoices could not be loaded. Check your connection and open the file again."
    if (error.kind === "timeout") return "Reading took too long and was stopped. The file is probably damaged."
    if (error.kind === "input") return `The file is neither an XML invoice nor a PDF with one inside. An ordinary PDF or a scan has no invoice data to show. Technical message: ${error.message}`
    return `The file could not be read. ${error.message}`
  },
  sampleFailed: "The sample could not be loaded. Check your connection and try again.",

  original: (name: string, embedded: string | undefined) =>
    `This is a view of the invoice data in ${embedded === undefined ? `“${name}”` : `“${embedded}”, which is inside “${name}”`}. The XML is the original: keep the file you received.`,
  missing: "missing",
  unclear: "missing or unclear",
  more: (n: number) => `Show all ${n} entries`,

  creditNote: "Credit note",
  invoice: "Invoice",
  code: (code: string) => `code ${code}`,
  from: "From",
  to: "To",

  issued: "Issued",
  delivered: "Delivered",
  period: "Period",
  range: (start: string | undefined, end: string | undefined) => (start && end ? `${start} to ${end}` : start ? `from ${start}` : `until ${end}`),
  yourReference: "Buyer reference",
  order: "Order",
  salesOrder: "Seller’s order number",
  contract: "Contract",
  project: "Project",
  tender: "Tender or lot",
  despatch: "Despatch advice",
  receiving: "Receiving advice",
  object: "Invoiced object",
  booking: "Accounting reference",
  taxPoint: "VAT due on",
  taxPointEvent: { issue: "with the issue of the invoice", delivery: "on delivery", payment: "on payment" } as Readonly<Record<string, string>>,
  preceding: "Refers to invoice",
  dated: (date: string) => `of ${date}`,
  scheme: (scheme: string) => `scheme ${scheme}`,

  due: "Amount due",
  dueBy: (date: string) => `by ${date}`,
  noDueDate: "No due date stated",
  inFavour: "In the buyer’s favour: the seller owes this amount.",
  nothingDue: "Nothing is left to pay.",
  otherPayee: "Pay to someone other than the seller",
  otherPayeeHint: (seller: string) => `The invoice comes from ${seller}, but names this payee. If you did not expect that, ask the seller before you pay.`,
  payee: "Payee",
  collected: "Collected by direct debit",
  method: { transfer: "Bank transfer", card: "Payment card", "sepa-direct-debit": "Direct debit", other: "Payment" } as Readonly<Record<string, string>>,
  codes: {
    "1": "Not defined", "4": "Direct debit (ACH)", "10": "Cash", "20": "Cheque", "31": "Bank transfer (debit)", "49": "Direct debit", "54": "Credit card", "55": "Debit card", "57": "Standing agreement", "58": "SEPA bank transfer", "59": "SEPA direct debit", "68": "Online payment service", "97": "Clearing between partners", ZZZ: "As agreed",
  } as Readonly<Record<string, string>>,
  noPayment: "The invoice does not say how to pay.",
  payBy: "Payment",
  iban: "IBAN",
  account: "Account",
  accountName: "Account holder",
  bic: "BIC",
  furtherAccount: "Another account",
  paymentReference: "Payment reference",
  card: "Card",
  cardEnds: (digits: string) => `ending in ${digits}`,
  cardholder: "Cardholder",
  mandate: "Mandate",
  creditorId: "Creditor identifier",
  creditorOwner: { seller: "of the seller", payee: "of the payee" } as Readonly<Record<string, string>>,
  debtorIban: "Buyer’s account",
  terms: "Terms",
  paymentUnclear: "Some payment details are unclear. Compare them with the end of the invoice before you pay.",

  position: "No.",
  item: "Item",
  quantity: "Quantity",
  price: "Unit price",
  vat: "VAT",
  net: "Net",
  noLines: "The invoice has no lines.",
  per: (quantity: string) => `per\u00a0${quantity}`,
  grossPrice: "Price before discount",
  priceDiscount: "Discount on the price",
  sellerItem: "Seller’s item number",
  buyerItem: "Buyer’s item number",
  standardItem: "Standard item number",
  classification: "Classification",
  version: (version: string) => `version ${version}`,
  origin: "Country of origin",
  orderLine: "Order line",
  note: "Note",
  allowance: "Allowance",
  charge: "Charge",
  percentOf: (percent: string, base: string) => `${percent}% of ${base}`,

  sum: "Sum of the lines",
  allowances: "Sum of allowances",
  charges: "Sum of charges",
  netTotal: "Total without VAT",
  vatTotal: "VAT",
  gross: "Total with VAT",
  prepaid: "Already paid",
  prepaidOnly: "of this, paid in advance",
  rounding: "Rounding",
  vatIn: (currency: string) => `VAT in ${currency}`,
  currency: "Currency",
  breakdown: "VAT by rate",
  exemption: "Why no VAT",
  rate: "Rate",
  taxable: "Taxable amount",
  tax: "VAT",
  categories: { S: "", Z: "Zero rated", E: "Exempt from VAT", AE: "Reverse charge: the buyer owes the VAT", K: "Intra-community supply", G: "Export outside the EU", O: "Not subject to VAT", L: "IGIC (Canary Islands)", M: "IPSI (Ceuta and Melilla)", B: "Split payment (Italy)" } as Readonly<Record<string, string>>,
  shortCategories: { Z: "0%", E: "exempt", AE: "reverse charge", K: "intra-EU", G: "export", O: "none" } as Readonly<Record<string, string>>,
  category: (code: string) => `Category ${code}`,

  notes: "Notes",
  subjects: { AAI: "General", AAK: "Price conditions", AAJ: "Additional terms", ABL: "Legal", ABN: "Accounting", ACB: "Additional", ADU: "Note", CUS: "Customs", PMD: "Payment details", PMT: "Payment", REG: "Regulatory", SUR: "From the seller", TXD: "Tax" } as Readonly<Record<string, string>>,

  parties: "Seller, buyer and others",
  seller: "Seller",
  buyer: "Buyer",
  taxRepresentative: "Tax representative",
  delivery: "Delivered to",
  tradingName: "Trading as",
  vatId: "VAT ID",
  taxNumber: "Tax number",
  registration: "Registration",
  electronicAddress: "Electronic address",
  contact: "Contact",
  phone: "Phone",
  email: "E-mail",
  identifier: "Identifier",
  legal: "Legal information",
  location: "Location",

  attachments: "Attachments",
  save: "Save",
  saveNamed: (name: string) => `Save ${name}`,
  savedAs: (name: string) => `is saved as “${name}”`,
  attachmentHint: "Attachments come from the sender and are not checked. Open them only if you expect them.",
  otherFiles: "More files in the PDF",
  otherFilesHint: "This page cannot open them. Use a PDF reader.",

  rest: "Also in the file",
  restHint: "These details have no place in the invoice above, or are not clear enough to be shown there. They can still matter.",
  reasons: { repeated: "stated more than once", "unsupported-value": "not in the expected form", conflict: "contradicts another detail" } as Readonly<Record<string, string>>,

  specification: "Follows",
  process: "Process",
  syntax: "Format",
  syntaxes: { "ubl-invoice": "UBL invoice", "ubl-creditnote": "UBL credit note", cii: "UN/CEFACT CII" } as Readonly<Record<string, string>>,
}
export type ViewerText = typeof en

export const text: Localized<ViewerText> = {
  en,
  de: {
    drop: "Rechnung hierher ziehen",
    formats: "XRechnung, ZUGFeRD oder Factur-X, als XML oder PDF",
    dropNow: "Loslassen, um die Rechnung zu lesen",
    open: "Rechnung öffnen",
    another: "Andere öffnen",
    sample: "Beispiel ansehen",
    print: "Drucken oder als PDF sichern",
    reading: "Wird gelesen …",
    failed: "Die Rechnung kann nicht angezeigt werden",
    checking: "Wird mit den offiziellen Regeln geprüft …",
    notChecked: "Konnte nicht geprüft werden",
    noRuleSet: "Für diese Art von Rechnung gibt es hier keine offiziellen Regeln.",
    details: "Was falsch ist",
    report: "Prüfbericht",
    errors: (error) => {
      if (error.kind === "size") return "Die Datei ist größer als 50 MB."
      if (error.kind === "unreadable") return "Der Browser konnte die Datei nicht lesen. Vielleicht wurde sie verschoben oder gelöscht. Wähl sie noch einmal aus."
      if (error.kind === "stalled") return "Die Datei wurde nicht rechtzeitig geladen. Wenn sie auf einem Netz- oder Cloud-Laufwerk liegt, prüf die Verbindung und öffne sie noch einmal."
      if (error.kind === "start") return "Der Teil dieser Seite, der Rechnungen liest, konnte nicht geladen werden. Prüf deine Verbindung und öffne die Datei noch einmal."
      if (error.kind === "timeout") return "Das Lesen hat zu lange gedauert und wurde beendet. Wahrscheinlich ist die Datei beschädigt."
      if (error.kind === "input") return `Die Datei ist weder eine XML-Rechnung noch ein PDF, in dem eine steckt. Ein gewöhnliches PDF oder ein Scan enthält keine Rechnungsdaten. Technische Meldung: ${error.message}`
      return `Die Datei konnte nicht gelesen werden. ${error.message}`
    },
    sampleFailed: "Das Beispiel konnte nicht geladen werden. Prüf deine Verbindung und versuch es noch einmal.",

    original: (name, embedded) => `Das ist eine Ansicht der Rechnungsdaten aus ${embedded === undefined ? `„${name}“` : `„${embedded}“ im PDF „${name}“`}. Das Original ist das XML: Bewahre die Datei auf, die du bekommen hast.`,
    missing: "fehlt",
    unclear: "fehlt oder ist unklar",
    more: (n) => `Alle ${n} Angaben zeigen`,

    creditNote: "Gutschrift",
    invoice: "Rechnung",
    code: (code) => `Code ${code}`,
    from: "Von",
    to: "An",

    issued: "Ausgestellt",
    delivered: "Geliefert",
    period: "Zeitraum",
    range: (start, end) => (start && end ? `${start} bis ${end}` : start ? `ab ${start}` : `bis ${end}`),
    yourReference: "Käuferreferenz",
    order: "Bestellung",
    salesOrder: "Auftragsnummer des Verkäufers",
    contract: "Vertrag",
    project: "Projekt",
    tender: "Vergabe oder Los",
    despatch: "Lieferavis",
    receiving: "Wareneingang",
    object: "Abgerechnetes Objekt",
    booking: "Buchungsreferenz",
    taxPoint: "Umsatzsteuer fällig",
    taxPointEvent: { issue: "mit Ausstellung der Rechnung", delivery: "mit der Lieferung", payment: "mit der Zahlung" },
    preceding: "Bezieht sich auf Rechnung",
    dated: (date) => `vom ${date}`,
    scheme: (scheme) => `Schema ${scheme}`,

    due: "Fälliger Betrag",
    dueBy: (date) => `bis ${date}`,
    noDueDate: "Kein Fälligkeitsdatum angegeben",
    inFavour: "Zugunsten des Käufers: Diesen Betrag schuldet der Verkäufer.",
    nothingDue: "Es ist nichts mehr zu zahlen.",
    otherPayee: "Zahlung an jemand anderen als den Verkäufer",
    otherPayeeHint: (seller) => `Die Rechnung kommt von ${seller}, nennt aber diesen Zahlungsempfänger. Wenn du das nicht erwartet hast, frag vor dem Zahlen beim Verkäufer nach.`,
    payee: "Empfänger",
    collected: "Wird per Lastschrift eingezogen",
    method: { transfer: "Überweisung", card: "Kartenzahlung", "sepa-direct-debit": "Lastschrift", other: "Zahlung" },
    codes: {
      "1": "Nicht festgelegt", "4": "Lastschrift (ACH)", "10": "Bar", "20": "Scheck", "31": "Überweisung (Belastung)", "49": "Lastschrift", "54": "Kreditkarte", "55": "Debitkarte", "57": "Dauerauftrag", "58": "SEPA-Überweisung", "59": "SEPA-Lastschrift", "68": "Online-Bezahldienst", "97": "Verrechnung zwischen Partnern", ZZZ: "Nach Vereinbarung",
    },
    noPayment: "Die Rechnung nennt keinen Zahlungsweg.",
    payBy: "Zahlung",
    iban: "IBAN",
    account: "Konto",
    accountName: "Kontoinhaber",
    bic: "BIC",
    furtherAccount: "Weiteres Konto",
    paymentReference: "Verwendungszweck",
    card: "Karte",
    cardEnds: (digits) => `endet auf ${digits}`,
    cardholder: "Karteninhaber",
    mandate: "Mandat",
    creditorId: "Gläubiger-ID",
    creditorOwner: { seller: "des Verkäufers", payee: "des Zahlungsempfängers" },
    debtorIban: "Konto des Käufers",
    terms: "Bedingungen",
    paymentUnclear: "Einige Zahlungsdaten sind unklar. Vergleiche sie vor dem Zahlen mit den Angaben am Ende der Rechnung.",

    position: "Pos.",
    item: "Artikel",
    quantity: "Menge",
    price: "Einzelpreis",
    vat: "USt.",
    net: "Netto",
    noLines: "Die Rechnung hat keine Positionen.",
    per: (quantity) => `je\u00a0${quantity}`,
    grossPrice: "Preis vor Rabatt",
    priceDiscount: "Rabatt auf den Preis",
    sellerItem: "Artikelnummer des Verkäufers",
    buyerItem: "Artikelnummer des Käufers",
    standardItem: "Standard-Artikelnummer",
    classification: "Klassifizierung",
    version: (version) => `Version ${version}`,
    origin: "Ursprungsland",
    orderLine: "Bestellposition",
    note: "Hinweis",
    allowance: "Nachlass",
    charge: "Zuschlag",
    percentOf: (percent, base) => `${percent}\u00a0% von ${base}`,

    sum: "Summe der Positionen",
    allowances: "Summe der Nachlässe",
    charges: "Summe der Zuschläge",
    netTotal: "Gesamt ohne Umsatzsteuer",
    vatTotal: "Umsatzsteuer",
    gross: "Gesamt mit Umsatzsteuer",
    prepaid: "Bereits gezahlt",
    prepaidOnly: "davon im Voraus gezahlt",
    rounding: "Rundung",
    vatIn: (currency) => `Umsatzsteuer in ${currency}`,
    currency: "Währung",
    breakdown: "Umsatzsteuer nach Sätzen",
    exemption: "Grund der Steuerbefreiung",
    rate: "Satz",
    taxable: "Nettobetrag",
    tax: "Umsatzsteuer",
    categories: { S: "", Z: "Nullsatz", E: "Von der Umsatzsteuer befreit", AE: "Reverse Charge: Der Käufer schuldet die Umsatzsteuer", K: "Innergemeinschaftliche Lieferung", G: "Ausfuhr in ein Land außerhalb der EU", O: "Nicht umsatzsteuerbar", L: "IGIC (Kanarische Inseln)", M: "IPSI (Ceuta und Melilla)", B: "Split Payment (Italien)" },
    shortCategories: { Z: "0 %", E: "befreit", AE: "Reverse Charge", K: "innergem.", G: "Ausfuhr", O: "keine" },
    category: (code) => `Kategorie ${code}`,

    notes: "Hinweise",
    subjects: { AAI: "Allgemein", AAK: "Preiskonditionen", AAJ: "Weitere Konditionen", ABL: "Rechtliches", ABN: "Buchhaltung", ACB: "Zusätzlich", ADU: "Hinweis", CUS: "Zoll", PMD: "Zahlungsdetails", PMT: "Zahlung", REG: "Regulatorisch", SUR: "Vom Verkäufer", TXD: "Steuer" },

    parties: "Verkäufer, Käufer und weitere",
    seller: "Verkäufer",
    buyer: "Käufer",
    taxRepresentative: "Steuervertreter",
    delivery: "Geliefert an",
    tradingName: "Handelsname",
    vatId: "USt-IdNr.",
    taxNumber: "Steuernummer",
    registration: "Registernummer",
    electronicAddress: "Elektronische Adresse",
    contact: "Kontakt",
    phone: "Telefon",
    email: "E-Mail",
    identifier: "Kennung",
    legal: "Rechtliche Angaben",
    location: "Ort",

    attachments: "Anhänge",
    save: "Sichern",
    saveNamed: (name) => `${name} sichern`,
    savedAs: (name) => `wird als „${name}“ gesichert`,
    attachmentHint: "Die Anhänge kommen vom Absender und sind nicht geprüft. Öffne sie nur, wenn du sie erwartest.",
    otherFiles: "Weitere Dateien im PDF",
    otherFilesHint: "Diese Seite kann sie nicht öffnen. Nimm dafür ein PDF-Programm.",

    rest: "Außerdem in der Datei",
    restHint: "Diese Angaben haben oben keinen Platz oder sind nicht klar genug, um dort zu stehen. Sie können trotzdem wichtig sein.",
    reasons: { repeated: "mehrfach angegeben", "unsupported-value": "nicht in der erwarteten Form", conflict: "widerspricht einer anderen Angabe" },

    specification: "Folgt",
    process: "Prozess",
    syntax: "Format",
    syntaxes: { "ubl-invoice": "UBL-Rechnung", "ubl-creditnote": "UBL-Gutschrift", cii: "UN/CEFACT CII" },
  },
}

// ---------------------------------------------------------------------------------------------
// Kinds of documents (UNTDID 1001)

/** As createInvoice sorts them; scripts/check-viewer.ts compares the two. */
export const CREDIT_NOTE_CODES = ["81", "83", "261", "262", "296", "308", "381", "396", "420", "458", "502", "503", "532"]

const KINDS: Localized<Readonly<Record<string, string>>> = {
  en: { "380": "Invoice", "381": "Credit note", "384": "Corrected invoice", "386": "Prepayment invoice", "389": "Self-billed invoice", "261": "Self-billed credit note", "326": "Partial invoice", "875": "Partial construction invoice", "876": "Partial final construction invoice", "877": "Final construction invoice" },
  de: { "380": "Rechnung", "381": "Gutschrift", "384": "Korrigierte Rechnung", "386": "Vorauszahlungsrechnung", "389": "Selbst ausgestellte Rechnung", "261": "Selbst ausgestellte Gutschrift", "326": "Teilrechnung", "875": "Teilrechnung für Bauleistungen", "876": "Teilschlussrechnung für Bauleistungen", "877": "Schlussrechnung für Bauleistungen" },
}
export const isCreditNote = (typeCode: string | undefined, syntax: string) => syntax === "ubl-creditnote" || (typeCode !== undefined && CREDIT_NOTE_CODES.includes(typeCode))

/** What the document calls itself. Rare kinds keep their code, so that nobody takes them for an ordinary invoice. */
export const kindOf = (typeCode: string | undefined, syntax: string, locale: Locale) => {
  const known = typeCode !== undefined && Object.hasOwn(KINDS[locale], typeCode) ? KINDS[locale][typeCode] : undefined
  if (known) return known
  const t = text[locale]
  return `${isCreditNote(typeCode, syntax) ? t.creditNote : t.invoice}${typeCode === undefined ? "" : ` (${t.code(typeCode)})`}`
}

// ---------------------------------------------------------------------------------------------
// Units (UN/ECE Recommendations 20 and 21)

const UNITS: Localized<Readonly<Record<string, readonly [one: string, many: string] | string>>> = {
  en: {
    C62: ["unit", "units"], H87: ["piece", "pieces"], XPP: ["piece", "pieces"], EA: ["piece", "pieces"], NAR: ["article", "articles"], PR: ["pair", "pairs"], SET: ["set", "sets"], LS: ["lump sum", "lump sums"], HUR: ["hour", "hours"], MIN: ["minute", "minutes"], DAY: ["day", "days"], WEE: ["week", "weeks"], MON: ["month", "months"], QAN: ["quarter", "quarters"], ANN: ["year", "years"], P1: "%",
    KGM: "kg", GRM: "g", TNE: "t", MTR: "m", CMT: "cm", MMT: "mm", KMT: "km", MTK: "m²", MTQ: "m³", LTR: "l", MLT: "ml", KWH: "kWh", MWH: "MWh", KWT: "kW", XPK: ["package", "packages"], XBX: ["box", "boxes"], XCT: ["carton", "cartons"], XPX: ["pallet", "pallets"], E48: ["service unit", "service units"],
  },
  de: {
    C62: "Stück", H87: "Stück", XPP: "Stück", EA: "Stück", NAR: "Artikel", PR: ["Paar", "Paar"], SET: ["Satz", "Sätze"], LS: ["Pauschale", "Pauschalen"], HUR: ["Stunde", "Stunden"], MIN: ["Minute", "Minuten"], DAY: ["Tag", "Tage"], WEE: ["Woche", "Wochen"], MON: ["Monat", "Monate"], QAN: ["Quartal", "Quartale"], ANN: ["Jahr", "Jahre"], P1: "%",
    KGM: "kg", GRM: "g", TNE: "t", MTR: "m", CMT: "cm", MMT: "mm", KMT: "km", MTK: "m²", MTQ: "m³", LTR: "l", MLT: "ml", KWH: "kWh", MWH: "MWh", KWT: "kW", XPK: ["Paket", "Pakete"], XBX: ["Kiste", "Kisten"], XCT: ["Karton", "Kartons"], XPX: ["Palette", "Paletten"], E48: ["Leistungseinheit", "Leistungseinheiten"],
  },
}
/** The unit in words, or its code if it is a rare one. */
export const unitOf = (code: string, quantity: string | undefined, locale: Locale) => {
  const unit = Object.hasOwn(UNITS[locale], code) ? UNITS[locale][code]! : code
  return typeof unit === "string" ? unit : unit[/^-?0*1(\.0*)?$/.test(quantity ?? "") ? 0 : 1]
}

// ---------------------------------------------------------------------------------------------
// Names for what has no field

const TERMS: Localized<Readonly<Record<string, string>>> = {
  en: { "BT-6": "Currency of the VAT", "BT-82": "Payment method", "BT-84": "Account number", "BT-85": "Account holder", "BT-86": "BIC", "BT-87": "Card number", "BT-88": "Cardholder", "BT-89": "Direct debit mandate", "BT-90": "Creditor identifier", "BT-91": "Account to be debited", "BT-111": "VAT in the other currency", "BT-147": "Discount on the price", "BT-148": "Price before discount", "BT-151": "VAT category" },
  de: { "BT-6": "Währung der Umsatzsteuer", "BT-82": "Zahlungsweg", "BT-84": "Kontonummer", "BT-85": "Kontoinhaber", "BT-86": "BIC", "BT-87": "Kartennummer", "BT-88": "Karteninhaber", "BT-89": "Lastschriftmandat", "BT-90": "Gläubiger-ID", "BT-91": "Zu belastendes Konto", "BT-111": "Umsatzsteuer in der anderen Währung", "BT-147": "Rabatt auf den Preis", "BT-148": "Preis vor Rabatt", "BT-151": "Umsatzsteuerkategorie" },
}
/** Where to look before paying. */
export const PAYMENT_TERMS = ["BT-84", "BT-85", "BT-86", "BT-87", "BT-88", "BT-89", "BT-90", "BT-91"]

/** German names of elements, without prefix. In English, the name itself is split into words. */
const ELEMENTS: Readonly<Record<string, string>> = {
  AccountingCustomerParty: "Käufer", BuyerTradeParty: "Käufer", AccountingSupplierParty: "Verkäufer", SellerTradeParty: "Verkäufer", PayeeParty: "Zahlungsempfänger", PayeeTradeParty: "Zahlungsempfänger", ShipToTradeParty: "Lieferempfänger", ShipFromTradeParty: "Versender", InvoiceeTradeParty: "Rechnungsempfänger", InvoicerTradeParty: "Rechnungssteller",
  Party: "Partei", PartyTaxScheme: "Steuerangaben", SpecifiedTaxRegistration: "Steuerangaben", TaxScheme: "Steuerart", CompanyID: "Kennung", PartyLegalEntity: "Rechtsform", Contact: "Kontakt", DefinedTradeContact: "Kontakt",
  PaymentMeans: "Zahlungsweg", SpecifiedTradeSettlementPaymentMeans: "Zahlungsweg", PaymentMeansCode: "Code des Zahlungswegs", PayeeFinancialAccount: "Konto", PayeePartyCreditorFinancialAccount: "Konto", CardAccount: "Karte", NetworkID: "Kartennetz", PaymentTerms: "Zahlungsbedingungen", SpecifiedTradePaymentTerms: "Zahlungsbedingungen", PrepaidPayment: "Vorauszahlung", PaidAmount: "Gezahlter Betrag", InstructionID: "Anweisung", PaymentID: "Verwendungszweck",
  InvoiceLine: "Position", CreditNoteLine: "Position", IncludedSupplyChainTradeLineItem: "Position", SubInvoiceLine: "Unterposition", SubCreditNoteLine: "Unterposition", AssociatedDocumentLineDocument: "Positionsangaben", LineID: "Positionsnummer", ParentLineID: "Übergeordnete Position", LineStatusReasonCode: "Art der Position", LineStatusCode: "Status der Position",
  Item: "Artikel", SpecifiedTradeProduct: "Artikel", Price: "Preis", PriceAmount: "Preis", ChargeAmount: "Preis", InvoicedQuantity: "Menge", CreditedQuantity: "Menge", BilledQuantity: "Menge", BasisQuantity: "Menge für den Preis", BaseQuantity: "Menge für den Preis", LineExtensionAmount: "Nettobetrag", LineTotalAmount: "Nettobetrag",
  AllowanceCharge: "Nachlass oder Zuschlag", SpecifiedTradeAllowanceCharge: "Nachlass oder Zuschlag", AppliedTradeAllowanceCharge: "Nachlass auf den Preis", ChargeIndicator: "Ist ein Zuschlag", AllowanceChargeReason: "Grund", AllowanceChargeReasonCode: "Code des Grunds", MultiplierFactorNumeric: "Prozentsatz", CalculationPercent: "Prozentsatz", BasisAmount: "Grundbetrag", BaseAmount: "Grundbetrag", ActualAmount: "Betrag", Amount: "Betrag",
  TaxCategory: "Umsatzsteuer", ClassifiedTaxCategory: "Umsatzsteuer", ApplicableTradeTax: "Umsatzsteuer", CategoryTradeTax: "Umsatzsteuer", TaxTotal: "Umsatzsteuer", TaxSubtotal: "Umsatzsteuer je Satz", TaxAmount: "Steuerbetrag", TaxableAmount: "Nettobetrag", Percent: "Steuersatz", RateApplicablePercent: "Steuersatz", CategoryCode: "Steuerkategorie",
  LegalMonetaryTotal: "Summen", SpecifiedTradeSettlementHeaderMonetarySummation: "Summen", SpecifiedTradeSettlementLineMonetarySummation: "Summen", InvoicePeriod: "Zeitraum", BillingSpecifiedPeriod: "Zeitraum", StartDate: "Beginn", EndDate: "Ende",
  AdditionalReferencedDocument: "Weiteres Dokument", AdditionalDocumentReference: "Weiteres Dokument", InvoiceReferencedDocument: "Frühere Rechnung", BillingReference: "Frühere Rechnung",
  ID: "Kennung", Name: "Name", Description: "Beschreibung", Note: "Hinweis", TypeCode: "Code der Art", IssueDate: "Datum", IssueDateTime: "Datum", DateTimeString: "Datum", Country: "Land", PostalAddress: "Anschrift", PostalTradeAddress: "Anschrift",
}

/** The way to an element in words, from its XPath, without the root element. */
export const pathOf = (location: string, locale: Locale): ReadonlyArray<string> =>
  location
    .replace(/Q\{[^}]*\}/g, "") // a namespace beleglint does not know
    .split("/")
    .slice(2)
    // Elements that only hold everything else say nothing.
    .filter((step) => !/^ram:ApplicableHeaderTrade|^rsm:SupplyChainTradeTransaction/.test(step))
    .map((step) => {
      const [, name = step, position = "1"] = /^@?(?:[^:[]+:)?([^:[]+)(?:\[(\d+)\])?$/.exec(step) ?? []
      const words = locale === "de" && Object.hasOwn(ELEMENTS, name) ? ELEMENTS[name]! : name.replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, "$1$3 $2$4").replace(/ [A-Z](?=[a-z])/g, (c) => (locale === "en" ? c.toLowerCase() : c))
      // Only lines are counted by people; elsewhere a number is only needed from the second one on.
      return position !== "1" || /Line(Item)?$/.test(name) ? `${words} ${position}` : words
    })
export const termOf = (term: string | undefined, locale: Locale) => (term !== undefined && Object.hasOwn(TERMS[locale], term) ? TERMS[locale][term] : undefined)

/** For codes from a file: "constructor" is no entry of a list. */
export const own = (words: Readonly<Record<string, string>>, code: string) => (Object.hasOwn(words, code) ? words[code] : undefined)
