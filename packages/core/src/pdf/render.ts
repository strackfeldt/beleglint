// createInvoicePdf: a plain, readable A4 PDF from the invoice, with the invoice embedded.
import type { Input } from "../types.ts"
import { FIRST, dict, pdfName, PdfDocument, PdfRef, text } from "./document.ts"
import { finish, readInvoice } from "./embed.ts"
import { PdfInputError } from "./errors.ts"
import { decodeStream, type PdfValue } from "./extract.ts"
import { Budget } from "./limits.ts"
import { Typeface } from "./typeface.ts"
import type { CreatePdfOptions, InvoicePdf } from "./types.ts"
import { type InvoiceView, type LineView, type Pairs, type Section, viewOf } from "./view.ts"

export const createInvoicePdf = async (xml: Input, options: CreatePdfOptions): Promise<InvoicePdf> => {
  if (options?.language !== "de" && options?.language !== "en") throw new TypeError('createInvoicePdf needs the option language: "de" or "en".')
  const date = options.date ?? new Date()
  const invoice = await readInvoice(xml, options)
  const view = viewOf(invoice.doc, options.language)
  const fonts = await loadFonts(options.fonts)
  const canvas = new Canvas(fonts.regular, fonts.bold, view.amounts)
  draw(canvas, view)

  // The references of this small tree are filled in below.
  // What is drawn here is no input, so it may take any work to check.
  const doc = new PdfDocument(new Map(), dict({ Root: new PdfRef(FIRST, 0) }), undefined, Infinity)
  const root = dict({ Type: pdfName("Catalog"), Lang: text(options.language), ViewerPreferences: dict({ DisplayDocTitle: true }) })
  doc.add(root)
  const pages = dict({ Type: pdfName("Pages") })
  const parent = doc.add(pages)
  const contents = canvas.finish(view.title, view.labels.page)
  // Damage in a single glyph only shows now.
  const embed = (name: "regular" | "bold") => fonts[name].embed(doc).catch((e: unknown) => unusable(name, e))
  const resources = doc.add(dict({ Font: dict({ F1: await embed("regular"), F2: await embed("bold") }) }))
  const kids: PdfRef[] = []
  for (const content of contents)
    kids.push(doc.add(dict({ Type: pdfName("Page"), Parent: parent, MediaBox: [0, 0, WIDTH, HEIGHT], Resources: resources, Contents: await doc.addCompressed(new Map(), new TextEncoder().encode(content)) })))
  pages.set("Kids", kids)
  pages.set("Count", kids.length)
  root.set("Pages", parent)
  const now = `${date.toISOString().slice(0, 19)}Z`
  return finish(doc, invoice, { date }, { title: [view.seller.name, view.title].filter(Boolean).join(": "), author: view.seller.name, producer: "beleglint", creator: "beleglint", created: now })
}

const unusable = (name: string, e: unknown): never => {
  throw new TypeError(`fonts.${name.toLowerCase()} is not a TrueType font that can be embedded: ${(e as Error).message}`)
}

const loadFonts = async (own: CreatePdfOptions["fonts"]): Promise<{ regular: Typeface; bold: Typeface }> => {
  if (own) {
    const open = (bytes: Uint8Array, name: string) => {
      try {
        return new Typeface(bytes, name)
      } catch (e) {
        return unusable(name, e)
      }
    }
    return { regular: open(own.regular, "Regular"), bold: open(own.bold, "Bold") }
  }
  const { REGULAR, BOLD } = await import("./noto-sans.ts")
  const unpack = (base64: string) => decodeStream(dict({ Filter: pdfName("FlateDecode") }), Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)), (v) => v, new Budget(base64.length))
  const [regular, bold] = await Promise.all([unpack(REGULAR), unpack(BOLD)])
  return { regular: new Typeface(regular, "NotoSans-Regular"), bold: new Typeface(bold, "NotoSans-Bold") }
}

// ---------------------------------------------------------------------------------------------
// Drawing

const WIDTH = 595.28
const HEIGHT = 841.89
const LEFT = 62
const RIGHT = WIDTH - 50
const TOP = 56
const BOTTOM = HEIGHT - 62

interface Style {
  readonly size?: number
  readonly bold?: boolean
  readonly grey?: boolean
  readonly align?: "right"
  /** An amount with its currency: all of it stays on one line. */
  readonly whole?: boolean
}
interface Cell extends Style {
  readonly text: string
  readonly x: number
  readonly width: number
}
/** Each entry is a column: one cell, or several below each other. */
type Cells = ReadonlyArray<Cell | ReadonlyArray<Cell>>

/** Smaller amounts could not be read on paper. */
const MIN_SIZE = 5

const largest = (numbers: Iterable<number>) => {
  let max = 0
  for (const n of numbers) if (n > max) max = n
  return max
}

/** Scripts whose letters change with their neighbours or run from right to left. */
const COMPLEX = /[\u0590-\u08ff\u0900-\u0dff\u0f00-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufefe]/u

/** Pages with a position that moves down. y counts from the top. */
/** 10,000 lines take up around 500 pages, and with very many details a few thousand. */
const MAX_PAGES = 10_000
/** Of one text, which is taken apart as a whole. It fills more than 500 pages. */
const MAX_TEXT = 5_000_000

class Canvas {
  readonly regular: Typeface
  readonly bold: Typeface
  private readonly pages: string[][] = [[]]
  y = TOP
  /** Drawn again at the top of every page that a table continues on. */
  header: (() => void) | undefined

  /** Numbers that must not break, without a sign. */
  private readonly amounts: ReadonlySet<string>

  constructor(regular: Typeface, bold: Typeface, amounts: ReadonlySet<string>) {
    this.regular = regular
    this.bold = bold
    this.amounts = amounts
  }

  /** The amounts in a text, with a sign or bracket next to them. Other long numbers in it, such as in a description, may break. */
  amountsIn(text: string): string[] {
    return text.split(/\s+/).filter((word) => {
      let [from, to] = [0, word.length]
      while ("(−+".includes(word[from] ?? " ")) from++
      while (to > from && "%),.".includes(word[to - 1]!)) to--
      return this.amounts.has(word.slice(from, to))
    })
  }

  private readonly missing = new Set<string>()

  /** The text as the font can show it. */
  private clean(s: string): string {
    const out = s
      .normalize("NFC")
      .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufe00-\ufe0f]/g, "")
      .replace(/[\t\u2028\u2029]/g, " ")
      .replace(/[\0-\x09\x0b-\x1f\x7f-\x9f]/g, "")
    for (const c of out) if (c !== "\n" && (COMPLEX.test(c) || !this.regular.has(c.codePointAt(0)!) || !this.bold.has(c.codePointAt(0)!))) this.missing.add(c)
    return out
  }

  /** Lines that are at most `width` wide. */
  wrap(source: string, width: number, { size = 9, bold }: Style = {}): string[] {
    const font = bold ? this.bold : this.regular
    const lines: string[] = []
    for (const paragraph of this.clean(source.replace(/\r\n?/g, "\n")).split("\n")) {
      let line = ""
      // Chinese, Japanese and Korean break after every character.
      for (const word of paragraph.match(/[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]|[^\s\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]+|\s+/gu) ?? []) {
        if (font.width(line + word.trimEnd(), size) <= width) {
          line += word
          continue
        }
        if (line.trim()) lines.push(line.trimEnd())
        line = word.trimStart()
        if (font.width(line.trimEnd(), size) <= width) continue
        // A word that is longer than a line.
        const characters = Array.from(line)
        line = ""
        let used = 0
        for (const character of characters) {
          const more = font.width(character, size)
          if (line && used + more > width) {
            lines.push(line)
            line = ""
            used = 0
          }
          line += character
          used += more
        }
      }
      lines.push(line.trimEnd())
    }
    while (lines.length > 1 && !lines.at(-1)) lines.pop()
    return lines
  }

  /** The size at which no amount in the text is wider than `width`. */
  private fit({ text, width, size = 9, bold, whole }: Cell): number {
    const font = bold ? this.bold : this.regular
    let fitting = size
    for (const amount of whole ? [text] : this.amountsIn(text)) {
      const wide = font.width(amount, size)
      // Rounded down, as page content has two decimals.
      if (wide > width) fitting = Math.min(fitting, Math.floor(((size * width) / wide) * 100) / 100)
      if (fitting < MIN_SIZE) throw new PdfInputError("size", `An amount of the invoice has too many digits to be legible on one line: ${amount.length > 100 ? `${amount.slice(0, 100)}…` : amount}`)
    }
    return fitting
  }

  private op(s: string) {
    this.pages.at(-1)!.push(s)
  }

  /** One line of text with its baseline at y. */
  line(s: string, x: number, y: number, { size = 9, bold, grey, align }: Style = {}) {
    if (!s) return
    const font = bold ? this.bold : this.regular
    const at = align === "right" ? x - font.width(s, size) : x
    this.op(`BT ${grey ? "0.38" : "0"} g /${bold ? "F2" : "F1"} ${size} Tf ${at.toFixed(2)} ${(HEIGHT - y).toFixed(2)} Td ${font.encode(s)} Tj ET`)
  }

  rule(y: number, from = LEFT, to = RIGHT, grey = 0.8) {
    this.op(`${grey} G 0.6 w ${from.toFixed(2)} ${(HEIGHT - y).toFixed(2)} m ${to.toFixed(2)} ${(HEIGHT - y).toFixed(2)} l S`)
  }

  newPage() {
    if (this.pages.length >= MAX_PAGES) throw new PdfInputError("size", `The invoice would have more than ${MAX_PAGES.toLocaleString("en")} pages. Use embedInvoice with a PDF of your own.`)
    this.pages.push([])
    this.y = TOP
    this.header?.()
  }

  /** Start a new page unless this much space is left. */
  need(height: number) {
    if (this.y + height > BOTTOM) this.newPage()
  }

  /** The text, or as much of its beginning as fits. */
  private cut(s: string, width: number, size: number): string {
    if (this.regular.width(s, size) <= width) return s
    let out = ""
    let left = width - this.regular.width("…", size)
    for (const c of s) {
      left -= this.regular.width(c, size)
      if (left < 0) break
      out += c
    }
    return `${out}…`
  }

  private columns(cells: Cells) {
    return cells.map((column) =>
      (Array.isArray(column) ? (column as ReadonlyArray<Cell>) : [column as Cell]).flatMap((given) => {
        if (given.text === "") return []
        if (given.text.length > MAX_TEXT) throw new PdfInputError("size", `A text of the invoice has more than ${MAX_TEXT.toLocaleString("en")} characters. Use embedInvoice with a PDF of your own.`)
        const cell = { ...given, size: this.fit(given) }
        const leading = Math.round(cell.size * 1.4 * 100) / 100
        return this.wrap(cell.text, cell.width, cell).map((s) => ({ s, cell, leading }))
      }),
    )
  }

  /** The space that a row takes up. */
  height(cells: Cells): number {
    return Math.max(...this.columns(cells).map((c) => c.reduce((h, l) => h + l.leading, 0)))
  }

  /** Cells side by side. A row that does not fit on a page continues on the next one, `labelled` with its first cell again. */
  row(cells: Cells, keep = 3, labelled = false) {
    const columns = this.columns(cells)
    const heights = (from: ReadonlyArray<number>) => columns.map((c, i) => c.slice(from[i]).reduce((h, l) => h + l.leading, 0))
    let next = columns.map(() => 0)
    const all = Math.max(...heights(next))
    this.need(Math.min(all, keep * 12.6))
    for (;;) {
      let bottom = this.y
      next = columns.map((column, i) => {
        let y = this.y
        let k = next[i]!
        for (; k < column.length && y + column[k]!.leading <= BOTTOM; k++) {
          const { s, cell, leading } = column[k]!
          y += leading
          this.line(s, cell.align === "right" ? cell.x + cell.width : cell.x, y - leading * 0.28, cell)
        }
        bottom = Math.max(bottom, y)
        return k
      })
      this.y = bottom
      if (next.every((k, i) => k >= columns[i]!.length)) return
      this.newPage()
      if (labelled) next[0] = 0
    }
  }

  finish(title: string, pageOf: (page: number, count: number) => string): string[] {
    const count = this.pages.length
    const pages = this.pages.splice(0)
    // More than fits on a line, which `cut` finds out.
    const heading = this.clean(title).replace(/\s+/g, " ").slice(0, 1000)
    const out = pages.map((ops, i) => {
      this.pages.push(ops)
      this.rule(HEIGHT - 44)
      const style = { size: 7.5, grey: true, align: "right" } as const
      const page = ` · ${pageOf(i + 1, count)}`
      // A title that is too long is cut; the first page has it in full.
      const space = RIGHT - LEFT - this.regular.width(page, 7.5)
      this.line(`${this.cut(heading, space, 7.5)}${page}`, RIGHT, HEIGHT - 32, style)
      return ops.join("\n")
    })
    if (this.missing.size) {
      const list = [...this.missing].slice(0, 10).map((c) => `${c} (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")})`)
      const complex = [...this.missing].every((c) => COMPLEX.test(c))
      throw new PdfInputError("characters", `The invoice has characters that the PDF cannot show: ${list.join(", ")}${this.missing.size > 10 ? ", …" : ""}. ${complex ? "This script is not supported." : "Pass fonts that have them, or use embedInvoice with a PDF of your own."}`)
    }
    return out
  }
}

const draw = (c: Canvas, v: InvoiceView) => {
  const t = v.labels
  const full = RIGHT - LEFT

  // --- Letterhead --------------------------------------------------------------------------------
  c.row([{ text: v.seller.name, x: LEFT, width: full, size: 13, bold: true }])
  c.row([{ text: v.seller.address.join(" · "), x: LEFT, width: full, size: 8, grey: true }])
  c.y = Math.max(c.y + 22, 118)
  const middle = LEFT + 262
  const top = c.y
  const block: Cell[] = [
    { text: v.recipient, x: LEFT, width: 235, size: 7.5, grey: true },
    { text: v.buyer.name, x: LEFT, width: 235, size: 10, bold: true },
    ...v.buyer.address.map((s) => ({ text: s, x: LEFT, width: 235, size: 10 })),
  ]
  // The summary is a table of its own beside the address; both share the first page.
  c.row([block])
  const below = c.y
  c.y = top
  for (const [label, value] of v.summary) c.row([{ text: label, x: middle, width: 92, size: 8.5, grey: true }, { text: value, x: middle + 98, width: RIGHT - middle - 98, size: 8.5 }])
  c.y = Math.max(c.y, below) + 26

  c.row([{ text: v.title, x: LEFT, width: full, size: 16, bold: true }])
  c.y += 6
  for (const note of v.notes) {
    c.row([{ text: note, x: LEFT, width: full }])
    c.y += 4
  }
  c.y += 8

  if (v.lines.length) drawLines(c, v)
  drawTotals(c, v)
  drawVat(c, v)
  for (const section of v.sections) drawGroups(c, section)
}

/** How wide a column has to be: like its longest line up to `max`, or like its longest number. */
const widest = (c: Canvas, label: string, values: ReadonlyArray<string>, max: number, size = 9) => {
  const width = (s: string) => c.regular.width(s, size)
  const longest = Math.max(c.bold.width(label, 7.5), largest(values.flatMap((s) => s.split("\n")).map(width)))
  return Math.max(Math.min(max, longest), largest(values.flatMap((s) => c.amountsIn(s)).map(width))) + 1
}

const drawLines = (c: Canvas, v: InvoiceView) => {
  const t = v.labels
  const gap = 10
  const of = (key: keyof LineView) => v.lines.map((l) => l[key] as string)
  const amountLabel = `${t.amount}${v.currency ? ` ${v.currency}` : ""}`
  // The description gets what the other columns leave. If that is too little, the widest of them
  // become narrower and their numbers smaller.
  const others = [widest(c, t.quantity, of("quantity"), 90), widest(c, t.price, of("price"), 84), widest(c, t.vat, of("vat"), 56), widest(c, amountLabel, of("amount"), 96)]
  const first = Math.min(widest(c, t.position, of("position"), 48), 49)
  const space = RIGHT - LEFT - gap * 5 - first - 130
  let limit = Infinity
  for (let left = space, i = others.length, sorted = [...others].sort((a, b) => a - b); i > 0; i--) {
    const narrowest = sorted[others.length - i]!
    if (narrowest * i > left) {
      limit = left / i
      break
    }
    left -= narrowest
  }
  const widths = [first, 0, ...others.map((w) => Math.min(w, limit))]
  widths[1] = RIGHT - LEFT - gap * 5 - widths.reduce((a, b) => a + b, 0)
  const x = widths.map((_, i) => LEFT + widths.slice(0, i).reduce((a, b) => a + b + gap, 0))
  const cell = (i: number, text: string, style: Style = {}): Cell => ({ text, x: x[i]!, width: widths[i]!, ...(i > 1 ? { align: "right" as const } : {}), ...style })
  const header = () => {
    const style = { size: 7.5, bold: true }
    c.row([t.position, t.description, t.quantity, t.price, t.vat, amountLabel].map((s, i) => cell(i, s, style)))
    c.y += 3
    c.rule(c.y, LEFT, RIGHT, 0)
    c.y += 4
  }
  c.need(60)
  header()
  c.header = header
  for (const line of v.lines) {
    c.row([
      cell(0, line.position),
      [cell(1, line.name, { bold: true }), ...line.details.map((d) => cell(1, d, { size: 8, grey: true }))],
      cell(2, line.quantity),
      cell(3, line.price),
      cell(4, line.vat),
      cell(5, line.amount),
    ])
    c.y += 3
    c.rule(c.y)
    c.y += 3
  }
  c.header = undefined
}

const drawTotals = (c: Canvas, v: InvoiceView) => {
  const from = LEFT + 215
  const amounts = Math.min(170, Math.max(120, c.bold.width(v.payable[1], 11), largest([...v.totals, ...v.adjustments].map((x) => c.regular.width(x.at(-1)!, 9)))) + 1)
  const row = (label: string, value: string, style: Style = {}, details = ""): Cells => [
    [{ text: label, x: from, width: RIGHT - from - amounts - 5, ...style }, { text: details, x: from, width: RIGHT - from - amounts - 5, size: 8, grey: true }],
    { text: value, x: RIGHT - amounts, width: amounts, align: "right", ...style },
  ]
  // What was added or taken off follows right after the sum of the lines.
  const [sum, ...rest] = v.totals.map(([label, value]) => row(label, value))
  const start = [...(sum ? [sum] : []), ...v.adjustments.map(([name, details, amount]) => row(name, amount, { size: 8, grey: true }, details))]
  const payable = row(v.payable[0], v.payable[1], { bold: true, size: 11, whole: true })
  const owed: Cells[] = v.owed ? [[{ text: v.owed, x: from, width: RIGHT - from, size: 8, grey: true }]] : []
  // The amount to pay stays on one page with the sums it follows from, and with everything else if there is space.
  const height = (rows: ReadonlyArray<Cells>) => rows.reduce((h, cells) => h + c.height(cells), 0)
  const end = height([...rest, payable, ...owed]) + 7
  const all = height(start) + end
  c.y += 8
  if (all <= BOTTOM - TOP) c.need(all)
  for (const cells of start) c.row(cells)
  if (end <= BOTTOM - TOP) c.need(end)
  for (const cells of rest) c.row(cells)
  c.y += 3
  c.rule(c.y, from, RIGHT, 0)
  c.y += 3
  c.row(payable)
  for (const cells of owed) c.row(cells)
  c.y += 14
}

const drawVat = (c: Canvas, v: InvoiceView) => {
  if (!v.vat.length) return
  const t = v.labels
  const width = (label: string, values: ReadonlyArray<string>) => Math.min(120, Math.max(90, widest(c, label, values, 90)))
  const [taxable, tax] = [width(t.taxable, v.vat.map((g) => g.taxable)), width(t.tax, v.vat.map((g) => g.tax))]
  const reason = LEFT + 60 + taxable + 10 + tax + 20
  const cells = (g: (typeof v.vat)[number], style: Style): Cell[] => [
    { text: g.rate, x: LEFT, width: 55, ...style },
    { text: g.taxable, x: LEFT + 60, width: taxable, align: "right", ...style },
    { text: g.tax, x: LEFT + 60 + taxable + 10, width: tax, align: "right", ...style },
    { text: g.reason, x: reason, width: RIGHT - reason, ...style },
  ]
  title(c, t.vatBreakdown)
  const header = () => c.row(cells({ rate: t.rate, taxable: t.taxable, tax: t.tax, reason: v.vat.some((g) => g.reason) ? t.reason : "" }, { size: 7.5, grey: true }))
  header()
  c.header = header
  for (const g of v.vat) c.row(cells(g, {}))
  c.header = undefined
  c.y += 14
}

const drawGroups = (c: Canvas, { title: heading, groups, payee }: Section) => {
  const cells = ([label, value]: Pairs[number]): Cells => [{ text: label, x: LEFT, width: 145, grey: true }, { text: value, x: LEFT + 155, width: RIGHT - LEFT - 155 }]
  const several = groups.filter((g) => g.length > 1).length > 1
  /** On further pages, the beginning of a very long name is enough. All of it would leave no space for what follows. */
  const again = (): Cells => {
    const [label, value] = payee!.pair
    const lines = c.wrap(value, RIGHT - LEFT - 155)
    return cells([label, lines.length > 4 ? `${lines.slice(0, 3).join("\n")}\n…` : value])
  }
  groups.forEach((pairs, i) => {
    const rows = pairs.map(cells)
    if (payee && i >= payee.groups) c.header = undefined
    // What belongs together stays on one page if it can. A single value, such as a long text, starts where there is space.
    const height = rows.length > 1 ? rows.reduce((h, cells) => h + c.height(cells), 0) : 0
    const keep = height <= BOTTOM - TOP - 20 ? height : 0
    if (i === 0) title(c, heading, keep)
    else {
      if (several && (pairs.length > 1 || groups[i - 1]!.length > 1)) c.y += 5 // around each account
      c.need(keep)
    }
    for (const row of rows) {
      // Below the payee, the rest of a long text would look like a part of the name.
      c.row(row, undefined, c.header !== undefined)
      // The first row names the payee itself.
      if (payee && i < payee.groups) c.header = () => c.row(again())
    }
  })
  c.header = undefined
  c.y += 14
}

/** A heading, on the page of what follows it. */
const title = (c: Canvas, s: string, following = 0) => {
  c.need(Math.max(48, following + 17))
  c.row([{ text: s, x: LEFT, width: RIGHT - LEFT, size: 10, bold: true }])
  c.y += 3
}
