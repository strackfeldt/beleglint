// EN 16931 arithmetic. Lines and adjustments are rounded to cents, sums add the rounded amounts, and
// VAT is rounded once for each breakdown entry (BR-CO-10 to BR-CO-17).
import { type Issues, lineId, type Path, vatEntries } from "./check.ts"
import { cents, exact, formatCents, fromCents, normalise } from "./decimal.ts"
import { discountCents } from "./discounts.ts"
import type { Adjustment, CoreInvoiceInput, InvoiceTotals, Vat } from "./types.ts"

const HUNDRED = { units: 100n, scale: 0 }

/** Legal wording is up to the caller; these are the usual German texts. */
const DEFAULT_EXEMPTIONS: Partial<Record<Vat["category"], { readonly reason: string; readonly code: string }>> = {
  AE: { reason: "Steuerschuldnerschaft des Leistungsempfängers", code: "VATEX-EU-AE" },
  K: { reason: "Steuerfreie innergemeinschaftliche Lieferung", code: "VATEX-EU-IC" },
  G: { reason: "Steuerfreie Ausfuhrlieferung", code: "VATEX-EU-G" },
  O: { reason: "Nicht steuerbare Leistung", code: "VATEX-EU-O" },
}

export const rateOf = (vat: Vat): string => ("rate" in vat && vat.rate !== undefined ? normalise(vat.rate) : "0")

export const adjustmentCents = (a: Adjustment): bigint => ("amount" in a && a.amount !== undefined ? cents(exact(a.amount)) : percentOf(a as Extract<Adjustment, { percent: unknown }>))
const percentOf = (a: Extract<Adjustment, { percent: unknown }>) => cents(exact(a.baseAmount), exact(a.percent), HUNDRED)

const sum = (values: ReadonlyArray<bigint>) => values.reduce((a, b) => a + b, 0n)
const sumOf = (adjustments: ReadonlyArray<Adjustment> | undefined) => sum((adjustments ?? []).map(adjustmentCents))

/** A breakdown entry (BG-23) with the fields its parts came from. */
export interface VatGroup {
  readonly category: Vat["category"]
  readonly rate: string
  readonly taxable: bigint
  readonly tax: bigint
  readonly path: Path
  readonly reason?: { readonly text: string; readonly path?: Path }
  readonly code?: { readonly text: string; readonly path?: Path }
}

const groupVat = (invoice: CoreInvoiceInput, lineNets: ReadonlyArray<bigint>, issues: Issues): VatGroup[] => {
  const amounts = [...lineNets, ...(invoice.allowances ?? []).map((a) => -adjustmentCents(a)), ...(invoice.charges ?? []).map(adjustmentCents)]
  const groups = new Map<string, Array<{ vat: Vat; path: Path; amount: bigint }>>()
  vatEntries(invoice).forEach((entry, i) => {
    const key = `${entry.vat.category} ${rateOf(entry.vat)}`
    groups.set(key, [...(groups.get(key) ?? []), { ...entry, amount: amounts[i]! }])
  })
  return [...groups.values()].map((entries) => {
    const { vat, path } = entries[0]!
    const rate = rateOf(vat)
    const taxable = sum(entries.map((e) => e.amount))
    const defaults = DEFAULT_EXEMPTIONS[vat.category]
    // The breakdown has one entry for each category and rate, so there is room for one reason.
    const only = (field: "exemptionReason" | "exemptionCode") => {
      const given = entries.flatMap((e) => (field in e.vat ? [{ text: (e.vat as { [field]?: string })[field], path: [...e.path, field] }] : [])).filter((g): g is { text: string; path: Path & (string | number)[] } => g.text !== undefined)
      const other = given.find((g) => g.text !== given[0]!.text)
      if (other) issues.add(other.path, `Differs from "${given[0]!.text}". An invoice holds one ${field === "exemptionReason" ? "exemption reason" : "exemption code"} for each VAT category; combine them.`)
      return given[0]
    }
    const reason = only("exemptionReason") ?? (defaults && { text: defaults.reason })
    const code = only("exemptionCode") ?? (defaults && { text: defaults.code })
    return { category: vat.category, rate, taxable, tax: cents(fromCents(taxable), exact(rate), HUNDRED), path, ...(reason ? { reason } : {}), ...(code ? { code } : {}) }
  })
}

export interface Calculated {
  readonly lineNets: ReadonlyArray<bigint>
  readonly groups: ReadonlyArray<VatGroup>
  readonly totals: InvoiceTotals
}

/** `invoice` must have passed the input checks. */
export const calculate = (invoice: CoreInvoiceInput, issues: Issues): Calculated => {
  const lineNets = invoice.lines.map((l) => cents(exact(l.quantity), exact(l.unitPrice), exact(l.priceBaseQuantity ?? 1)) - sumOf(l.allowances) + sumOf(l.charges))
  const groups = groupVat(invoice, lineNets, issues)
  const lineTotal = sum(lineNets)
  const allowances = sumOf(invoice.allowances)
  const charges = sumOf(invoice.charges)
  const net = lineTotal - allowances + charges
  const vat = sum(groups.map((g) => g.tax))
  const gross = net + vat
  // Split payment: the buyer pays this VAT to the tax office. EN 16931 states it as already paid.
  const split = sum(groups.filter((g) => g.category === "B").map((g) => g.tax))
  const prepaid = cents(exact(invoice.prepaidAmount ?? 0)) + split
  const rounding = cents(exact(invoice.roundingAmount ?? 0))
  const due = gross - prepaid + rounding

  const calculated = { net, vat, gross, due }
  const explain = groups.map((g) => `${g.category} ${g.rate} % of ${formatCents(g.taxable)} = ${formatCents(g.tax)}`).join(", ")
  for (const key of ["net", "vat", "gross", "due"] as const) {
    const expected = invoice.expectedTotals?.[key]
    if (expected === undefined || cents(exact(expected)) === calculated[key]) continue
    issues.add(["expectedTotals", key], `Expected ${formatCents(cents(exact(expected)))}, but the invoice adds up to ${formatCents(calculated[key])}${key === "vat" ? ` (${explain})` : ""}.`, undefined, "totals")
  }

  invoice.paymentDiscounts?.forEach((d, i) => {
    const discount = discountCents(d, formatCents(due))!
    if (d.amount !== undefined && cents(exact(d.amount)) !== discount)
      issues.add(["paymentDiscounts", i, "amount"], `${normalise(d.percent)} % of ${formatCents(cents(exact(d.baseAmount ?? formatCents(due))))} is ${formatCents(discount)}, got ${d.amount}.`)
  })

  if (invoice.taxCurrency) {
    const converted = cents(exact(invoice.taxCurrency.vat))
    if (converted * vat < 0n) issues.add(["taxCurrency", "vat"], `Must have the same sign as the VAT total of the invoice, ${formatCents(vat)}.`, "PEPPOL-EN16931-R055")
  }

  return {
    lineNets,
    groups,
    totals: {
      lines: invoice.lines.map((l, i) => ({ id: lineId(l, i), net: formatCents(lineNets[i]!) })),
      vatBreakdown: groups.map((g) => ({
        category: g.category,
        rate: g.rate,
        taxable: formatCents(g.taxable),
        tax: formatCents(g.tax),
        ...(g.reason ? { exemptionReason: g.reason.text } : {}),
        ...(g.code ? { exemptionCode: g.code.text } : {}),
      })),
      lineTotal: formatCents(lineTotal),
      allowances: formatCents(allowances),
      charges: formatCents(charges),
      net: formatCents(net),
      vat: formatCents(vat),
      gross: formatCents(gross),
      prepaid: formatCents(prepaid),
      rounding: formatCents(rounding),
      due: formatCents(due),
    },
  }
}
