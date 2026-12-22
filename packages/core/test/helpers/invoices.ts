// Inputs for createInvoice: a minimal invoice, invoices that together use every field, and random
// ones. The conformance harness also uses the random ones, to compare them with KoSIT.
import type { Adjustment, InvoiceInput, Line, Vat } from "../../src/create.ts"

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
  currency: "EUR",
  buyerReference: "04011000-12345-34",
  dueDate: "2027-01-05",
  paymentTerms: "#SKONTO#TAGE=7#PROZENT=2.00#\n",
  notes: ["Erste Bemerkung", "Zweite Bemerkung: a < b & c"],
  orderReference: "PO-1",
  contractReference: "V-2026-1",
  projectReference: "P-7",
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
  delivery: { date: "2026-12-18", name: "Lager Nord", address: { line1: "Hafen 1", line2: "Halle 2", line3: "Tor 3", postalCode: "20457", city: "Hamburg", subdivision: "HH", country: "DE" } },
  period: { start: "2026-12-01", end: "2026-12-31" },
  payment: { method: "transfer", code: "30", iban: "DE02120300000000202051", bic: "BYLADEM1001", accountName: "Muster GmbH", reference: "RE-2026-0043" },
  lines: [
    {
      id: "A1",
      name: "Schrauben",
      description: "M4, verzinkt",
      quantity: "2500",
      unit: "C62",
      unitPrice: "3.4567",
      priceBaseQuantity: 100,
      vat: { category: "S", rate: "19.00" },
      allowances: [{ reason: "Mengenrabatt", reasonCode: "95", percent: "7.5", baseAmount: "86.42" }, { reason: "Treuerabatt", amount: "1.00" }],
      charges: [{ reason: "Verpackung", reasonCode: "PC", amount: 2.5 }],
      period: { start: "2026-12-01", end: "2026-12-15" },
      note: "Teillieferung",
      sellerItemId: "S-1",
      buyerItemId: "B-1",
      orderLineId: "10",
    },
    { name: "Bücher", quantity: 3, unit: "C62", unitPrice: "9.99", vat: { category: "S", rate: 7 } },
    { name: "Versicherung", quantity: 1, unit: "C62", unitPrice: 12, vat: { category: "E", exemptionReason: "Steuerfrei nach § 4 Nr. 10 UStG", exemptionCode: "VATEX-EU-132" } },
  ],
  allowances: [{ reason: "Rabatt", reasonCode: "95", percent: 5, baseAmount: "100.00", vat: { category: "S", rate: 19 } }],
  charges: [{ reason: "Fracht", reasonCode: "FC", amount: "4.90", vat: { category: "S", rate: 19 } }],
  prepaidAmount: "50.00",
  roundingAmount: "0.01",
  attachments: [{ id: "ANLAGE-1", description: "Stundenzettel", filename: "stunden <1>.csv", mimeType: "text/csv", content: new TextEncoder().encode("Tag;Stunden\n1;8\n") }],
}

export const directDebit: InvoiceInput = { ...minimal, payment: { method: "sepa-direct-debit", mandateId: "M-1", creditorId: "DE98ZZZ09999999999", debtorIban: "DE02120300000000202051", reference: "R-1" } }
export const cash: InvoiceInput = { ...minimal, payment: { method: "other", code: "10", text: "Bar bezahlt", reference: "Kasse 3" } }

// ---------------------------------------------------------------------------------------------

/** mulberry32 */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Correct invoices of every kind createInvoice supports. The same seed gives the same invoice. */
export const randomInvoice = (seed: number): InvoiceInput => {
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

  // K, G and O put conditions on the whole invoice, so they are decided first.
  const kind = pick(["domestic", "domestic", "domestic", "domestic", "AE", "K", "G", "O"] as const)
  const vat = (): Vat => {
    if (kind !== "domestic") return { category: kind, ...(kind === "AE" ? { exemptionReason: "Reverse charge" } : {}) }
    return pick<() => Vat>([
      () => ({ category: "S", rate: pick([19, "19.00", 7, "7.0", "5.5"]) }),
      () => ({ category: "S", rate: 19 }),
      () => ({ category: "Z" }),
      () => ({ category: "E", exemptionReason: "Steuerfrei nach § 4 UStG" }),
    ])()
  }
  const adjustment = (): Adjustment => ({
    reason: word(),
    ...(chance(0.5) ? { amount: decimal(50, 2) } : { percent: decimal(30, int(0, 3)), baseAmount: decimal(900, 2) }),
  })
  const adjustments = () => several(0.3, adjustment)
  const taxed = () => several(0.3, () => ({ ...adjustment(), vat: vat() }))
  const optional = <T extends object>(value: { [K in keyof T]: T[K] | undefined }) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as { [K in keyof T]?: T[K] }

  const line = (_: unknown, i: number): Line => ({
    name: word(),
    quantity: `${chance(0.15) ? "-" : ""}${decimal(500, int(0, 4))}`,
    unit: pick(["C62", "HUR", "KGM", "DAY"]),
    unitPrice: decimal(200, int(0, 6)),
    vat: vat(),
    ...optional<Omit<Line, "name" | "quantity" | "unit" | "unitPrice" | "vat">>({
      id: some(0.3, () => `P-${i}`),
      description: some(0.3, word),
      priceBaseQuantity: some(0.3, () => pick([3, 7, 10, 100, "1000", "0.5"])),
      allowances: adjustments(),
      charges: adjustments(),
      period: some(0.2, () => ({ start: "2026-12-05", end: "2026-12-10" })),
      note: some(0.2, word),
      sellerItemId: some(0.2, () => "S-1"),
      buyerItemId: some(0.2, () => "B-1"),
      orderLineId: some(0.2, () => "10"),
    }),
  })

  const { vatId, ...sellerWithoutVat } = full.seller
  const { vatId: buyerVatId, ...buyerWithoutVat } = full.buyer
  const parties =
    kind === "O"
      ? { seller: sellerWithoutVat, buyer: buyerWithoutVat }
      : kind === "domestic" && chance(0.5)
        ? { seller: minimal.seller, buyer: minimal.buyer }
        : { seller: { ...sellerWithoutVat, vatId: vatId! }, buyer: { ...buyerWithoutVat, vatId: kind === "domestic" ? buyerVatId! : "FR12345678901" } }
  return {
    number: `T-${seed}`,
    issueDate: "2026-12-22",
    typeCode: pick(["380", "380", "381", "384", "326", "389", "875"] as const),
    buyerReference: "04011000-12345-34",
    ...parties,
    payment: pick([minimal.payment, full.payment, directDebit.payment, cash.payment]),
    delivery: full.delivery!,
    lines: Array.from({ length: int(1, 6) }, line),
    ...optional<Pick<InvoiceInput, "currency" | "dueDate" | "paymentTerms" | "notes" | "orderReference" | "contractReference" | "projectReference" | "precedingInvoices" | "period" | "allowances" | "charges" | "prepaidAmount" | "roundingAmount" | "attachments">>({
      currency: some(0.2, () => "USD"),
      dueDate: some(0.7, () => "2027-01-05"),
      paymentTerms: some(0.4, () => pick([full.paymentTerms!, "Zahlbar sofort", "Netto 14 Tage\r\nDanke"])),
      notes: several(0.3, word),
      orderReference: some(0.3, () => "PO-1"),
      contractReference: some(0.3, () => "V-1"),
      projectReference: some(0.3, () => "P-1"),
      precedingInvoices: some(0.4, () => [{ number: "RE-1", ...(chance(0.5) ? { issueDate: "2026-11-01" } : {}) }]),
      period: some(0.3, () => ({ start: "2026-12-01", end: "2026-12-31" })),
      allowances: taxed(),
      charges: taxed(),
      prepaidAmount: some(0.2, () => decimal(100, 2)),
      roundingAmount: some(0.1, () => pick(["0.02", "-0.03"])),
      attachments: some(0.2, () => full.attachments!),
    }),
  }
}
