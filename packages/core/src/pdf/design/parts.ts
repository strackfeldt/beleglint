// Blocks that the layouts share.
import type { InvoiceView, LineView, Pairs, Section } from "../view.ts"
import { type Block, row, space, stack, text, type TextLook } from "./blocks.ts"
import type { Engine } from "./engine.ts"

/** Labels and values share a baseline, so they have the same distance of lines. */
const LEADING = 12.6

export const pair = ([label, value]: Pairs[number], width: number, gap: number, size = 9): Block =>
  row(gap, { width, again: true, block: text(label, { size, ink: "muted", leading: LEADING }) }, { block: text(value, { size, leading: LEADING }) })

/** How wide the labels of the facts have to be so that none of their words breaks. */
export const factLabel = (engine: Engine, list: Pairs, width: number, size: number): number =>
  Math.min(width / 2, Math.max(width * 0.38, longest(list.flatMap(([s]) => s.split(" ")).map((s) => engine.width(s, size) + 1))))

/** The buyer pays the seller, as usual, and not the other way round as for credit notes, or someone else. Nobody needs to be told then. */
export const isOwedToSeller = (v: InvoiceView): boolean => v.owed === v.labels.owed.buyer(undefined, false)

export const lineTable = (v: InvoiceView, size: number, gap: number): Block => {
  const t = v.labels
  const cell = (s: string, look: TextLook = {}) => [{ text: s, ...look }]
  const cells = (l: LineView) => [cell(l.position, { ink: "muted" }), [{ text: l.name, bold: true }, ...l.details.map((d) => ({ text: d, size: size - 1, ink: "muted" as const }))], cell(l.quantity), cell(l.price), cell(l.vat), cell(l.amount)]
  return {
    type: "table",
    gap,
    padding: 4.5,
    look: { size },
    headLook: { size: 8, ink: "muted" },
    rule: "accentText",
    columns: [
      { head: t.position, max: 48 },
      { head: t.description },
      { head: t.quantity, max: 90, align: "right" },
      { head: t.price, max: 84, align: "right" },
      { head: t.vat, max: 56, align: "right" },
      { head: `${t.amount}${v.currency ? ` ${v.currency}` : ""}`, max: 96, align: "right" },
    ],
    rows: v.lines.map(cells),
  }
}

export const vatTable = (v: InvoiceView): Block => {
  const t = v.labels
  const reasons = v.vat.some((g) => g.reason)
  return {
    type: "table",
    gap: 10,
    padding: 3,
    look: { size: 9 },
    headLook: { size: 8, ink: "muted" },
    rule: "line",
    columns: [
      { head: t.rate, max: 50 },
      { head: t.taxable, max: 110, align: "right" },
      { head: t.tax, max: 100, align: "right" },
      ...(reasons ? [{ head: t.reason }] : []),
    ],
    rows: v.vat.map((g) => [g.rate, g.taxable, g.tax, ...(reasons ? [g.reason] : [])].map((s) => [{ text: s }])),
  }
}

const longest = (list: ReadonlyArray<number>) => list.reduce((a, b) => Math.max(a, b), 0)
/** Between the totals and what stands beside them. */
const BESIDE = 20

/**
 * On the right. `width` is what they get if their texts fit in there on one line. What the VAT consists of stands
 * beside them as `vat` if it is short; `isVatShown` tells.
 */
export const totals = (engine: Engine, v: InvoiceView, full: number, width: number, size: number, vat: Block): { readonly block: Block; readonly isVatShown: boolean } => {
  const labels = [...v.totals.map(([label]) => label), ...v.adjustments.flatMap(([label, details]) => [label, details])]
  const amounts = Math.min(190, longest([engine.width(v.payable[1], size, true), ...v.totals.map(([, s]) => engine.width(s, 9)), ...v.adjustments.map(([, , s]) => engine.width(s, 9))]) + 1)
  const needed = longest([engine.width(v.payable[0], size, true), ...labels.map((s) => engine.width(s, 9))]) + 12 + amounts
  const own = needed <= width ? width : Math.min(Math.max(needed, width), full * 0.66)
  const line = (label: Block, value: Block): Block => row(12, { block: label }, { width: amounts, block: value })
  const plain = ([label, value]: Pairs[number]) => line(text(label), text(value, { align: "right" }))
  const [first, ...rest] = v.totals
  // The amount to pay stays on one page with the sums it follows from, and with everything else if there is space.
  const block = stack(
    [
      ...(first ? [plain(first)] : []),
      ...v.adjustments.map(([label, details, amount]) => line(stack([text(label), text(details, { size: 8, ink: "muted" })]), text(amount, { align: "right" }))),
      stack(
        [
          ...rest.map(plain),
          space(5),
          { type: "rule", ink: "accentText", thickness: 0.9 },
          space(5),
          line(text(v.payable[0], { size, bold: true }), text(v.payable[1], { size, bold: true, align: "right", whole: true })),
          ...(v.owed && !isOwedToSeller(v) ? [space(2), text(v.owed, { size: 7.5, ink: "muted" })] : []),
        ],
        { keep: true },
      ),
    ],
    { keep: true },
  )
  // As wide as its amounts, with the rate and the space between them.
  const vatWidth = longest(v.vat.map((g) => engine.width(g.rate, 9))) + Math.max(70, longest(v.vat.map((g) => engine.width(g.taxable, 9)))) + Math.max(70, longest(v.vat.map((g) => engine.width(g.tax, 9)))) + 24
  const isVatShown = v.vat.length > 0 && v.vat.length <= 5 && !v.vat.some((g) => g.reason) && vatWidth <= full - own - BESIDE
  return { isVatShown, block: row(BESIDE, { block: isVatShown ? vat : space(0) }, { width: own, block }) }
}

/** Pairs of a section. Those that belong together stay on one page, and the payee is repeated with its accounts. */
export const pairs = (engine: Engine, { groups, payee }: Section, width: number, gap: number): Block => {
  // Labels stay on one line if they leave enough space for the values.
  const label = Math.min(width * 0.45, Math.max(width * 0.3, ...groups.flat().slice(0, 200).map(([s]) => engine.width(s, 9) + 1)))
  const several = groups.filter((g) => g.length > 1).length > 1
  const blocks = groups.map((g, i) => stack([...(i && several && (g.length > 1 || groups[i - 1]!.length > 1) ? [space(5)] : []), ...g.map((p) => pair(p, label, gap))], g.length > 1 ? { keep: true } : {}))
  if (!payee) return stack(blocks)
  const { pair: named } = payee
  // The beginning of a very long name is enough. All of it would leave no space for what follows.
  const short = [named[0], engine.beginning(named[1], width - label - gap, 9)] as const
  return stack([stack(blocks.slice(0, payee.groups), { again: pair(short, label, gap) }), ...blocks.slice(payee.groups)])
}
