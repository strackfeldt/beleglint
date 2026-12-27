// The logo on white, and below it a band of the accent colour from edge to edge: on its left what this is, on its
// right how much is due, and when.
import type { InvoiceView } from "../view.ts"
import { type Block, type Layout, mm, row, space, stack, text } from "./blocks.ts"
import type { Engine } from "./engine.ts"
import { factLabel, lineTable, pair, pairs, totals, vatTable } from "./parts.ts"
import type { Design } from "./settings.ts"

const LEFT = mm(18)
const WIDTH = mm(174)
const HALF = (WIDTH - mm(10)) / 2

export const banner = (v: InvoiceView, { logo, footerText }: Design, engine: Engine): Layout => {
  const t = v.labels
  const { name, address } = v.seller
  const nameSize = [18, 14, 11, 9].find((size) => engine.height(text(name, { size, bold: true }), HALF) <= mm(22)) ?? 8
  const named = text(name, { size: nameSize, bold: true, leading: nameSize * 1.25 })
  const small = { size: 8, leading: 11.2, ink: "muted", align: "right" } as const
  const head = row(
    mm(10),
    { width: HALF, block: logo ? { type: "logo", width: HALF, height: mm(20) } : named },
    { block: stack([...(logo ? [text(name, { ...small, bold: true, ink: "text" })] : []), ...address.map((s) => text(s, small))]) },
  )

  const due = v.summary.find(([label]) => label === t.due)
  const on = { ink: "onAccent" } as const
  const band: Block = {
    type: "band",
    ink: "accent",
    padding: mm(5.5),
    block: row(
      mm(8),
      { block: text(v.title, { ...on, size: 17, bold: true, leading: 27 }) },
      {
        width: mm(82),
        block: stack([
          text(v.payable[1], { ...on, size: 22, leading: 27, bold: true, align: "right", whole: true }),
          text(due ? `${v.payable[0]}, ${due[0].toLowerCase() === due[0] ? due[0] : due[0][0]!.toLowerCase() + due[0].slice(1)} ${due[1]}` : v.payable[0], { ...on, size: 9.5, align: "right" }),
        ]),
      },
    ),
  }

  // A few details of the buyer stand below the address.
  const buyer = v.sections.find((s) => s.title === t.buyerDetails)
  const few = buyer && buyer.groups.length <= 3 && buyer.groups.flat().every(([, value]) => value.length <= 100) ? buyer.groups.flat() : undefined
  // The name and address of the seller stand at the top already.
  const sections = v.sections.filter((s) => !(few && s === buyer)).flatMap((s) => (s.title !== t.seller || !(name || address.length) ? [s] : s.groups.length > 1 ? [{ ...s, groups: s.groups.slice(1) }] : []))
  const recipient = stack([text(v.recipient, { size: 8, ink: "muted" }), space(2), text(v.buyer.name, { size: 10, bold: true }), ...v.buyer.address.map((s) => text(s, { size: 10 })), ...(few ? [space(3), ...few.map(([label, value]) => text(`${label}: ${value}`, { size: 8, ink: "muted" }))] : [])])
  const titled = (title: string, block: Block): Block => stack([text(title, { size: 10, bold: true }), space(4), block], { heading: 2 })
  const sums = totals(engine, v, WIDTH, HALF, 11, titled(t.vatBreakdown, vatTable(v)))
  const body = stack([
    head,
    space(mm(8)),
    band,
    space(mm(8)),
    row(mm(10), { width: HALF, block: recipient }, { block: stack(v.summary.map((p) => pair(p, factLabel(engine, v.summary, HALF, 9), mm(3)))) }),
    space(mm(5)),
    ...v.notes.flatMap((s) => [text(s, { size: 9.5, leading: 13.6 }), space(6)]),
    space(5),
    ...(v.lines.length ? [lineTable(v, 9, 10)] : []),
    space(10),
    sums.block,
    space(mm(7)),
    {
      type: "pairwise",
      gap: mm(10),
      below: 18,
      max: 230,
      blocks: [
        ...(v.vat.length && !sums.isVatShown ? [{ block: titled(t.vatBreakdown, vatTable(v)), wide: true }] : []),
        ...sections.map((s) => ({ block: titled(s.title, pairs(engine, s, HALF, mm(3))) })),
      ],
    },
  ])
  // The number before the name: a long name is cut.
  const line = (footer: string): Block =>
    stack([...(footer ? [text(footer, { size: 7.5, ink: "muted" }), space(5)] : []), row(12, { block: text([v.title, name].filter(Boolean).join(", "), { size: 7.5, ink: "muted", cut: true }) }, { width: 90, block: { type: "pageNumber", size: 7.5, ink: "muted", align: "right" } })])
  return {
    left: LEFT,
    width: WIDTH,
    top: mm(13),
    nextTop: mm(20),
    bottom: mm(280),
    body,
    fixed: [
      { on: "next", x: LEFT, width: WIDTH, top: 0, block: { type: "band", ink: "accent", padding: mm(2), block: space(0) } },
      { on: "first", x: LEFT, width: WIDTH, bottom: mm(287), block: line(footerText) },
      { on: "next", x: LEFT, width: WIDTH, bottom: mm(287), block: line("") },
    ],
  }
}
