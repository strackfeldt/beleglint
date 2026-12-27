import type { Locale, Localized } from "@/lib/i18n"
import type { Direction, Topic } from "./payment"
import type { ReadError } from "./read-file"

/** The parts of a discount for early payment, ready to be shown. With the last day, the number of days is left out. */
interface Discounted {
  readonly percent: string | undefined
  readonly amount: string | undefined
  readonly base: string | undefined
  readonly days: string | undefined
  readonly until: string | undefined
}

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
  checkStalled: "The check took too long and was stopped. Check your connection and open the invoice again.",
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
  contradictory: "unclear",
  more: (n: number) => `Show all ${n} entries`,

  creditNote: "Credit note",
  invoice: "Invoice",
  eitherKind: "Invoice or credit note",
  kind: "Type",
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
  deliveryNote: "Delivery note",
  lineId: "Line",
  documentLine: (id: string) => `, line ${id}`,
  object: "Invoiced object",
  booking: "Accounting reference",
  taxPoint: "VAT due on",
  taxPointEvent: { issue: "with the issue of the invoice", delivery: "on delivery", payment: "on payment" } as Readonly<Record<string, string>>,
  preceding: "Refers to invoice",
  dated: (date: string) => `of ${date}`,
  scheme: (scheme: string) => `scheme ${scheme}`,

  due: "Amount due",
  dueBy: (date: string) => `by ${date}`,
  dueInFile: (date: string) => `Due date in the file: ${date}`,
  noDueDate: "No due date stated",
  dueDate: "Due date",
  /** Who owes whom. A negative amount turns it around, so it is repeated without its sign. */
  owed: {
    buyer: (negative, toPayee) =>
      negative === undefined
        ? toPayee ? "The buyer owes this amount, to be paid to the payee named here." : "The buyer owes the seller this amount."
        : `The amount due is negative: the buyer owes ${toPayee ? `${negative}, to be paid to the payee named here` : `the seller ${negative}`}.`,
    seller: (negative) => (negative === undefined ? "The seller owes the buyer this amount." : `The amount due is negative: the seller owes the buyer ${negative}.`),
  } as Readonly<Record<"buyer" | "seller", (negative: string | undefined, toPayee: boolean) => string>>,
  noClaim: "This type of document does not ask for a payment, or does not clearly say who pays.",
  directionUnknown: "The file does not clearly say whether this is an invoice or a credit note, and so who owes whom.",
  nothingDue: "Nothing is left to pay.",
  otherPayee: "Pay to someone other than the seller",
  payeeNamed: "The payee is not the seller",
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
  discount: "Discount",
  discountConflict: (amount: string) => `The file also states a discount of ${amount}, which does not fit the rest.`,
  discounted: ({ percent, amount, base, days, until }: Discounted) => `${percent ?? amount} off${base ? ` ${base}` : ""}${until ? ` if paid by ${until}` : days ? ` if paid within ${days} ${days === "1" ? "day" : "days"} of the invoice date` : ""}${percent && amount ? ` (${amount})` : ""}`,
  conflict: {
    kind: "The file contradicts itself about whether this is an invoice or a credit note. It is unclear who owes whom.",
    amount: "The file contradicts itself about the amount due.",
    due: "The file contradicts itself about the due date.",
    payee: "The file contradicts itself about who is to be paid.",
    account: "The file contradicts itself about how to pay.",
  } as Readonly<Record<Topic, string>>,
  invalid: {
    kind: "The type of this document is not in the expected form.",
    amount: "The amount due is not in the expected form.",
    due: "The due date in the file is not valid.",
    payee: "The payee is not in the expected form.",
    account: "Some payment details are not in the expected form.",
  } as Readonly<Record<Topic, string>>,
  also: "The file also states:",
  askSeller: "Ask the seller before you pay.",
  compare: "Compare with the end of the invoice",
  moreEntries: (n: number) => `${n} more at the end of the invoice`,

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
  stated: (amount: string) => `(${amount} in the file)`,
  rounding: "Rounding",
  vatIn: (currency: string) => `VAT in ${currency}`,
  currency: "Currency",
  breakdown: "VAT by rate",
  exemption: "Why no VAT",
  rate: "Rate",
  taxable: "Taxable amount",
  tax: "VAT",
  categories: { S: "", Z: "Zero rated", E: "Exempt from VAT", AE: "Reverse charge: the buyer owes the VAT", K: "Intra-community supply", G: "Export outside the EU", O: "Not subject to VAT", L: "IGIC (Canary Islands)", M: "IPSI (Ceuta and Melilla)", B: "Split payment (Italy)" } as Readonly<Record<string, string>>,
  shortCategories: { Z: "0%", E: "exempt", AE: "reverse charge", K: "intra-EU", G: "export", O: "none", B: "split payment" } as Readonly<Record<string, string>>,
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

  convert: {
    names: { ubl: "UBL", cii: "CII", pdf: "ZUGFeRD PDF" },
    pdf: {
      start: "Create a ZUGFeRD PDF",
      working: "Checking the invoice with the official rules, and drawing the PDF…",
      failed: "The PDF was not created",
      crash: "Creating the PDF stopped unexpectedly. The file may be too large for this browser.",
      checked: "Invoice:",
      impossible: "No PDF of an invoice with errors",
      invalidText: "This invoice breaks official rules. A PDF would look fine and not show that, so you cannot save one. Ask the seller for a correct invoice.",
      incompleteText: "This invoice could not be checked completely. A PDF would not show that, so you cannot save one.",
      pages: "The pages are plain and in English. They are drawn from the invoice, so they look different from a PDF of the seller.",
      attachments: "They name the attached files, but do not show them. The files are in the XML inside the PDF.",
      refused: {
        characters: (list: ReadonlyArray<string>) => `The invoice has characters that the font of the PDF does not have${list.length ? `: ${list.join(" ")}` : ""}.`,
        size: "The invoice is too large for a PDF: it would have more than 10,000 pages, one of its texts is too long, or an amount has too many digits for one line.",
        zugferd20: "The invoice follows ZUGFeRD 2.0 from 2019. PDFs can only be created for the current version. Ask the seller for an invoice in the current version.",
        profile: "The invoice follows a standard that is not a ZUGFeRD profile, so it cannot be in a ZUGFeRD PDF.",
      },
    },
    start: (format: string) => `Convert to ${format}`,
    working: "Converting, and checking the result with the official rules…",
    cancel: "Cancel",
    close: "Close",
    again: "Try again",
    failed: "The invoice was not converted",
    failures: {
      start: "A part of this page could not be loaded. Check your connection and try again.",
      timeout: "This took too long and was stopped.",
      crash: "The conversion stopped unexpectedly. The file may be too large for this browser.",
    },
    same: "Nothing is lost",
    sameText: (format: string) => `The ${format} file says the same as the original and follows the official rules.`,
    differs: (n: number) => (n === 1 ? "One detail will be different" : `${n} details will be different`),
    differsText: "The new file follows the official rules, but it does not say the same as the original:",
    invalid: (format: string) => `The ${format} file would not be valid`,
    invalidText: "It breaks official rules, so you cannot save it.",
    incompleteText: "It could not be checked completely, so you cannot save it.",
    impossible: (format: string) => `The invoice cannot be written as ${format}`,
    impossibleText: "Some details are missing or not allowed:",
    alsoLost: "These details would also have no place in it:",
    specification: "The new file follows",
    instead: "The original follows",
    detail: "Detail",
    before: "Original",
    after: "New file",
    nothing: "not stated",
    showAll: (n: number) => `Show all ${n} differences`,
    remarks: (counts: string) => `Remarks on the new file: ${counts}`,
    save: (format: string) => `Save as ${format}`,
    saveDifferent: "Save with these differences",
    checked: (format: string) => `${format} file:`,
    keep: (format: string) => `The file you received remains the original. Keep it: the ${format} file is only a copy.`,
    contradictory: "The original is not clear about the payment",
    contradictoryText: "The new file cannot say that. It would look clear, although it is not. Ask the seller for a correct invoice instead.",
    changes: "The new file says something else about the payment",
    changesText: "Whoever pays by the new file may pay wrongly. Pay by the original.",
    changed: {
      kind: "An invoice would become a credit note, or a credit note an invoice. That reverses who owes whom.",
      amount: "The amount due would be different.",
      due: "The due date would be different or missing.",
      payee: "The payee would be different or missing. Without one, the seller is to be paid.",
      account: "The way to pay or the account would be different or missing.",
    } as Readonly<Record<Topic, string>>,
    accept: "I know this and want to save the copy anyway",
  },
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
    checkStalled: "Die Prüfung hat zu lange gedauert und wurde beendet. Prüf deine Verbindung und öffne die Rechnung noch einmal.",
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
    contradictory: "unklar",
    more: (n) => `Alle ${n} Angaben zeigen`,

    creditNote: "Gutschrift",
    invoice: "Rechnung",
    eitherKind: "Rechnung oder Gutschrift",
    kind: "Art",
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
    deliveryNote: "Lieferschein",
    lineId: "Position",
    documentLine: (id) => `, Position ${id}`,
    object: "Abgerechnetes Objekt",
    booking: "Buchungsreferenz",
    taxPoint: "Umsatzsteuer fällig",
    taxPointEvent: { issue: "mit Ausstellung der Rechnung", delivery: "mit der Lieferung", payment: "mit der Zahlung" },
    preceding: "Bezieht sich auf Rechnung",
    dated: (date) => `vom ${date}`,
    scheme: (scheme) => `Schema ${scheme}`,

    due: "Fälliger Betrag",
    dueBy: (date) => `bis ${date}`,
    dueInFile: (date) => `Fälligkeitsdatum in der Datei: ${date}`,
    noDueDate: "Kein Fälligkeitsdatum angegeben",
    dueDate: "Fällig am",
    owed: {
      buyer: (negative, toPayee) =>
        negative === undefined
          ? toPayee ? "Der Käufer schuldet diesen Betrag, zu zahlen an den hier genannten Zahlungsempfänger." : "Diesen Betrag schuldet der Käufer dem Verkäufer."
          : `Der offene Betrag ist negativ: Der Käufer schuldet ${toPayee ? `${negative}, zu zahlen an den hier genannten Zahlungsempfänger` : `dem Verkäufer ${negative}`}.`,
      seller: (negative) => (negative === undefined ? "Diesen Betrag schuldet der Verkäufer dem Käufer." : `Der offene Betrag ist negativ: Der Verkäufer schuldet dem Käufer ${negative}.`),
    },
    noClaim: "Diese Art von Dokument verlangt keine Zahlung oder sagt nicht klar, wer zahlt.",
    directionUnknown: "Die Datei sagt nicht klar, ob das eine Rechnung oder eine Gutschrift ist, und damit auch nicht, wer wem etwas schuldet.",
    nothingDue: "Es ist nichts mehr zu zahlen.",
    otherPayee: "Zahlung an jemand anderen als den Verkäufer",
    payeeNamed: "Der Zahlungsempfänger ist nicht der Verkäufer",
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
    discount: "Skonto",
    discountConflict: (amount) => `Die Datei nennt auch ein Skonto von ${amount}, das nicht zu den übrigen Angaben passt.`,
    discounted: ({ percent, amount, base, days, until }) => `${percent ?? amount} Skonto${base ? ` auf ${base}` : ""}${until ? ` bei Zahlung bis ${until}` : days ? ` bei Zahlung innerhalb von ${days} ${days === "1" ? "Tag" : "Tagen"} nach dem Rechnungsdatum` : ""}${percent && amount ? ` (${amount})` : ""}`,
    conflict: {
      kind: "Die Datei widerspricht sich darin, ob das eine Rechnung oder eine Gutschrift ist. Es ist unklar, wer wem etwas schuldet.",
      amount: "Die Datei widerspricht sich beim fälligen Betrag.",
      due: "Die Datei widerspricht sich beim Fälligkeitsdatum.",
      payee: "Die Datei widerspricht sich darin, wer das Geld bekommt.",
      account: "Die Datei widerspricht sich darin, wie zu zahlen ist.",
    },
    invalid: {
      kind: "Die Art des Dokuments ist nicht in der erwarteten Form angegeben.",
      amount: "Der fällige Betrag ist nicht in der erwarteten Form angegeben.",
      due: "Das Fälligkeitsdatum in der Datei ist ungültig.",
      payee: "Der Zahlungsempfänger ist nicht in der erwarteten Form angegeben.",
      account: "Einige Zahlungsdaten sind nicht in der erwarteten Form angegeben.",
    },
    also: "Außerdem steht in der Datei:",
    askSeller: "Frag vor dem Zahlen beim Verkäufer nach.",
    compare: "Mit dem Ende der Rechnung vergleichen",
    moreEntries: (n) => `${n} weitere am Ende der Rechnung`,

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
    stated: (amount) => `(in der Datei ${amount})`,
    rounding: "Rundung",
    vatIn: (currency) => `Umsatzsteuer in ${currency}`,
    currency: "Währung",
    breakdown: "Umsatzsteuer nach Sätzen",
    exemption: "Grund der Steuerbefreiung",
    rate: "Satz",
    taxable: "Nettobetrag",
    tax: "Umsatzsteuer",
    categories: { S: "", Z: "Nullsatz", E: "Von der Umsatzsteuer befreit", AE: "Reverse Charge: Der Käufer schuldet die Umsatzsteuer", K: "Innergemeinschaftliche Lieferung", G: "Ausfuhr in ein Land außerhalb der EU", O: "Nicht umsatzsteuerbar", L: "IGIC (Kanarische Inseln)", M: "IPSI (Ceuta und Melilla)", B: "Split Payment (Italien)" },
    shortCategories: { Z: "0 %", E: "befreit", AE: "Reverse Charge", K: "innergem.", G: "Ausfuhr", O: "keine", B: "Split Payment" },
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

    convert: {
      names: { ubl: "UBL", cii: "CII", pdf: "ZUGFeRD-PDF" },
      pdf: {
        start: "ZUGFeRD-PDF erstellen",
        working: "Die Rechnung wird mit den offiziellen Regeln geprüft und das PDF gezeichnet …",
        failed: "Das PDF wurde nicht erstellt",
        crash: "Das Erstellen des PDFs wurde unerwartet beendet. Vielleicht ist die Datei zu groß für diesen Browser.",
        checked: "Rechnung:",
        impossible: "Kein PDF aus einer fehlerhaften Rechnung",
        invalidText: "Diese Rechnung verstößt gegen offizielle Regeln. Einem PDF sähe man das nicht an, deshalb kannst du keins sichern. Bitte den Verkäufer um eine richtige Rechnung.",
        incompleteText: "Diese Rechnung konnte nicht vollständig geprüft werden. Einem PDF sähe man das nicht an, deshalb kannst du keins sichern.",
        pages: "Die Seiten sind schlicht und auf Deutsch. Sie werden aus der Rechnung gezeichnet und sehen deshalb anders aus als ein PDF des Verkäufers.",
        attachments: "Angehängte Dateien werden darauf genannt, aber nicht gezeigt. Sie stecken im XML im PDF.",
        refused: {
          characters: (list) => `Die Rechnung enthält Zeichen, die es in der Schrift des PDFs nicht gibt${list.length ? `: ${list.join(" ")}` : ""}.`,
          size: "Die Rechnung ist zu groß für ein PDF: Es hätte mehr als 10.000 Seiten, ein Text ist zu lang, oder ein Betrag hat zu viele Stellen für eine Zeile.",
          zugferd20: "Die Rechnung folgt ZUGFeRD 2.0 von 2019. PDFs lassen sich nur für die aktuelle Version erstellen. Bitte den Verkäufer um eine Rechnung in der aktuellen Version.",
          profile: "Die Rechnung folgt einem Standard, der kein ZUGFeRD-Profil ist. Sie kann deshalb nicht in einem ZUGFeRD-PDF stehen.",
        },
      },
      start: (format) => `In ${format} umwandeln`,
      working: "Wird umgewandelt und mit den offiziellen Regeln geprüft …",
      cancel: "Abbrechen",
      close: "Schließen",
      again: "Noch einmal versuchen",
      failed: "Die Rechnung wurde nicht umgewandelt",
      failures: {
        start: "Ein Teil dieser Seite konnte nicht geladen werden. Prüf deine Verbindung und versuch es noch einmal.",
        timeout: "Das hat zu lange gedauert und wurde beendet.",
        crash: "Das Umwandeln wurde unerwartet beendet. Vielleicht ist die Datei zu groß für diesen Browser.",
      },
      same: "Nichts geht verloren",
      sameText: (format) => `Die ${format}-Datei sagt dasselbe wie das Original und erfüllt die offiziellen Regeln.`,
      differs: (n) => (n === 1 ? "Eine Angabe wird anders sein" : `${n} Angaben werden anders sein`),
      differsText: "Die neue Datei erfüllt die offiziellen Regeln, sagt aber nicht dasselbe wie das Original:",
      invalid: (format) => `Die ${format}-Datei wäre nicht gültig`,
      invalidText: "Sie verstößt gegen offizielle Regeln, deshalb kannst du sie nicht sichern.",
      incompleteText: "Sie konnte nicht vollständig geprüft werden, deshalb kannst du sie nicht sichern.",
      impossible: (format) => `Die Rechnung lässt sich nicht als ${format} schreiben`,
      impossibleText: "Einige Angaben fehlen oder sind nicht erlaubt (Meldungen auf Englisch):",
      alsoLost: "Auch diese Angaben hätten darin keinen Platz:",
      specification: "Die neue Datei folgt",
      instead: "Das Original folgt",
      detail: "Angabe",
      before: "Original",
      after: "Neue Datei",
      nothing: "nicht angegeben",
      showAll: (n) => `Alle ${n} Unterschiede zeigen`,
      remarks: (counts) => `Anmerkungen zur neuen Datei: ${counts}`,
      save: (format) => `Als ${format} sichern`,
      saveDifferent: "Mit diesen Unterschieden sichern",
      checked: (format) => `${format}-Datei:`,
      keep: (format) => `Das Original bleibt die Datei, die du bekommen hast. Bewahre sie auf: Die ${format}-Datei ist nur eine Kopie.`,
      contradictory: "Das Original ist bei der Zahlung nicht eindeutig",
      contradictoryText: "Das kann die neue Datei nicht wiedergeben. Sie sähe eindeutig aus, obwohl sie es nicht ist. Bitte den Verkäufer besser um eine richtige Rechnung.",
      changes: "Die neue Datei sagt etwas anderes über die Zahlung",
      changesText: "Wer nach der neuen Datei zahlt, zahlt vielleicht falsch. Richte dich beim Zahlen nach dem Original.",
      changed: {
        kind: "Aus einer Rechnung würde eine Gutschrift oder umgekehrt. Damit kehrt sich um, wer wem etwas schuldet.",
        amount: "Der fällige Betrag wäre ein anderer.",
        due: "Das Fälligkeitsdatum wäre ein anderes oder würde fehlen.",
        payee: "Der Zahlungsempfänger wäre ein anderer oder würde fehlen. Ohne ihn gilt der Verkäufer als Empfänger.",
        account: "Der Zahlungsweg oder das Konto wäre anders oder würde fehlen.",
      },
      accept: "Das ist mir klar, ich möchte die Kopie trotzdem sichern",
    },
  },
}

// ---------------------------------------------------------------------------------------------
// Kinds of documents (UNTDID 1001)

const KINDS: Localized<Readonly<Record<string, string>>> = {
  en: { "380": "Invoice", "381": "Credit note", "384": "Corrected invoice", "386": "Prepayment invoice", "389": "Self-billed invoice", "261": "Self-billed credit note", "326": "Partial invoice", "875": "Partial construction invoice", "876": "Partial final construction invoice", "877": "Final construction invoice" },
  de: { "380": "Rechnung", "381": "Gutschrift", "384": "Korrigierte Rechnung", "386": "Vorauszahlungsrechnung", "389": "Selbst ausgestellte Rechnung", "261": "Selbst ausgestellte Gutschrift", "326": "Teilrechnung", "875": "Teilrechnung für Bauleistungen", "876": "Teilschlussrechnung für Bauleistungen", "877": "Schlussrechnung für Bauleistungen" },
}
/** What the document calls itself. Rare kinds keep their code, so that nobody takes them for an ordinary invoice. */
export const kindOf = (typeCode: string | undefined, direction: Direction | undefined, locale: Locale) => {
  const known = direction !== undefined && typeCode !== undefined && Object.hasOwn(KINDS[locale], typeCode) ? KINDS[locale][typeCode] : undefined
  if (known) return known
  const t = text[locale]
  return `${direction === undefined ? t.eitherKind : direction === "credit" ? t.creditNote : t.invoice}${typeCode === undefined ? "" : ` (${t.code(typeCode)})`}`
}
/** A code that stands beside another one, always with its number. */
export const codeInWords = (typeCode: string, locale: Locale) => {
  const known = own(KINDS[locale], typeCode)
  return known === undefined ? text[locale].code(typeCode) : `${known} (${text[locale].code(typeCode)})`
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
