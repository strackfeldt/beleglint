// EN 16931 semantic model for test-invoice generation.
//
// `InvoiceSpec` holds the free choices (Effect Schema → effect/Arbitrary derives generators);
// `build` derives everything that must be consistent (line amounts, VAT breakdown, totals) in
// integer cents, so generated invoices are valid by construction. The same `Invoice` is then
// serialised to UBL and CII (see ubl.ts, cii.ts).
import { Schema } from "effect"

const Int = (min: number, max: number) => Schema.Int.check(Schema.isBetween({ minimum: min, maximum: max }))
const Text = (...values: [string, ...string[]]) => Schema.Literals(values)

export const Country = Text("DE", "AT", "FR", "NL", "BE")

export const PartySpec = Schema.Struct({
  name: Text("Muster GmbH", "Beispiel AG", "ACME Ltd.", "Café Größe & Söhne KG", "Lieferant e.K."),
  street: Text("Hauptstraße 1", "Am Markt 12a", "Rue de la Paix 3"),
  city: Text("Berlin", "München", "Paris", "Wien", "Köln"),
  postcode: Text("10115", "80331", "75002", "1010", "50667"),
  country: Country,
  hasVatId: Schema.Boolean,
  hasTaxNumber: Schema.Boolean,
  hasLegalId: Schema.Boolean,
  contact: Schema.Struct({ name: Text("Max Mustermann", "Erika Musterfrau"), phone: Text("+49 30 1234567", "030-987654"), email: Text("info@example.com", "rechnung@example.de") }),
  endpointScheme: Text("EM", "9930", "0204"),
})
export interface PartySpec extends Schema.Schema.Type<typeof PartySpec> {}

/** VAT situation of the whole invoice: decides which categories may appear (EN 16931 BR-AE/K/G/O/E…). */
export const VatScenario = Text("domestic", "reverse-charge", "intra-community", "export", "not-subject", "exempt-mixed")
export type VatScenario = typeof VatScenario.Type

export const LineSpec = Schema.Struct({
  quantity: Int(1, 40),
  /** Unit price in cents. */
  price: Int(1, 250_000),
  /** Price base quantity (BT-149); 1 most of the time. */
  baseQuantity: Text("1", "1", "1", "10", "100"),
  unitCode: Text("C62", "H87", "HUR", "KGM", "XPP"),
  name: Text("Beratung", "Schrauben M4", "Software-Lizenz", "Wartung", "Kaffee"),
  /** Index into the scenario's category list (wrapped). */
  categoryPick: Int(0, 9),
  allowance: Schema.optionalKey(Schema.Struct({ amount: Int(1, 5_000), reason: Text("Rabatt", "Discount") })),
  charge: Schema.optionalKey(Schema.Struct({ amount: Int(1, 5_000), reason: Text("Fracht", "Verpackung") })),
  hasPeriod: Schema.Boolean,
})
export interface LineSpec extends Schema.Schema.Type<typeof LineSpec> {}

export const DocAllowanceChargeSpec = Schema.Struct({
  charge: Schema.Boolean,
  amount: Int(1, 10_000),
  categoryPick: Int(0, 9),
  reasonCode: Text("95", "100", "ABL", "FC"),
})
export interface DocAllowanceChargeSpec extends Schema.Schema.Type<typeof DocAllowanceChargeSpec> {}

export const InvoiceSpec = Schema.Struct({
  number: Text("RE-2026-0001", "4711", "INV/2026/99"),
  /** Days after 2025-01-01. */
  issueDay: Int(0, 700),
  dueDays: Int(0, 60),
  typeCode: Text("380", "380", "380", "381", "384", "389", "875"),
  currency: Text("EUR", "EUR", "EUR", "USD"),
  buyerReference: Text("04011000-12345-34", "Leitweg-991-01234-56", "PO-778"),
  seller: PartySpec,
  buyer: PartySpec,
  scenario: VatScenario,
  standardRate: Text("19", "7", "20", "21"),
  lines: Schema.Array(LineSpec).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  docAllowancesCharges: Schema.Array(DocAllowanceChargeSpec).check(Schema.isMaxLength(2)),
  paymentMeans: Text("58", "30", "59", "10", "57"),
  iban: Text("DE02120300000000202051", "DE89370400440532013000", "FR7630006000011234567890189", "AT611904300234573201"),
  /** Prepaid amount as per-mille of the gross total (0 = none). */
  prepaidPermille: Text("0", "0", "0", "250", "1000"),
  hasDeliveryDate: Schema.Boolean,
  hasInvoicePeriod: Schema.Boolean,
  hasPaymentTerms: Schema.Boolean,
  hasNote: Schema.Boolean,
  hasOrderReference: Schema.Boolean,
  hasPrecedingInvoice: Schema.Boolean,
})
export interface InvoiceSpec extends Schema.Schema.Type<typeof InvoiceSpec> {}

// ---------------------------------------------------------------------------------------------
// Derived invoice

export type VatCategory = "S" | "Z" | "E" | "AE" | "K" | "G" | "O"

export interface Party extends PartySpec {
  readonly vatId?: string
  readonly taxNumber?: string
  readonly legalId?: string
  readonly endpoint: { readonly scheme: string; readonly id: string }
}

export interface Line {
  readonly id: string
  readonly quantity: number
  readonly unitCode: string
  /** Net price per base quantity, cents. */
  readonly price: number
  readonly baseQuantity: number
  readonly name: string
  readonly category: VatCategory
  readonly rate: number
  readonly allowance?: { readonly amount: number; readonly reason: string }
  readonly charge?: { readonly amount: number; readonly reason: string }
  /** Line net amount, cents. */
  readonly net: number
  readonly period?: { readonly start: string; readonly end: string }
}

export interface DocAllowanceCharge {
  readonly charge: boolean
  readonly amount: number
  readonly category: VatCategory
  readonly rate: number
  readonly reasonCode: string
  readonly reason: string
}

export interface VatBreakdown {
  readonly category: VatCategory
  readonly rate: number
  readonly taxable: number
  readonly tax: number
  readonly exemptionReason?: string
  readonly exemptionCode?: string
}

export interface Invoice {
  readonly specificationId: string
  readonly number: string
  readonly issueDate: string
  readonly dueDate: string
  readonly typeCode: string
  readonly currency: string
  readonly buyerReference: string
  readonly note?: string
  readonly orderReference?: string
  readonly precedingInvoice?: { readonly id: string; readonly date: string }
  readonly seller: Party
  readonly buyer: Party
  readonly delivery?: { readonly date?: string; readonly country: string; readonly city: string; readonly postcode: string; readonly street: string }
  readonly period?: { readonly start: string; readonly end: string }
  readonly paymentMeans: { readonly code: string; readonly iban: string }
  readonly paymentTerms?: string
  readonly lines: ReadonlyArray<Line>
  readonly docAllowancesCharges: ReadonlyArray<DocAllowanceCharge>
  readonly vat: ReadonlyArray<VatBreakdown>
  readonly totals: {
    readonly lineTotal: number
    readonly allowances: number
    readonly charges: number
    readonly taxExclusive: number
    readonly tax: number
    readonly taxInclusive: number
    readonly prepaid: number
    readonly payable: number
  }
}

const CATEGORIES: Record<VatScenario, VatCategory[]> = {
  domestic: ["S", "S", "S", "Z"],
  "exempt-mixed": ["S", "E", "Z"],
  "reverse-charge": ["AE"],
  "intra-community": ["K"],
  export: ["G"],
  "not-subject": ["O"],
}

const EXEMPTION: Partial<Record<VatCategory, { reason: string; code: string }>> = {
  E: { reason: "Steuerbefreit nach § 4 UStG", code: "VATEX-EU-132" },
  AE: { reason: "Reverse charge", code: "VATEX-EU-AE" },
  K: { reason: "Intra-community supply", code: "VATEX-EU-IC" },
  G: { reason: "Export outside the EU", code: "VATEX-EU-G" },
  O: { reason: "Not subject to VAT", code: "VATEX-EU-O" },
}

const day = (offset: number) => new Date(Date.UTC(2025, 0, 1) + offset * 86_400_000).toISOString().slice(0, 10)

/** Round half away from zero (EN 16931 amounts have 2 decimals; we compute in cents). */
const roundDiv = (num: number, den: number) => Math.sign(num) * Math.round(Math.abs(num) / den)

export const XRECHNUNG_ID = "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0"

export const build = (spec: InvoiceSpec, specificationId: string = XRECHNUNG_ID): Invoice => {
  const cats = CATEGORIES[spec.scenario]!
  const rateOf = (c: VatCategory) => (c === "S" ? Number(spec.standardRate) : 0)
  const pick = (i: number) => cats[i % cats.length]!
  const needsVatIds = spec.scenario === "reverse-charge" || spec.scenario === "intra-community"
  const party = (p: PartySpec, role: "seller" | "buyer"): Party => {
    // Validity constraints: VAT ids where the scenario requires them; none for "not-subject" sellers.
    const vat = spec.scenario === "not-subject" ? false : p.hasVatId || needsVatIds || (role === "seller" && (spec.scenario === "export" || !p.hasTaxNumber))
    const country = spec.scenario === "intra-community" && role === "buyer" && p.country === spec.seller.country ? (p.country === "DE" ? "AT" : "DE") : p.country
    return {
      ...p,
      country,
      ...(vat ? { vatId: `${country}123456789` } : {}),
      ...(p.hasTaxNumber || (role === "seller" && spec.scenario === "not-subject") ? { taxNumber: "201/113/40209" } : {}),
      ...(p.hasLegalId || (role === "seller" && !vat) ? { legalId: "HRB 12345" } : {}),
      endpoint: { scheme: p.endpointScheme, id: p.endpointScheme === "EM" ? p.contact.email : "DE123456789" },
    }
  }
  const lines: Line[] = spec.lines.map((l, i) => {
    const category = pick(l.categoryPick)
    const base = Number(l.baseQuantity)
    const gross = roundDiv(l.quantity * l.price, base)
    const net = gross - (l.allowance?.amount ?? 0) + (l.charge?.amount ?? 0)
    return {
      id: String(i + 1),
      quantity: l.quantity,
      unitCode: l.unitCode,
      price: l.price,
      baseQuantity: base,
      name: l.name,
      category,
      rate: rateOf(category),
      ...(l.allowance ? { allowance: l.allowance } : {}),
      ...(l.charge ? { charge: l.charge } : {}),
      net,
      ...(l.hasPeriod ? { period: { start: day(spec.issueDay - 30), end: day(spec.issueDay - 1) } } : {}),
    }
  })
  const docAC: DocAllowanceCharge[] = spec.docAllowancesCharges.map((d) => {
    const category = pick(d.categoryPick)
    return {
      charge: d.charge,
      amount: d.amount,
      category,
      rate: rateOf(category),
      reasonCode: d.charge ? (["FC", "ABL"].includes(d.reasonCode) ? d.reasonCode : "FC") : ["95", "100"].includes(d.reasonCode) ? d.reasonCode : "95",
      reason: d.charge ? "Zuschlag" : "Nachlass",
    }
  })
  // VAT breakdown per (category, rate).
  const groups = new Map<string, { category: VatCategory; rate: number; taxable: number }>()
  const add = (category: VatCategory, rate: number, amount: number) => {
    const k = `${category}|${rate}`
    const g = groups.get(k) ?? { category, rate, taxable: 0 }
    g.taxable += amount
    groups.set(k, g)
  }
  for (const l of lines) add(l.category, l.rate, l.net)
  for (const d of docAC) add(d.category, d.rate, d.charge ? d.amount : -d.amount)
  const vat: VatBreakdown[] = [...groups.values()].map((g) => ({
    ...g,
    tax: roundDiv(g.taxable * g.rate, 100),
    ...(EXEMPTION[g.category] ? { exemptionReason: EXEMPTION[g.category]!.reason, exemptionCode: EXEMPTION[g.category]!.code } : {}),
  }))
  const lineTotal = lines.reduce((s, l) => s + l.net, 0)
  const allowances = docAC.filter((d) => !d.charge).reduce((s, d) => s + d.amount, 0)
  const charges = docAC.filter((d) => d.charge).reduce((s, d) => s + d.amount, 0)
  const taxExclusive = lineTotal - allowances + charges
  const tax = vat.reduce((s, v) => s + v.tax, 0)
  const taxInclusive = taxExclusive + tax
  const prepaid = roundDiv(taxInclusive * Number(spec.prepaidPermille), 1000)
  const seller = party(spec.seller, "seller")
  const buyer = party(spec.buyer, "buyer")
  const needsDelivery = spec.scenario === "intra-community"
  const issueDate = day(spec.issueDay)
  return {
    specificationId,
    number: spec.number,
    issueDate,
    dueDate: day(spec.issueDay + spec.dueDays),
    typeCode: spec.typeCode,
    currency: spec.currency,
    buyerReference: spec.buyerReference,
    ...(spec.hasNote ? { note: "Vielen Dank für Ihren Auftrag." } : {}),
    ...(spec.hasOrderReference ? { orderReference: "PO-4711" } : {}),
    ...(spec.hasPrecedingInvoice || spec.typeCode === "384" ? { precedingInvoice: { id: "RE-2024-0815", date: day(spec.issueDay - 40) } } : {}),
    seller,
    buyer,
    ...(spec.hasDeliveryDate || needsDelivery
      ? { delivery: { ...(spec.hasDeliveryDate || needsDelivery ? { date: day(spec.issueDay - 2) } : {}), country: buyer.country, city: buyer.city, postcode: buyer.postcode, street: buyer.street } }
      : {}),
    ...(spec.hasInvoicePeriod ? { period: { start: day(spec.issueDay - 30), end: day(spec.issueDay - 1) } } : {}),
    paymentMeans: { code: spec.paymentMeans, iban: spec.iban },
    ...(spec.hasPaymentTerms || taxInclusive - prepaid > 0 ? { paymentTerms: "Zahlbar innerhalb von 14 Tagen ohne Abzug." } : {}),
    lines,
    docAllowancesCharges: docAC,
    vat,
    totals: { lineTotal, allowances, charges, taxExclusive, tax, taxInclusive, prepaid, payable: taxInclusive - prepaid },
  }
}

export const amount = (cents: number) => {
  const neg = cents < 0
  const a = Math.abs(cents)
  return `${neg ? "-" : ""}${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}`
}

/** SEPA creditor identifier (BT-90) used for direct debit. */
export const CREDITOR_ID = "DE98ZZZ09999999999"
