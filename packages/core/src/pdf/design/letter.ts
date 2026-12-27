// A German business letter by DIN 5008, form B. The address stands where a window envelope shows it: the field begins
// 45 mm from the top and 20 mm from the left and is 85 mm wide and 45 mm high. Its first 17.7 mm hold the sender in
// small type, the 27.3 mm below the address, 5 mm further in. Beside it, 125 mm from the left and 50 mm from the top,
// are the facts of the invoice. That line at 125 mm also carries the logo and the totals.
import type { InvoiceView } from "../view.ts"
import type { Words } from "../words.ts"
import { type Block, type Layout, mm, row, space, stack, text } from "./blocks.ts"
import { type Engine, shareOut } from "./engine.ts"
import { factLabel, isOwedToSeller, lineTable, pair, pairs, totals, vatTable } from "./parts.ts"
import type { Design } from "./settings.ts"

const LEFT = mm(25)
const TOP = mm(14)
/** Where the field for the address begins. */
const WINDOW = mm(45)
const WIDTH = mm(165)
/** From the left margin to 125 mm. */
const AXIS = mm(100)
const ADDRESS = mm(80)
const ADDRESS_TOP = mm(62.7)
const FACTS = WIDTH - AXIS

export const letter = (v: InvoiceView, { logo, footerText }: Design, engine: Engine, words: Words): Layout => {
  const t = v.labels
  const { name } = v.seller

  // --- Letterhead ----------------------------------------------------------------------------------
  // A long name gets smaller type, and is cut if even that is too high: nothing may move the address out of the window.
  // All of it stands in the footer, or below among the details of the seller.
  const nameSize = (logo ? [11, 9] : [18, 14, 11, 9]).find((size) => engine.height(text(name, { size, bold: true }), ADDRESS) <= mm(25)) ?? 8
  const head = row(AXIS - ADDRESS, { width: ADDRESS, block: text(engine.beginning(name, ADDRESS, nameSize, { lines: Math.floor((WINDOW - TOP) / (nameSize * 1.25)), bold: true }), { size: nameSize, bold: true, leading: nameSize * 1.25, ...(logo ? {} : { ink: "accentText" as const }) }) }, { block: logo ? { type: "logo", width: FACTS, height: mm(24) } : space(0) })

  // --- Address -------------------------------------------------------------------------------------
  const lines = [{ s: v.buyer.name, bold: true }, ...v.buyer.address.map((s) => ({ s, bold: false }))]
  const count = (size: number) => lines.reduce((sum, { s, bold }) => sum + (s ? words.wrap(s, ADDRESS, { size, bold }).length : 0), 0)
  // Six lines fit below the sender, and eight if they begin higher. More need smaller type. Thirteen or more leave the window.
  const [size, leading] = count(10) <= 8 ? [10, 12.9] : count(8) <= 10 ? [8, 10.6] : [7, 8.6]
  const above = Math.max(0, Math.min(mm(12.7) - 3, count(size) * leading - mm(27.3)))
  const address = stack([
    space(ADDRESS_TOP - above - 12.8 - WINDOW),
    text([name, ...v.seller.address].filter(Boolean).join(", "), { size: 7, ink: "muted", cut: true }),
    space(3),
    ...lines.map(({ s, bold }) => text(s, { size, leading, bold })),
  ])
  const facts = stack([space(mm(5)), ...v.summary.map((p) => pair(p, factLabel(engine, v.summary, FACTS, 8.5), mm(3), 8.5))])

  // --- Footer --------------------------------------------------------------------------------------
  const seller = v.sections.find((s) => s.title === t.seller)
  const payment = v.sections.find((s) => s.title === t.payment)
  // The first group is the name and the address, if there are any.
  const details = seller?.groups.slice(name || v.seller.address.length ? 1 : 0).flat() ?? []
  const isContact = (label: string) => [t.contact, t.phone, t.email, t.electronicAddress].includes(label)
  const small = (list: ReadonlyArray<string>) => stack(list.map((s) => text(s, { size: 7, leading: 9.6, ink: "muted" })))
  const labelled = (list: typeof details) => small(list.map(([label, value]) => `${label}: ${value.replaceAll("\n", ", ")}`))
  // The account of someone else, such as the buyer who gets money back, does not belong in the letterhead.
  const account = payment && isOwedToSeller(v) ? payment.groups[0]!.filter(([label]) => ["IBAN", "BIC", t.accountName, t.account].includes(label)) : []
  const footerColumns = [small([name, ...v.seller.address]), labelled(details.filter(([label]) => isContact(label))), labelled(details.filter(([label]) => !isContact(label))), labelled(account)]
  /** Each as wide as its texts, with the same space between them. */
  const spread = (all: ReadonlyArray<Block>): Block => {
    const columns = all.filter((b) => b.type === "stack" && b.blocks.length)
    const natural = columns.map((b) => (b.type === "stack" ? Math.max(...b.blocks.map((c) => (c.type === "text" ? engine.width(c.text, 7) + 1 : 0))) : 0))
    const widths = shareOut(natural, WIDTH - 12 * (columns.length - 1))
    const between = columns.length > 1 ? (WIDTH - widths.reduce((a, b) => a + b, 0)) / (columns.length - 1) : 0
    return row(between, ...columns.map((block, i) => ({ block, width: widths[i]! })))
  }
  const footer = (list: ReadonlyArray<Block>): Block => stack([{ type: "rule", ink: "accentText", thickness: 0.9 }, space(6), spread(list), space(5), row(12, { block: text(footerText, { size: 7, leading: 10.5, ink: "muted" }) }, { width: 90, block: { type: "pageNumber", size: 7.5, ink: "muted", align: "right" } })])
  const isLow = (list: ReadonlyArray<Block>) => engine.height(footer(list), WIDTH) <= mm(45)
  // Too much for the footer stays in the text, in full.
  const fits = isLow(footerColumns)
  const inFooter = [footerColumns, footerColumns.slice(0, 1)].find(isLow) ?? []
  const sections = v.sections.filter((s) => !(fits && s === seller))

  // --- Text ----------------------------------------------------------------------------------------
  const titled = (title: string, block: Block): Block => stack([space(13), row(mm(5), { width: mm(35), again: true, block: text(title, { bold: true, leading: 12.6 }) }, { block })])
  const sums = totals(engine, v, WIDTH, FACTS, 11, stack([text(t.vatBreakdown, { bold: true }), space(3), vatTable(v)]))
  const body = stack([
    head,
    { type: "from", y: WINDOW },
    row(AXIS - ADDRESS, { width: ADDRESS, block: address }, { block: facts }),
    space(mm(8.46)),
    { type: "from", y: mm(98.46) },
    text(v.title, { size: 14, bold: true }),
    space(8),
    ...v.notes.flatMap((s) => [text(s, { size: 9.5, leading: 13.6 }), space(6)]),
    space(8),
    ...(v.lines.length ? [lineTable(v, 9, 8)] : []),
    space(8),
    sums.block,
    space(4),
    ...(v.vat.length && !sums.isVatShown ? [titled(t.vatBreakdown, vatTable(v))] : []),
    ...sections.map((s) => titled(s.title, pairs(engine, s, mm(125), mm(4)))),
  ])

  const mark = (y: number, length: number) => ({ on: "first", x: mm(5), width: mm(length), top: mm(y), block: { type: "rule", ink: "muted", thickness: 0.4 } }) as const
  // The number first: a long name is cut.
  const pageLine = row(12, { block: text([v.title, name].filter(Boolean).join(", "), { size: 7.5, ink: "muted", cut: true }) }, { width: 90, block: { type: "pageNumber", size: 7.5, ink: "muted", align: "right" } })
  return {
    left: LEFT,
    width: WIDTH,
    top: TOP,
    nextTop: mm(20),
    bottom: mm(280),
    body,
    fixed: [
      mark(105, 4),
      mark(148.5, 6),
      mark(210, 4),
      { on: "first", x: LEFT, width: WIDTH, bottom: mm(287), block: footer(inFooter) },
      { on: "next", x: LEFT, width: WIDTH, bottom: mm(287), block: pageLine },
    ],
  }
}
