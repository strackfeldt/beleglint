// Places the blocks of a layout on pages. Every block becomes a part that knows its height and draws as much of
// itself as a page has space for. What is left goes on the next page.
import { explained } from "../../advice.ts"
import { PdfInputError } from "../errors.ts"
import { checkText, OWN_PDF } from "../view.ts"
import type { Words } from "../words.ts"
import type { Block, Ink, Layout, TextLook } from "./blocks.ts"
import { type Logo, UPRIGHT } from "./image.ts"

export const WIDTH = 595.28
export const HEIGHT = 841.89

export interface Look {
  readonly inks: Readonly<Record<Ink, readonly [red: number, green: number, blue: number]>>
  readonly logo: Pick<Logo, "width" | "height" | "turn"> | undefined
  readonly pageOf: (page: number, count: number) => string
}

class Page {
  readonly ops: string[] = []
  y = 0
  /** Nothing was drawn yet, apart from what is repeated on each page. */
  fresh = true
  readonly isFirst: boolean
  constructor(isFirst: boolean) {
    this.isFirst = isFirst
  }
}

interface Part {
  readonly height: number
  /** What has to fit for it to begin on a page. */
  readonly start: number
  /** Left out at the top of a page. */
  readonly between?: boolean
  /**
   * Draw what fits above `limit` and return the rest. `full` is the space on an empty page: what fits there does not
   * have to be taken apart. With 0, something is drawn in any case.
   */
  place(page: Page, x: number, limit: number, full: number): Part | undefined
}

const n = (x: number) => String(Math.round(x * 100) / 100)
const sum = (numbers: ReadonlyArray<number>) => numbers.reduce((a, b) => a + b, 0)
const largest = (numbers: Iterable<number>) => {
  let max = 0
  for (const x of numbers) if (x > max) max = x
  return max
}
/** Rows begin where three lines of them fit. */
const THREE_LINES = 38

export class Engine {
  private readonly words: Words
  private readonly look: Look
  private pageNumber = ""

  constructor(words: Words, look: Look) {
    this.words = words
    this.look = look
  }

  height(block: Block, width: number): number {
    return this.part(block, width).height
  }

  /** The content of each page. */
  draw(layout: Layout, maxPages: number): string[] {
    const { left, width } = layout
    const pages: Page[] = []
    const fixed = (first: boolean) => layout.fixed.filter((f) => f.on === "all" || (f.on === "first") === first).map((f) => ({ f, part: this.part(f.block, f.width) }))
    const [onFirst, onNext] = [fixed(true), fixed(false)]
    const end = (list: typeof onFirst) => Math.min(layout.bottom, ...list.flatMap(({ f, part }) => (f.bottom === undefined ? [] : [f.bottom - part.height - 12])))
    const [firstEnd, nextEnd] = [end(onFirst), end(onNext)]
    const full = nextEnd - layout.nextTop
    for (let rest: Part | undefined = this.part(layout.body, width); rest; ) {
      if (pages.length >= maxPages) throw new PdfInputError("size", explained(`The invoice would have more than ${maxPages.toLocaleString("en")} pages.`, "own-pdf", OWN_PDF))
      const page = new Page(!pages.length)
      pages.push(page)
      page.y = page.isFirst ? layout.top : layout.nextTop
      const limit = page.isFirst ? firstEnd : nextEnd
      const before = page.ops.length
      const left_: Part | undefined = rest.place(page, left, limit, full)
      // Whatever does not even fit on an empty page has to be taken apart.
      rest = left_ && page.ops.length === before ? left_.place(page, left, limit, 0) : left_
    }
    return pages.map((page, i) => {
      this.pageNumber = this.look.pageOf(i + 1, pages.length)
      for (const f of layout.fixed) {
        if (f.on !== "all" && (f.on === "first") !== page.isFirst) continue
        const part = this.part(f.block, f.width)
        page.y = f.top ?? f.bottom! - part.height
        part.place(page, f.x, Infinity, 0)
      }
      return page.ops.join("\n")
    })
  }

  private ink(ink: Ink, operator: "rg" | "RG") {
    return `${this.look.inks[ink].map((c) => (c / 255).toFixed(3).replace(/\.?0+$/, "")).join(" ")} ${operator}`
  }

  private part(block: Block, width: number): Part {
    switch (block.type) {
      case "text":
        return this.text(block.text, width, block, block.cut)
      case "pageNumber":
        return this.text(this.pageNumber || this.look.pageOf(1, 1), width, block)
      case "space":
        return gap(block.height)
      case "from":
        return { height: 0, start: 0, place: (page) => void (page.isFirst && page.y < block.y && (page.y = block.y)) }
      case "rule":
        return this.rule(block.width ?? width, block.ink, block.thickness, block.between)
      case "logo":
        return this.logo(width, block)
      case "stack":
        return new Stack(block.blocks.map((b) => this.part(b, width)), block.keep, block.heading, block.again && this.part(block.again, width))
      case "row": {
        const left = width - block.gap * (block.columns.length - 1) - sum(block.columns.map((c) => c.width ?? 0))
        const share = left / block.columns.filter((c) => c.width === undefined).length
        let x = 0
        return new Row(
          block.columns.map((c) => {
            const own = c.width ?? share
            const column = { x, part: this.part(c.block, own), again: c.again }
            x += own + block.gap
            return column
          }),
        )
      }
      case "pairwise":
        return this.pairwise(width, block)
      case "table":
        return this.table(width, block)
      case "band":
        return this.band(this.part(block.block, width), block.ink, block.padding)
    }
  }

  private text(source: string, width: number, look: TextLook, cut = false): Part {
    if (source === "") return gap(0)
    checkText(source)
    const { words } = this
    const { bold, align, whole } = look
    const size = cut ? (look.size ?? 9) : words.fit({ text: source, width, size: look.size ?? 9, ...(bold ? { bold } : {}), ...(whole ? { whole } : {}) })
    const leading = look.leading ?? Math.round(size * 1.4 * 100) / 100
    const lines = cut ? [words.cut(words.clean(source).replace(/\s+/g, " ").slice(0, 1000), width, size)] : words.wrap(source, width, { size, ...(bold ? { bold } : {}) })
    const font = bold ? words.bold : words.regular
    const begin = `BT ${this.ink(look.ink ?? "text", "rg")} /${bold ? "F2" : "F1"} ${size} Tf `
    const part = (from: number): Part => ({
      height: (lines.length - from) * leading,
      start: leading,
      place: (page, x, limit) => {
        let i = from
        for (; i < lines.length && page.y + leading <= limit + 0.01; i++) {
          const s = lines[i]!
          page.y += leading
          if (!s) continue
          // The baseline follows from the distance of the lines, so that texts of different size share it.
          page.ops.push(`${begin}${(align === "right" ? x + width - font.width(s, size) : x).toFixed(2)} ${(HEIGHT - page.y + leading * 0.28).toFixed(2)} Td ${font.encode(s)} Tj ET`)
          page.fresh = false
        }
        return i < lines.length ? part(i) : undefined
      },
    })
    return part(0)
  }

  private rule(width: number, ink: Ink, thickness: number, between = false): Part {
    return {
      height: thickness,
      start: thickness,
      between,
      place: (page, x) => {
        page.ops.push(`${this.ink(ink, "rg")} ${n(x)} ${n(HEIGHT - page.y - thickness)} ${n(width)} ${n(thickness)} re f`)
        page.y += thickness
      },
    }
  }

  private logo(space: number, box: { readonly width: number; readonly height: number; readonly align?: "right" }): Part {
    const { logo } = this.look
    if (!logo) return gap(0)
    const scale = Math.min(box.width / logo.width, box.height / logo.height)
    const [width, height] = [logo.width * scale, logo.height * scale]
    return {
      height,
      start: height,
      place: (page, x) => {
        page.ops.push(`q ${n(width)} 0 0 ${n(height)} ${n(box.align === "right" ? x + space - width : x)} ${n(HEIGHT - page.y - height)} cm ${logo.turn === UPRIGHT ? "" : `${logo.turn.join(" ")} cm `}/Logo Do Q`)
        page.y += height
        page.fresh = false
      },
    }
  }

  private band(inner: Part, ink: Ink, padding: number): Part {
    return {
      height: inner.height + 2 * padding,
      start: inner.start + 2 * padding,
      place: (page, x, limit, full) => {
        const [y, at] = [page.y, page.ops.length]
        page.ops.push("")
        page.y += padding
        const rest = inner.place(page, x, limit - padding, full && Math.max(1, full - 2 * padding))
        if (rest === inner) {
          page.ops.length = at
          page.y = y
          return this.band(inner, ink, padding)
        }
        page.y += padding
        page.ops[at] = `${this.ink(ink, "rg")} 0 ${n(HEIGHT - page.y)} ${n(WIDTH)} ${n(page.y - y)} re f`
        return rest && this.band(rest, ink, padding)
      },
    }
  }

  private pairwise(width: number, { blocks, gap: between, below, max }: Extract<Block, { type: "pairwise" }>): Part {
    const half = (width - between) / 2
    const parts: Part[] = []
    let waiting: Part | undefined
    const add = (part: Part) => parts.push(...(parts.length ? [gap(below)] : []), part)
    const flush = () => {
      if (waiting) add(new Row([{ x: 0, part: waiting }]))
      waiting = undefined
    }
    for (const { block, wide } of blocks) {
      const narrow = wide ? undefined : this.part(block, half)
      if (!narrow || narrow.height > max) {
        flush()
        add(this.part(block, width))
      } else if (waiting) {
        add(new Stack([new Row([{ x: 0, part: waiting }, { x: half + between, part: narrow }])], true))
        waiting = undefined
      } else waiting = narrow
    }
    flush()
    return new Stack(parts)
  }

  /** The width of a text on one line. */
  width(s: string, size: number, bold = false): number {
    return (bold ? this.words.bold : this.words.regular).width(s, size)
  }

  /** A text that has more lines than this as the first of them, with the last one for "…". */
  beginning(s: string, width: number, size: number, { lines: most = 4, bold = false } = {}): string {
    const lines = this.words.wrap(s, width, { size, ...(bold ? { bold } : {}) })
    return lines.length > most ? `${lines.slice(0, most - 1).join("\n")}\n…` : s
  }

  private table(width: number, t: Extract<Block, { type: "table" }>): Part {
    const { words } = this
    const size = t.look.size ?? 9
    const longest = (i: number) => {
      const values = t.rows.flatMap((r) => r[i]!.map((c) => c.text))
      const wide = (s: string) => this.width(s, size)
      const text = Math.max(this.width(t.columns[i]!.head, t.headLook.size ?? 9, t.headLook.bold), largest(values.flatMap((s) => s.split("\n")).map(wide)))
      return Math.max(Math.min(t.columns[i]!.max!, text), largest(values.flatMap((s) => words.amountsIn(s)).map(wide))) + 1
    }
    // The widest columns become narrower, and their numbers smaller, if too little is left for the one without a width.
    const wanted = t.columns.map((c, i) => (c.max === undefined ? 0 : longest(i)))
    const space = width - t.gap * (wanted.length - 1)
    const widths = shareOut(wanted, t.columns.some((c) => c.max === undefined) ? space - Math.min(130, space / 3) : space)
    const rest = space - sum(widths)
    // Without a column that takes the rest, the table is as wide as its texts.
    const filled = t.columns.some((c) => c.max === undefined)
    const columns = t.columns.map((c, i) => ({ ...c, width: c.max === undefined ? rest : widths[i]! }))
    const cells = (texts: ReadonlyArray<ReadonlyArray<TextLook & { readonly text: string }>>, look: TextLook) => {
      let x = 0
      return new Row(
        columns.map((c, i) => {
          const parts = texts[i]!.map((cell) => this.text(cell.text, c.width, { ...look, ...(c.align ? { align: c.align } : {}), ...cell }))
          const column = { x, part: parts.length === 1 ? parts[0]! : new Stack(parts) }
          x += c.width + t.gap
          return column
        }),
      )
    }
    const line = (thickness: number, ink: Ink, between = false) => this.rule(filled ? width : width - rest, ink, thickness, between)
    const head = new Stack([cells(t.columns.map((c) => [{ text: c.head }]), t.headLook), gap(3, false), line(0.9, t.rule), gap(t.padding, false)])
    const rows = t.rows.flatMap((r, i) => [...(i ? [gap(t.padding), line(0.5, "line", true), gap(t.padding)] : []), cells(r, t.look)])
    return new Stack([head, ...rows, gap(t.padding), line(0.5, "line", true)], false, 1, head)
  }
}

/** The widths as wanted, or if there is too little space, with the widest ones made equal. */
export const shareOut = (wanted: ReadonlyArray<number>, space: number): number[] => {
  const sorted = [...wanted].sort((a, b) => a - b)
  let left = space
  for (const [i, narrowest] of sorted.entries()) {
    const limit = left / (sorted.length - i)
    if (narrowest > limit) return wanted.map((w) => Math.min(w, limit))
    left -= narrowest
  }
  return [...wanted]
}

const gap = (height: number, between = true): Part => ({
  height,
  start: 0,
  between,
  place: (page, _, limit) => void (page.y = Math.max(page.y, Math.min(page.y + height, limit))),
})

/** Parts below each other, and how high each and everything after it is. */
interface Pile {
  readonly parts: ReadonlyArray<Part>
  readonly below: Float64Array
  readonly keep: boolean
  readonly heading: number
  readonly again: Part | undefined
}

/** Below each other. */
class Stack implements Part {
  readonly height: number
  private readonly pile: Pile
  /** What is left of a pile that began on another page: the rest of one part, and the parts after it. Copying them for each page would take long. */
  private readonly from: number
  private readonly rest: Part | undefined
  constructor(parts: ReadonlyArray<Part> | Pile, keep = false, heading = 0, again?: Part, from = 0, rest?: Part) {
    if ("below" in parts) this.pile = parts
    else {
      const below = new Float64Array(parts.length + 1)
      for (let i = parts.length - 1; i >= 0; i--) below[i] = below[i + 1]! + parts[i]!.height
      this.pile = { parts, below, keep, heading, again }
    }
    this.from = from
    this.rest = rest
    this.height = rest ? rest.height + this.pile.below[from + 1]! + (this.pile.again?.height ?? 0) : this.pile.below[0]!
  }
  private at(i: number): Part {
    return i === this.from && this.rest ? this.rest : this.pile.parts[i]!
  }
  /** What has to fit for this part to begin: also the one after it, if it is a heading. */
  private startOf(i: number): number {
    const { parts, heading } = this.pile
    let space = 0
    for (; i < parts.length; i++) {
      const p = this.at(i)
      if ((this.rest || i >= heading) && !p.between && p.start > 0) return space + p.start
      space += p.height
    }
    return space
  }
  get start() {
    return this.pile.keep ? this.height : this.startOf(this.from) + (this.rest ? (this.pile.again?.height ?? 0) : 0)
  }
  place(page: Page, x: number, limit: number, full: number): Part | undefined {
    const { parts, keep, again } = this.pile
    const heading = this.rest ? 0 : this.pile.heading
    if (keep && page.y + this.height > limit + 0.01 && this.height <= full) return this
    if (this.rest && again) {
      const { fresh } = page
      again.place(page, x, limit, 0)
      page.fresh = fresh
      if (full) full = Math.max(1, full - again.height)
    }
    let drawn = false
    for (let i = this.from; i < parts.length; i++) {
      const p = this.at(i)
      if (p.between && page.fresh) continue
      const start = p.between ? 0 : i < heading ? this.startOf(i) : p.start
      const defer = page.y + start > limit + 0.01 && start <= full
      const rest = defer ? p : p.place(page, x, limit, full)
      if (rest === p && !drawn) return this
      if (rest) return new Stack(this.pile, keep, 0, again, i, rest)
      if (!p.between && p.height > 0) drawn = true
    }
    return undefined
  }
}

/** Beside each other. */
class Row implements Part {
  readonly height: number
  readonly start: number
  private readonly columns: ReadonlyArray<{ readonly x: number; readonly part: Part | undefined; readonly again?: boolean | undefined; readonly whole?: Part | undefined }>
  constructor(columns: Row["columns"]) {
    this.columns = columns
    this.height = largest(columns.map((c) => c.part?.height ?? 0))
    this.start = Math.max(Math.min(this.height, THREE_LINES), largest(columns.map((c) => c.part?.start ?? 0)))
  }
  place(page: Page, x: number, limit: number, full: number): Part | undefined {
    if (page.y + this.start > limit + 0.01 && this.start <= full) return this
    const { y, fresh } = page
    let bottom = y
    let unfinished = false
    let isFresh = fresh
    const rests = this.columns.map((c) => {
      page.y = y
      page.fresh = fresh
      const rest = c.part?.place(page, x + c.x, limit, full)
      bottom = Math.max(bottom, page.y)
      isFresh &&= page.fresh
      if (rest) unfinished = true
      return rest
    })
    page.y = bottom
    page.fresh = isFresh
    return unfinished ? new Row(this.columns.map((c, i) => ({ ...c, part: rests[i] ?? (c.again ? c.part : undefined) }))) : undefined
  }
}
