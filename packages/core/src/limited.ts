// What a report may take up. A small file can have very many errors, and each can repeat something long from it.
// So what is long is shortened, visibly, and only so many findings are kept. All of them are counted.
import type { Tree } from "./fast/tree.ts"
import type { Severity } from "./types.ts"

/** Enough for 10 findings for each of 10,000 lines. */
export const MAX_FINDINGS = 100_000
/**
 * Characters of the messages and locations of all findings, 500 for each. The messages of the official rules have 110 on
 * average. As JSON, a full report has around 60 MB, far below the longest text that JavaScript can have.
 */
export const MAX_LENGTH = 50_000_000
/** Rules that could not be evaluated. */
export const MAX_PROBLEMS = 10_000

/** Of a value or an error of libxml2. The texts of the rules themselves are never cut. */
const MAX_TEXT = 1000
/** @param text of a file or of libxml2. What is cut off can be freed. */
export const shorten = (text: string, max = MAX_TEXT): string => {
  if (text.length <= max) return text
  const last = text.charCodeAt(max - 1)
  const end = last >= 0xd800 && last <= 0xdbff ? max - 1 : max // no half characters
  return own(text.slice(0, end)) + "…"
}
/**
 * Of the elements that a schema error says are expected instead, up to 10. They come from the schema and must stay
 * whole: with the names in our schemas, the message has at most 1,550 characters.
 */
export const MAX_LIST = 3000
/** @param message an error of the schema check, such as "Element 'a': This element is not expected. Expected is ( b )." */
export const shortenError = (message: string): string => {
  if (message.length <= MAX_TEXT) return message
  const list = message.lastIndexOf(" Expected is ")
  const at = list < 0 ? -1 : message.lastIndexOf("': ", list)
  return at < 0 ? shorten(message) : shorten(message.slice(0, at)) + own(shorten(message.slice(at), MAX_LIST))
}
/** V8 keeps the whole text for a part of it. Joined and cut again, it is a text of its own. */
const own = (part: string) => ` ${part}`.slice(1)

const LEVEL: Readonly<Record<Severity, number>> = { error: 0, warning: 1, information: 2 }
export type Counts = Record<Severity, number>
export const noCounts = (): Counts => ({ error: 0, warning: 0, information: 0 })

/** Counts all and keeps as many as there is room for: errors before warnings, and among these the first. */
export class Kept<A> {
  readonly counts = noCounts()
  private readonly lengthOf: (item: A) => number
  private readonly entries: ReadonlyArray<Array<{ readonly item: A; readonly length: number; readonly at: number }>> = [[], [], []]
  private at = 0
  private number = 0
  private length = 0
  /** From this level on, there is no more room. */
  private full = 3

  constructor(lengthOf: (item: A) => number) {
    this.lengthOf = lengthOf
  }

  /** Otherwise the next one of this severity is only counted. */
  hasRoom(severity: Severity): boolean {
    return LEVEL[severity] < this.full
  }

  add(severity: Severity, make: () => A) {
    this.counts[severity]++
    if (!this.hasRoom(severity)) return
    const level = LEVEL[severity]
    const item = make()
    const length = this.lengthOf(item)
    while (this.number >= MAX_FINDINGS || this.length + length > MAX_LENGTH) {
      let least = 2
      while (least > level && this.entries[least]!.length === 0) least--
      this.full = least
      if (least === level) return
      this.length -= this.entries[least]!.pop()!.length
      this.number--
    }
    this.entries[level]!.push({ item, length, at: this.at++ })
    this.number++
    this.length += length
  }

  /** In the order in which they were added. */
  items(): A[] {
    return this.entries.flat().sort((a, b) => a.at - b.at).map((e) => e.item)
  }
}

/** No name in an invoice has more than about 100. */
const MAX_NAME = 300
/** If there are very many different names, a namespace gets only this much of each. */
const MAX_TIGHT = 30
const MAX_NAMES = 10_000_000
/** Of a location. That of an element 20 levels deep has around 600. */
const MAX_LOCATION = 4000
/** How shortened names end, with a number if there are several. A namespace may end like this by itself. */
const LOOKS_SHORT = /…\d*$/
/** Of the only name that is left of a location. */
const MAX_LAST = 50

/** Names and locations of elements and attributes, for people: "cac:TaxTotal" and "/ubl:Invoice[1]/cac:TaxTotal[1]/@currencyID". */
export class Places {
  private readonly tree: Tree
  private readonly prefixFor: ReadonlyMap<string, string>
  private readonly names = new Map<number, string>()
  private readonly short = new Map<string, string>()
  private readonly starts = new Map<string, number>()
  private total = 0
  /** Siblings often follow each other. */
  private parent = 0
  private base = ""

  constructor(tree: Tree, prefixFor: ReadonlyMap<string, string>) {
    this.tree = tree
    this.prefixFor = prefixFor
  }

  /** With our prefix, whatever prefix the document uses, or else as Q{namespace}name. Attributes start with "@". Names that are shortened still differ. */
  name(row: number): string {
    const id = this.tree.name[row]!
    let name = this.names.get(id)
    if (name === undefined) {
      const { namespace, local, attribute } = this.tree.nameOf(id)
      const p = namespace ? this.prefixFor.get(namespace) : undefined
      const part = this.part(local, MAX_NAME)
      name = `${attribute ? "@" : ""}${!namespace ? part : p ? `${p}:${part}` : `Q{${this.part(namespace, this.total > MAX_NAMES ? MAX_TIGHT : MAX_NAME)}}${part}`}`
      this.total += name.length
      this.names.set(id, name)
    }
    return name
  }

  private part(text: string, max: number): string {
    if (text.length <= max && !LOOKS_SHORT.test(text)) return text
    const key = `${max} ${text}`
    let short = this.short.get(key)
    if (short === undefined) {
      const start = text.length <= max ? `${text}…` : shorten(text, max)
      const same = (this.starts.get(start) ?? 0) + 1
      this.starts.set(start, same)
      short = same === 1 ? start : start + same
      this.short.set(key, short)
    }
    return short
  }

  private step(row: number): string {
    return this.tree.isAttribute(row) ? this.name(row) : `${this.name(row)}[${this.tree.position(row)}]`
  }

  /** XPath of a row. If it is very long, "…" stands for the outer elements. */
  location(row: number): string {
    if (row === 0) return "/"
    const parent = this.tree.parent[row]!
    if (parent !== this.parent) {
      this.parent = parent
      const steps: string[] = []
      let length = 0
      let r = parent
      for (; r > 0 && length <= MAX_LOCATION; r = this.tree.parent[r]!) {
        const step = this.step(r)
        steps.push(step)
        length += step.length + 1
      }
      if (r > 0) steps.push("…")
      this.base = steps.map((s) => `/${s}`).reverse().join("")
    }
    return `${this.base}/${this.step(row)}`
  }

  /** Only its last step, for places of which there are too many to say more. */
  lastStep(row: number): string {
    const name = shorten(this.name(row), MAX_LAST)
    return `${this.tree.parent[row]! > 0 ? "/…" : ""}/${this.tree.isAttribute(row) ? name : `${name}[${this.tree.position(row)}]`}`
  }
}
