// Inputs for createInvoice: a minimal invoice, invoices that together use every field, and random
// ones. The conformance harness also uses the random ones, to compare them with KoSIT.
import { calculateTotals } from "../../src/create.ts"
import { CREDIT_NOTE_CODES, INVOICE_CODES, isCreditNote, PEPPOL_CODES } from "../../src/create/codes.ts"
import type { Adjustment, CoreInvoiceInput, InvoiceInput, Line, PaymentDiscount, PeppolInvoiceInput, Vat } from "../../src/create.ts"

export const minimal: InvoiceInput = {
  number: "RE-2026-0042",
  issueDate: "2026-12-22",
  dueDate: "2027-01-05",
  buyerReference: "04011000-12345-34",
  seller: {
    name: "Muster GmbH",
    vatId: "DE123456789",
    address: { line1: "Hauptstraße 1", postalCode: "10115", city: "Berlin", country: "DE" },
    electronicAddress: { scheme: "EM", value: "rechnung@example.com" },
    contact: { name: "Erika Musterfrau", phone: "+49 30 1234567", email: "rechnung@example.com" },
  },
  buyer: {
    name: "Beispiel AG",
    address: { postalCode: "10115", city: "Berlin", country: "DE" },
    electronicAddress: { scheme: "EM", value: "einkauf@example.com" },
  },
  delivery: { date: "2026-12-18" },
  payment: { method: "transfer", iban: "DE02 1203 0000 0000 2020 51" },
  lines: [{ name: "Beratung", quantity: 12, unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: 19 } }],
}

/** Every field except the other payment methods. */
export const full: InvoiceInput = {
  number: "RE-2026-0043",
  issueDate: "2026-12-22",
  typeCode: "384",
  businessProcess: "urn:example:process:1",
  taxPointDate: "2026-12-18",
  accountingReference: "4711-0815",
  currency: "EUR",
  taxCurrency: { currency: "PLN", vat: "94.37" },
  buyerReference: "04011000-12345-34",
  dueDate: "2027-01-05",
  paymentTerms: "Zahlbar ohne Abzug bis zum 05.01.2027",
  paymentDiscounts: [{ percent: 2, days: 7 }, { percent: "3.5", until: "2026-12-24", baseAmount: "50.00", amount: "1.75" }],
  notes: ["Erste Bemerkung", "Zweite Bemerkung: a < b & c", { text: "Dritte Bemerkung", subjectCode: "REG" }],
  orderReference: "PO-1",
  salesOrderReference: "SO-1",
  despatchAdviceReference: "LS-1",
  receivingAdviceReference: "WE-1",
  tenderReference: "Los 3",
  contractReference: "V-2026-1",
  projectReference: "P-7",
  invoicedObject: { value: "Zähler 17", scheme: "MG" },
  precedingInvoices: [{ number: "RE-2026-0001", issueDate: "2026-11-01" }],
  seller: {
    name: "Muster GmbH",
    tradingName: "Muster",
    vatId: "DE123456789",
    taxNumber: "29/815/08154",
    registrationId: { value: "4000001987658", scheme: "0088" },
    identifiers: [{ value: "K-17" }, { value: "4000001123452", scheme: "0088" }],
    legalInfo: "HRB 12345 B, Amtsgericht Charlottenburg",
    address: { line1: "Hauptstraße 1", line2: "Hinterhaus", line3: "3. OG", postalCode: "10115", city: "Berlin", subdivision: "Berlin", country: "DE" },
    electronicAddress: { scheme: "EM", value: "rechnung@example.com" },
    contact: { name: "Erika Musterfrau", phone: "+49 30 1234567", email: "rechnung@example.com" },
  },
  buyer: {
    name: "Beispiel AG",
    tradingName: "Beispiel",
    vatId: "DE987654321",
    registrationId: { value: "4000001987659", scheme: "0088" },
    identifier: { value: "4000001123453", scheme: "0088" },
    address: { line1: "Nebenstraße 2", line2: "Tor 4", line3: "Rampe", postalCode: "20095", city: "Hamburg", subdivision: "Hamburg", country: "DE" },
    electronicAddress: { scheme: "0204", value: "04011000-12345-34" },
    contact: { name: "Max Mustermann", phone: "+49 40 7654321", email: "einkauf@example.com" },
  },
  payee: { name: "Factoring Bank AG", identifier: { value: "4000001123460", scheme: "0088" }, registrationId: { value: "4000001987660", scheme: "0088" } },
  taxRepresentative: {
    name: "Fiskal Vertretung GmbH",
    vatId: "DE111111125",
    address: { line1: "Steuerweg 3", line2: "Haus B", line3: "2. OG", postalCode: "50667", city: "Köln", subdivision: "NRW", country: "DE" },
  },
  delivery: { date: "2026-12-18", name: "Lager Nord", locationId: { value: "4000001123477", scheme: "0088" }, address: { line1: "Hafen 1", line2: "Halle 2", line3: "Tor 3", postalCode: "20457", city: "Hamburg", subdivision: "HH", country: "DE" } },
  period: { start: "2026-12-01", end: "2026-12-31" },
  payment: {
    method: "transfer", code: "30", iban: "DE02120300000000202051", bic: "BYLADEM1001", accountName: "Muster GmbH", text: "Überweisung", reference: "RE-2026-0043",
    furtherAccounts: [{ iban: "DE21301204000000015228", bic: "MARKDEF1100", accountName: "Zweitkonto" }, { accountId: "0532013000", bic: "COBADEFFXXX" }],
  },
  lines: [
    {
      id: "A1",
      name: "Schrauben",
      description: "M4, verzinkt",
      quantity: "2500",
      unit: "C62",
      unitPrice: "3.4567",
      grossPrice: "4.00",
      priceDiscount: "0.5433",
      priceBaseQuantity: 100,
      vat: { category: "S", rate: "19.00" },
      allowances: [{ reason: "Mengenrabatt", reasonCode: "95", percent: "7.5", baseAmount: "86.42" }, { reason: "Treuerabatt", amount: "1.00" }],
      charges: [{ reason: "Verpackung", reasonCode: "PC", amount: 2.5 }],
      period: { start: "2026-12-01", end: "2026-12-15" },
      note: "Teillieferung",
      sellerItemId: "S-1",
      buyerItemId: "B-1",
      standardItemId: { value: "04012345678901", scheme: "0160" },
      classifications: [{ code: "44531100", list: "STI", listVersion: "2008" }, { code: "7318 15", list: "HS" }],
      originCountry: "CN",
      attributes: [{ name: "Farbe", value: "Silber" }, { name: "Länge", value: "40 mm" }],
      orderLineId: "10",
      invoicedObject: { value: "Lager 4", scheme: "ABZ" },
      accountingReference: "3400",
    },
    { name: "Bücher", quantity: 3, unit: "C62", unitPrice: "9.99", vat: { category: "S", rate: 7 } },
    { name: "Versicherung", quantity: 1, unit: "C62", unitPrice: 12, vat: { category: "E", exemptionReason: "Steuerfrei nach § 4 Nr. 10 UStG", exemptionCode: "VATEX-EU-132" } },
  ],
  allowances: [{ reason: "Rabatt", reasonCode: "95", percent: 5, baseAmount: "100.00", vat: { category: "S", rate: 19 } }],
  charges: [{ reason: "Fracht", reasonCode: "FC", amount: "4.90", vat: { category: "S", rate: 19 } }],
  prepaidAmount: "50.00",
  roundingAmount: "0.01",
  attachments: [
    { id: "ANLAGE-1", description: "Stundenzettel", url: "https://example.com/stunden?re=43&x=1", filename: "stunden <1>.csv", mimeType: "text/csv", content: new TextEncoder().encode("Tag;Stunden\n1;8\n") },
    { id: "ANLAGE-2", url: "https://example.com/fotos" },
    { id: "ANLAGE-3" },
  ],
}

export const directDebit: InvoiceInput = { ...minimal, payment: { method: "sepa-direct-debit", mandateId: "M-1", creditorId: "DE98ZZZ09999999999", debtorIban: "DE02120300000000202051", reference: "R-1" } }
export const card: InvoiceInput = { ...minimal, payment: { method: "card", code: "54", cardNumber: "4711", cardholder: "Max Mustermann", reference: "R-2" } }
export const cash: InvoiceInput = { ...minimal, payment: { method: "other", code: "10", text: "Bar bezahlt", reference: "Kasse 3" } }

/** What EN 16931 requires, and nothing that only XRechnung does. */
export const core: CoreInvoiceInput = {
  number: "RE-2026-0044",
  issueDate: "2026-12-22",
  dueDate: "2027-01-05",
  seller: { name: "Muster GmbH", vatId: "DE123456789", address: { country: "DE" } },
  buyer: { name: "Example Ltd", address: { country: "IE" } },
  lines: [{ name: "Beratung", quantity: 12, unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: 19 } }],
}

// ---------------------------------------------------------------------------------------------

/** Random numbers from 0 to 1 (mulberry32). */
export const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

type Syntax = "ubl" | "cii"

/**
 * Correct invoices of every kind createInvoice supports. The same seed gives the same invoice.
 * With a syntax, some have what only this syntax can hold.
 */
export const randomInvoice = (seed: number, syntax?: Syntax): InvoiceInput => {
  const random = seeded(seed)
  const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1))
  const pick = <T>(values: ReadonlyArray<T>): T => values[int(0, values.length - 1)]!
  const chance = (p: number) => random() < p
  const some = <T>(p: number, make: () => T): T | undefined => (chance(p) ? make() : undefined)
  const several = <T>(p: number, make: () => T): T[] | undefined => some(p, () => Array.from({ length: int(1, 3) }, make))
  const decimal = (max: number, scale: number) => {
    const digits = String(int(0, max * 10 ** scale)).padStart(scale + 1, "0")
    return scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits
  }
  const word = () => pick(["Beratung", "Müller & Söhne", "Größe <XL>", 'Zoll 3/4"', "Straße 12", "Łódź", "数量", "A  B"])

  // K, G, O and B put conditions on the whole invoice, so they are decided first.
  const kind = pick(["domestic", "domestic", "domestic", "domestic", "domestic", "AE", "K", "G", "O", "B"] as const)
  // An invoice has room for one exemption of each category.
  const exempt = pick<Vat>([
    { category: "E", exemptionReason: "Steuerfrei nach § 4 UStG" },
    { category: "E", exemptionCode: "VATEX-EU-132" },
    { category: "E", exemptionReason: "Steuerfrei nach § 4 UStG", exemptionCode: "VATEX-EU-132" },
  ])
  const vat = (): Vat => {
    if (kind === "B") return pick<Vat>([{ category: "B", rate: 22 }, { category: "B", rate: "10.0" }, { category: "E", exemptionReason: "Esente art. 10" }])
    if (kind !== "domestic") return { category: kind, ...(kind === "AE" ? { exemptionReason: "Reverse charge" } : {}) }
    return pick<() => Vat>([
      () => ({ category: "S", rate: pick([19, "19.00", 7, "7.0", "5.5", "0.5"]) }),
      () => ({ category: "S", rate: 19 }),
      () => ({ category: "Z" }),
      () => ({ category: "L", rate: pick([7, "9.5", 3]) }),
      () => ({ category: "M", rate: pick([4, "0.5", 0]) }),
      () => exempt,
    ])()
  }
  const adjustment = (reasonCode: string) => (): Adjustment => ({
    ...pick([{ reason: word() }, { reason: word() }, { reason: word(), reasonCode }, { reasonCode }]),
    ...(chance(0.5) ? { amount: decimal(50, 2) } : { percent: decimal(30, int(0, 3)), baseAmount: decimal(900, 2) }),
  })
  const [ALLOWANCE, CHARGE] = ["95", "FC"]
  const adjustments = (code: string) => several(0.3, adjustment(code))
  const taxed = (code: string) => several(0.3, () => ({ ...adjustment(code)(), vat: vat() }))
  const optional = <T extends object>(value: { [K in keyof T]: T[K] | undefined }) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: T[K] }

  /** The net price alone, or with the gross price and discount it comes from. */
  const price = (): Pick<Line, "unitPrice" | "grossPrice" | "priceDiscount"> => {
    const scale = int(0, 6)
    if (chance(0.6)) return { unitPrice: decimal(200, scale) }
    const [net, discount] = [int(0, 200 * 10 ** scale), chance(0.7) ? int(0, 50 * 10 ** scale) : undefined]
    const text = (units: number) => (units / 10 ** scale).toFixed(scale)
    return { unitPrice: text(net), grossPrice: text(net + (discount ?? 0)), ...(discount === undefined ? {} : { priceDiscount: text(discount) }) }
  }
  const line = (_: unknown, i: number): Line => ({
    name: word(),
    quantity: `${chance(0.15) ? "-" : ""}${decimal(500, int(0, 4))}`,
    unit: pick(["C62", "HUR", "KGM", "DAY"]),
    ...price(),
    vat: vat(),
    ...optional<Omit<Line, "name" | "quantity" | "unit" | "unitPrice" | "grossPrice" | "priceDiscount" | "vat">>({
      id: some(0.3, () => `P-${i}`),
      description: some(0.3, word),
      priceBaseQuantity: some(0.3, () => pick([3, 7, 10, 100, "1000", "0.5"])),
      allowances: adjustments(ALLOWANCE),
      charges: adjustments(CHARGE),
      period: some(0.2, () => ({ start: "2026-12-05", end: "2026-12-10" })),
      note: some(0.2, word),
      sellerItemId: some(0.2, () => "S-1"),
      buyerItemId: some(0.2, () => "B-1"),
      orderLineId: some(0.2, () => "10"),
      standardItemId: some(0.2, () => pick([{ value: "04012345678901", scheme: "0160" }, { value: "X-1", scheme: "0088" }])),
      classifications: some(0.2, () => full.lines[0]!.classifications!.slice(0, int(1, 2))),
      // The UBL rules for B test this country, too.
      originCountry: some(0.2, () => (kind === "B" ? "IT" : pick(["CN", "DE"]))),
      attributes: several(0.2, () => ({ name: word(), value: word() })),
      invoicedObject: some(0.2, () => pick([{ value: "Zähler 1" }, { value: "Zähler 1", scheme: "MG" }])),
      accountingReference: some(0.2, () => "3400"),
    }),
  })

  const { vatId, ...sellerWithoutVat } = full.seller
  const { vatId: buyerVatId, ...buyerWithoutVat } = full.buyer
  const italian = <T extends { readonly address: object }>(party: T) => ({ ...party, address: { ...party.address, postalCode: "00184", city: "Roma", country: "IT" } })
  const parties: Pick<InvoiceInput, "seller" | "buyer"> =
    kind === "B"
      ? { seller: italian({ ...full.seller, vatId: "IT12345678901" }) as InvoiceInput["seller"], buyer: italian({ ...full.buyer, vatId: "IT10987654321" }) as InvoiceInput["buyer"] }
      : kind === "O"
      ? { seller: sellerWithoutVat, buyer: buyerWithoutVat }
      : kind === "domestic" && chance(0.5)
        ? { seller: minimal.seller, buyer: minimal.buyer }
        : { seller: { ...sellerWithoutVat, vatId: vatId! }, buyer: { ...buyerWithoutVat, vatId: kind === "domestic" ? buyerVatId! : "FR12345678901" } }
  // A tax representative stands in for the VAT ID of the seller, who is identified by the registration then.
  const represented = kind !== "O" && chance(0.25)
  const representative = represented ? (kind === "B" ? italian({ ...full.taxRepresentative!, vatId: "IT11111111111" }) : pick([full.taxRepresentative!, { ...full.taxRepresentative!, address: { country: "DE" } }])) : undefined
  const seller = represented && chance(0.5) && parties.seller.registrationId ? { ...sellerWithoutVat, address: parties.seller.address } : parties.seller
  const taxPoint = pick(["date", "event", undefined, undefined, undefined])
  const discounts = several(0.3, (): PaymentDiscount => ({
    percent: pick([2, "3.00", "2.25", 0]),
    ...(chance(0.5) ? { days: pick([7, "14", 0]) } : { until: pick(["2026-12-22", "2026-12-31", "2027-03-01"]) }),
    ...(chance(0.3) ? { baseAmount: decimal(100, 2) } : {}),
  }))
  const terms = pick(["#SKONTO#TAGE=7#PROZENT=2.00#\n", "Zahlbar sofort", "Netto 14 Tage\r\nDanke"])
  const usual: InvoiceInput = {
    number: `T-${seed}`,
    issueDate: "2026-12-22",
    typeCode: pick(["380", "380", "381", "384", "326", "389", "875"] as const),
    buyerReference: "04011000-12345-34",
    ...parties,
    seller,
    payment: pick<InvoiceInput["payment"]>([
      minimal.payment, full.payment, directDebit.payment, cash.payment, card.payment, { method: "card", cardNumber: "123456", text: "Kreditkarte" },
      { method: "transfer", accountId: "0532013000", bic: "COBADEFFXXX" },
      { method: "transfer", iban: "DE02120300000000202051", furtherAccounts: [{ iban: "DE89370400440532013000" }] },
    ]),
    delivery: kind === "B" ? { ...full.delivery!, address: italian({ address: full.delivery!.address! }).address } : full.delivery!,
    lines: Array.from({ length: int(1, 6) }, line),
    ...optional<Pick<InvoiceInput, "currency" | "dueDate" | "paymentTerms" | "paymentDiscounts" | "notes" | "orderReference" | "salesOrderReference" | "despatchAdviceReference" | "receivingAdviceReference" | "tenderReference" | "invoicedObject" | "accountingReference" | "taxPointDate" | "taxPointEvent" | "businessProcess" | "contractReference" | "projectReference" | "precedingInvoices" | "payee" | "taxRepresentative" | "period" | "allowances" | "charges" | "prepaidAmount" | "roundingAmount" | "attachments">>({
      currency: some(0.2, () => "USD"),
      dueDate: some(0.7, () => "2027-01-05"),
      paymentTerms: some(0.4, () => (discounts && terms.startsWith("#") ? "Zahlbar sofort" : terms)),
      paymentDiscounts: discounts,
      notes: several(0.3, () => pick<string | { text: string; subjectCode?: string }>([word(), { text: word() }, { text: word(), subjectCode: "REG" }])),
      orderReference: some(0.3, () => "PO-1"),
      salesOrderReference: some(0.3, () => "SO-1"),
      despatchAdviceReference: some(0.2, () => "LS-1"),
      receivingAdviceReference: some(0.2, () => "WE-1"),
      tenderReference: some(0.2, () => "Los 3"),
      invoicedObject: some(0.2, () => pick([{ value: "Zähler 17" }, { value: "Zähler 17", scheme: "MG" }])),
      accountingReference: some(0.2, () => "4711"),
      taxPointDate: taxPoint === "date" ? "2026-12-18" : undefined,
      taxPointEvent: taxPoint === "event" ? pick(["issue", "delivery", "payment"] as const) : undefined,
      businessProcess: some(0.1, () => "urn:example:process:1"),
      contractReference: some(0.3, () => "V-1"),
      projectReference: some(0.3, () => "P-1"),
      precedingInvoices: some(0.4, () => [{ number: "RE-1", ...(chance(0.5) ? { issueDate: "2026-11-01" } : {}) }]),
      payee: some(0.25, () => pick([full.payee!, { name: "Inkasso GmbH" }, { name: "Inkasso GmbH", identifier: { value: "INK-1" } }])),
      taxRepresentative: representative,
      period: some(0.3, () => ({ start: "2026-12-01", end: "2026-12-31" })),
      allowances: taxed(ALLOWANCE),
      charges: taxed(CHARGE),
      prepaidAmount: some(0.2, () => decimal(100, 2)),
      roundingAmount: some(0.1, () => pick(["0.02", "-0.03"])),
      attachments: some(0.2, () => [...full.attachments!.slice(int(0, 2)), { id: "ANLAGE-4", description: "Plan", filename: "plan.pdf", mimeType: "application/pdf", content: new TextEncoder().encode("%PDF-") }]),
    }),
  }
  if (chance(0.25)) return hardCase(usual, random, syntax)
  const invoice = usual
  // Only the sign of the VAT total matters here, and it is known once the invoice is.
  if (!chance(0.25)) return invoice
  const { vat: total } = calculateTotals(invoice)
  return { ...invoice, taxCurrency: { currency: "PLN", vat: total === "0.00" ? 0 : `${total.startsWith("-") ? "-" : ""}${int(1, 900)}.${int(10, 99)}` } }
}

/** Changes a correct invoice at the edges of the rules, and of what each syntax can hold. */
const hardCase = <T extends CoreInvoiceInput>(invoice: T, random: () => number, syntax: Syntax | undefined): T => {
  const [first, ...lines] = invoice.lines
  const { taxCurrency: _, precedingInvoices: __, ...rest } = invoice
  const domestic = invoice.lines.every(({ vat }) => ["S", "Z", "L", "M", "E"].includes(vat.category)) && [...(invoice.allowances ?? []), ...(invoice.charges ?? [])].every(({ vat }) => ["S", "Z", "L", "M", "E"].includes(vat.category))
  const plain = { ...minimal.lines[0]!, quantity: 1 }
  /** Rate below 0.5 %: the UBL rules accept it for a small amount only. */
  const lowRate = (unitPrice: string) => ({ ...rest, lines: [...invoice.lines, { ...plain, id: "low", unitPrice, vat: { category: "M" as const, rate: "0.25" } }] })
  const debit = { ...directDebit.payment, creditorIdOwner: "payee" as const }
  const payee = { name: "Factoring Bank AG", identifier: { value: "INK-1" } }
  const cases: Array<() => object> = [
    () => ({ ...invoice, payment: debit, payee }),
    () => ({ ...invoice, payment: directDebit.payment, payee }),
    () => ({ ...invoice, notes: ["Nr. #1", "#AB# und #ABCD#", { text: "#XYZ#", subjectCode: "GS7" }] }),
    () => ({ ...invoice, payment: { method: "transfer", code: "42", accountId: "0532013000" } }),
    ...(domestic
      ? [
          () => lowRate("150.00"),
          // A correction whose VAT is one cent.
          () => ({ ...rest, allowances: [], charges: [], prepaidAmount: 0, lines: [{ ...plain, quantity: -1, unitPrice: "0.03" }], taxCurrency: { currency: "PLN", vat: "-0.04" } }),
        ]
      : []),
    ...(syntax === "ubl"
      ? [
          () => ({ ...rest, precedingInvoices: [{ number: "RE-1" }, { number: "RE-2", issueDate: "2026-11-01" }] }),
          () => ({ ...invoice, seller: { ...invoice.seller, registrationId: { value: "123", scheme: "0088" } }, payee: { name: "Factoring Bank AG", registrationId: { value: "123", scheme: "0002" } } }),
          ...(domestic
            ? [
                () => ({ ...rest, lines: [...invoice.lines, { ...plain, id: "zero", vat: { category: "L", rate: 0 } }] }),
                () => ({ ...rest, allowances: [], charges: [], prepaidAmount: 0, lines: [{ ...plain, quantity: -1, unitPrice: "0.03" }], taxCurrency: { currency: "PLN", vat: 0 } }),
              ]
            : []),
        ]
      : []),
    ...(syntax === "cii"
      ? [
          () => ({ ...invoice, notes: ["#REG#wörtlich", { text: "Auftrag #123# storniert" }] }),
          () => ({ ...invoice, seller: { ...invoice.seller, tradingName: "Muster" }, payee: { name: "Muster" } }),
          () => ({ ...invoice, seller: { ...invoice.seller, identifiers: [{ value: "123", scheme: "0088" }] }, payee: { name: "Factoring Bank AG", identifier: { value: "123", scheme: "0002" } } }),
          () => ({ ...invoice, lines: [{ ...first!, originCountry: "CN" }, ...lines] }),
          ...(domestic ? [() => lowRate("1000.00")] : []),
        ]
      : []),
  ]
  return cases[Math.floor(random() * cases.length)]!() as T
}

/** Random invoices for the profile en16931: some of what only XRechnung requires is missing. */
export const randomCoreInvoice = (seed: number, syntax?: Syntax): CoreInvoiceInput => {
  const { buyerReference, payment, seller, buyer, delivery, dueDate, typeCode, ...rest } = randomInvoice(seed, syntax)
  const random = seeded(-seed)
  const keep = () => random() < 0.5
  const party = <T extends InvoiceInput["seller"] | InvoiceInput["buyer"]>({ electronicAddress, contact, address, ...others }: T) => ({
    ...others,
    ...(keep() ? { electronicAddress } : {}),
    ...(contact && keep() ? { contact: keep() ? contact : { email: contact.email! } } : {}),
    address: keep() ? address : { country: address.country },
  })
  const paid = keep()
  const codes = [...INVOICE_CODES, ...CREDIT_NOTE_CODES]
  const type = keep() ? typeCode : codes[Math.floor(random() * codes.length)]!
  const loose = payment.method === "sepa-direct-debit" && keep() ? { method: payment.method, mandateId: payment.mandateId } : payment.method === "card" && keep() ? { method: "other" as const, code: "48" } : payment
  return {
    ...rest,
    ...(type ? { typeCode: type } : {}),
    seller: party(seller),
    buyer: party(buyer),
    ...(keep() ? { buyerReference } : {}),
    ...(paid ? { payment: loose } : {}),
    // A UBL credit note has no place for the due date without payment instructions.
    ...(dueDate && (paid || syntax === "cii" || !isCreditNote(type)) ? { dueDate } : {}),
    ...(delivery ? { delivery: keep() ? delivery : { ...delivery, address: { country: delivery.address!.country } } } : {}),
  }
}

/** What only ZUGFeRD EXTENDED has fields for: some lines name an order and a delivery note, and some invoices, too. */
export const randomExtendedInvoice = (seed: number): CoreInvoiceInput => {
  const { paymentDiscounts: _, paymentTerms: __, ...invoice } = randomCoreInvoice(seed, "cii")
  const random = seeded(seed + 0.5)
  const keep = () => random() < 0.5
  const dated = <T extends object>(reference: T) => ({ ...reference, ...(keep() ? { issueDate: "2026-11-30" } : {}) })
  const number = (kind: string, own: string | undefined) => own ?? `${kind}-${Math.floor(random() * 3)} <&>`
  const note = keep() ? dated({ number: "LS 1" }) : undefined
  return {
    ...invoice,
    ...(note ? { deliveryNoteReference: note } : {}),
    ...(keep() ? { paymentDiscounts: [{ percent: 2, days: 7 }] } : {}),
    lines: invoice.lines.map((line) => ({
      ...line,
      ...(keep() ? { orderReference: dated({ number: number("PO", invoice.orderReference) }) } : {}),
      ...(keep() ? { deliveryNoteReference: dated({ number: number("LS", note?.number), ...(keep() ? { lineId: "10" } : {}) }) } : {}),
    })),
  }
}

/** What Peppol requires everywhere, and nothing more. */
export const peppol: PeppolInvoiceInput = {
  number: "RE-2026-0045",
  issueDate: "2026-12-22",
  dueDate: "2027-01-05",
  lines: core.lines,
  orderReference: "PO-1",
  seller: { ...core.seller, electronicAddress: { scheme: "9930", value: "DE123456789" } },
  buyer: { ...core.buyer, electronicAddress: { scheme: "9935", value: "IE1234567WA" } },
}

type PeppolSeller = PeppolInvoiceInput["seller"]

/** Peppol tests the last digit of a GLN, and the other invoices here have made-up ones. */
const withGlns = <T>(value: T): T => {
  if (typeof value !== "object" || value === null || value instanceof Uint8Array) return value
  if (Array.isArray(value)) return value.map(withGlns) as T
  const copy = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withGlns(v)])) as { scheme?: string; value?: string }
  if (copy.scheme !== "0088") return copy as T
  const digits = copy.value!.padStart(13, "0").slice(0, 12)
  const sum = [...digits].reduce((total, d, i) => total + Number(d) * (i % 2 ? 3 : 1), 0)
  return { ...copy, value: `${digits}${(10 - (sum % 10)) % 10}` } as T
}
/** Every field, between two Germans; Peppol has no e-mail addresses. */
export const peppolFull: PeppolInvoiceInput = withGlns({
  ...full,
  typeCode: "384",
  businessProcess: "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0",
  seller: { ...full.seller, electronicAddress: { scheme: "0088", value: "4000001987658" } },
} as const)

/** Sellers that follow the rules of their country, and what else those want. The buyer is from the same country, or from Ireland. */
export const NATIONAL: ReadonlyArray<{ readonly seller: PeppolSeller; readonly more?: (invoice: PeppolInvoiceInput) => object }> = [
  { seller: { name: "Dansk A/S", vatId: "DK12345674", registrationId: { value: "12345674", scheme: "0184" }, address: { country: "DK" }, electronicAddress: { scheme: "0184", value: "12345674" } }, more: (i) => ({ payment: { method: "transfer", code: "42", accountId: "1234567890", bic: "1234" }, ...(calculateTotals(i, { profile: "peppol" }).due.startsWith("-") ? { typeCode: "380" } : {}) }) },
  { seller: { name: "Norsk AS", vatId: "NO974760673MVA", taxNumber: "Foretaksregisteret", registrationId: { value: "974760673", scheme: "0192" }, address: { country: "NO" }, electronicAddress: { scheme: "0192", value: "974760673" } } },
  { seller: { name: "Svensk AB", vatId: "SE556036079301", taxNumber: "Godkänd för F-skatt", registrationId: { value: "5560360793", scheme: "0007" }, address: { country: "SE" }, electronicAddress: { scheme: "0007", value: "5560360793" } }, more: (i) => ({ lines: i.lines.map((l) => ({ ...l, vat: { category: "S", rate: 25 } })), allowances: [], charges: [], payment: { method: "transfer", code: "30", accountId: "1234567", bic: "SE:BANKGIRO" } }) },
  { seller: { name: "Italiana Srl", vatId: "IT12345670017", taxNumber: "12345670017", address: { line1: "Via Roma 1", postalCode: "00184", city: "Roma", country: "IT" }, electronicAddress: { scheme: "0211", value: "IT12345670017" } } },
  { seller: { name: "Nederlandse BV", vatId: "NL123456789B01", registrationId: { value: "12345678", scheme: "0106" }, address: { line1: "Straat 1", postalCode: "1011 AB", city: "Amsterdam", country: "NL" }, electronicAddress: { scheme: "0106", value: "12345678" } }, more: () => ({ orderReference: "PO-1", precedingInvoices: [{ number: "2026-1" }], payment: { method: "transfer", iban: "NL91ABNA0417164300" } }) },
  { seller: { name: "Íslensk ehf.", vatId: "IS12345", registrationId: { value: "5501012340", scheme: "0196" }, address: { line1: "Gata 1", postalCode: "101", country: "IS" }, electronicAddress: { scheme: "0196", value: "5501012340" } }, more: () => ({ typeCode: "380" }) },
  { seller: { name: "Belgische BV", vatId: "BE0202239951", registrationId: { value: "0202239951", scheme: "0208" }, address: { country: "BE" }, electronicAddress: { scheme: "0208", value: "0202239951" } } },
  { seller: { name: "Slovenská s.r.o.", vatId: "SK2020202020", address: { line1: "Ulica 1", postalCode: "811 01", city: "Bratislava", country: "SK" }, electronicAddress: { scheme: "9950", value: "SK2020202020" } }, more: (i) => (i.buyer.address.country === "SK" ? { typeCode: "384", precedingInvoices: [{ number: "2026-1" }] } : {}) },
  {
    seller: { name: "Elliniki AE", tradingName: "Elliniki", vatId: "EL094259216", address: { country: "GR" }, electronicAddress: { scheme: "9933", value: "094259216" } },
    more: (i) => ({ buyer: { ...i.buyer, tradingName: "Buyer" }, number: "094259216|22/12/2026|0|1.1|0|1", attachments: [{ id: "400001234567890", description: "##M.AR.K##" }, { id: "1", description: "##INVOICE|URL##", url: "https://example.com/1" }] }),
  },
]

/**
 * Random invoices for the profile peppol, which its rules and those of the countries accept. One exception: the
 * EN 16931 rules 1.3.17, which belong to Peppol 3.1.0, do not know the prefix EL of Greek VAT IDs (BR-CO-09).
 */
export const randomPeppolInvoice = (seed: number): PeppolInvoiceInput => {
  const random = seeded(seed * 7919)
  const pick = <T>(values: ReadonlyArray<T>): T => values[Math.floor(random() * values.length)]!
  const chance = (p: number) => random() < p
  const { typeCode, businessProcess: _, buyerReference, orderReference, salesOrderReference, seller, buyer, notes, ...rest } = randomInvoice(seed, "ubl")
  const italian = seller.address.country === "IT"
  // These codes are for Germans only.
  const code = chance(0.5) && typeCode !== "389" && !italian ? typeCode : pick(PEPPOL_CODES.filter((c) => c !== "326" && c !== "384"))
  const order = chance(0.5)
  const invoice: PeppolInvoiceInput = withGlns({
    ...rest,
    ...(code ? { typeCode: code } : {}),
    // Between Germans the buyer reference is required, and more than one note allowed.
    ...(!italian || chance(0.5) || !order ? { buyerReference } : {}),
    ...(order ? { orderReference: orderReference ?? "PO-2" } : {}),
    ...(salesOrderReference ? { salesOrderReference } : {}),
    ...(notes ? { notes: italian ? notes.slice(0, 1) : notes } : {}),
    seller: { ...seller, ...(italian ? { taxNumber: "12345670017" } : {}), electronicAddress: pick([{ scheme: "9930", value: "DE123456789" }, { scheme: "0088", value: "4000001987658" }]) },
    buyer: { ...buyer, electronicAddress: { scheme: "0204", value: "04011000-12345-34" } },
  } as PeppolInvoiceInput)
  const plain = invoice.lines.every(({ vat }) => vat.category === "S") && !invoice.taxRepresentative && !invoice.taxCurrency
  if (!plain && seed % 4) return invoice
  // A line from this one may belong to a category that another country does not have.
  const { payee: _p, taxRepresentative: _t, taxCurrency: _c, allowances: _a, charges: _d, payment, typeCode: given, ...others } = invoice
  const { seller: national, more } = NATIONAL[Math.floor(seed / 4) % NATIONAL.length]!
  const type = given === "326" || given === "384" ? "380" : given
  const abroad: PeppolInvoiceInput = {
    ...others,
    ...(type ? { typeCode: type } : {}),
    // The payment codes that Denmark and the Netherlands take are not those of every method.
    ...(payment ? { payment: directDebit.payment } : {}),
    ...(notes ? { notes: notes.slice(0, 1) } : {}),
    lines: invoice.lines.map((l) => ({ ...l, vat: { category: "S", rate: 25 } })),
    seller: national,
    buyer: chance(0.5) ? { ...national, name: "Buyer" } : peppol.buyer,
  } as PeppolInvoiceInput
  const { legalInfo: _l, identifiers: _i, taxNumber: _n, ...asBuyer } = abroad.buyer as PeppolSeller
  return { ...abroad, buyer: asBuyer, ...more?.(abroad) } as PeppolInvoiceInput
}
