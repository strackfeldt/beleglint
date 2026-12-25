// Reading a document while keeping track of what was read. Readers walk through the elements with
// `At`; whatever text or attribute no reader took is reported at the end, so a reader that does not
// know some content cannot lose it.
import type { Document } from "../dom.ts"
import { nodeAt, treeOfDocument } from "../fast/documents.ts"
import { NOT_BLANK, type Tree } from "../fast/tree.ts"
import type { UnmappedContent, UnmappedReason } from "./types.ts"

const PREFIXES: ReadonlyMap<string, string> = new Map([
  ["urn:oasis:names:specification:ubl:schema:xsd:Invoice-2", "ubl"],
  ["urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2", "cn"],
  ["urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2", "cac"],
  ["urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2", "cbc"],
  ["urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100", "rsm"],
  ["urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100", "ram"],
  ["urn:un:unece:uncefact:data:standard:QualifiedDataType:100", "qdt"],
  ["urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100", "udt"],
  ["http://www.w3.org/2001/XMLSchema-instance", "xsi"],
])
/** What `peek` gives instead of a value that is there but not clear. No document can contain it, so it equals nothing. */
const UNCLEAR = "\0"

/** White space of XML. Not a regular expression, which would take quadratic time on long runs. */
const isSpace = (c: number) => c === 32 || c === 10 || c === 9 || c === 13
const trim = (text: string): string => {
  let from = 0
  let to = text.length
  while (from < to && isSpace(text.charCodeAt(from))) from++
  while (to > from && isSpace(text.charCodeAt(to - 1))) to--
  return text.slice(from, to)
}

interface Note {
  readonly reason: UnmappedReason
  readonly term?: string
}

class Tracker {
  readonly tree: Tree
  /** Elements and attributes whose value is in the result. */
  readonly taken = new Set<number>()
  /** Elements that a reader chose, among others of the same name. */
  readonly entered = new Set<number>()
  /** Elements that are something else than their name suggests, so no term applies to their content. */
  readonly skipped = new Set<number>()
  /** Elements of which there may be one, but there are several that differ. */
  readonly ambiguous = new Set<number>()
  readonly notes = new Map<number, Note>()
  private readonly names = new Map<number, string>()
  private readonly children = new Map<number, ReadonlyMap<string, ReadonlyArray<number>>>()

  constructor(tree: Tree) {
    this.tree = tree
  }

  /** The name with our prefix, whatever prefix the document uses. Attributes start with "@". */
  name(row: number): string {
    const id = this.tree.name[row]!
    let name = this.names.get(id)
    if (name === undefined) {
      const { namespace, local, attribute } = this.tree.nameOf(id)
      const prefix = namespace && PREFIXES.get(namespace)
      name = `${attribute ? "@" : ""}${!namespace ? local : prefix ? `${prefix}:${local}` : `Q{${namespace}}${local}`}`
      this.names.set(id, name)
    }
    return name
  }

  attributes(row: number): number[] {
    return Array.from({ length: this.tree.attrs[row]! }, (_, i) => row + 1 + i)
  }

  elements(row: number): number[] {
    const { attrs, end } = this.tree
    const rows: number[] = []
    for (let c = row + 1 + attrs[row]!; c < end[row]!; c = end[c]!) rows.push(c)
    return rows
  }

  named(row: number, name: string): ReadonlyArray<number> {
    let byName = this.children.get(row)
    if (!byName) {
      const map = new Map<string, number[]>()
      for (const c of [...this.attributes(row), ...this.elements(row)]) {
        const key = this.name(c)
        const list = map.get(key)
        if (list) list.push(c)
        else map.set(key, [c])
      }
      this.children.set(row, (byName = map))
    }
    return byName.get(name) ?? []
  }

  /** The element says that it has no content. */
  isNil(row: number): boolean {
    return this.named(row, "@xsi:nil").some((a) => /^\s*(?:true|1)\s*$/.test(this.tree.value(a)))
  }

  isEmpty(row: number): boolean {
    return !this.elements(row).length && !trim(this.text(row))
  }

  /** Why the text of an element is not a value, if it is not. */
  refusal(row: number): UnmappedReason | undefined {
    if (this.isNil(row)) return "conflict"
    return this.elements(row).length ? "unsupported-value" : undefined
  }

  /** Whether two elements say the same. */
  isSame(a: number, b: number): boolean {
    if (this.name(a) !== this.name(b) || trim(this.text(a)) !== trim(this.text(b))) return false
    const [x, y] = [a, b].map((row) => [...this.attributes(row), ...this.elements(row)]) as [number[], number[]]
    return x.length === y.length && x.every((child, i) => this.isSame(child, y[i]!))
  }

  /** Text directly in an element, without that of its children, or the value of an attribute. */
  text(row: number): string {
    const { tree } = this
    if (tree.end[row] === row + 1 + tree.attrs[row]!) return tree.value(row)
    // Text beside elements is always a mistake, so this may be slow.
    if (!tree.nodes && !(tree.flags[row]! & NOT_BLANK)) return ""
    return nodeAt(tree, row).childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : "")).join("")
  }
}

/**
 * A place in the document: an element, an attribute, or nothing, where every value is missing. It is
 * unclear if the document has several and they differ; then no value is read there.
 */
export class At {
  private readonly tracker: Tracker
  private readonly row: number | undefined
  private readonly unclear: boolean

  constructor(tracker: Tracker, row: number | undefined, unclear = false) {
    this.tracker = tracker
    this.row = row
    this.unclear = unclear
  }

  /** The only child with this name, e.g. "cbc:ID", or the attribute, e.g. "@schemeID". */
  one(name: string): At {
    return this.isReadable ? this.oneOf(this.all(name)) : this.look(name)
  }

  /** Like `one`, only to decide something. */
  look(name: string): At {
    return this.isReadable ? this.only(this.all(name)) : new At(this.tracker, undefined, true)
  }

  /** The one that these places are. If they differ, none is right, and all are reported. */
  oneOf(places: ReadonlyArray<At>): At {
    const at = this.only(places)
    if (at.unclear) for (const { row } of places) this.tracker.ambiguous.add(row!)
    else at.enter()
    return at
  }

  private only(places: ReadonlyArray<At>): At {
    const [first, ...others] = places
    if (!first) return new At(this.tracker, undefined)
    return others.every((at) => this.tracker.isSame(first.row!, at.row!)) ? first : new At(this.tracker, first.row, true)
  }

  /** The first child with this name, where EN 16931 allows several and the object has room for one. */
  first(name: string): At {
    return this.all(name)[0]?.enter() ?? new At(this.tracker, undefined)
  }

  /** The only child with this name that is `wanted`. The others are something else, not one too many. */
  which(name: string, wanted: (at: At) => boolean): At {
    const all = this.all(name)
    for (const at of all) if (!wanted(at)) at.skip()
    return this.oneOf(all.filter(wanted))
  }

  /** Every child with this name. Call `enter` on those that are used. */
  all(name: string): ReadonlyArray<At> {
    return this.row === undefined || !this.isReadable ? [] : this.tracker.named(this.row, name).map((row) => new At(this.tracker, row))
  }

  private get isReadable(): boolean {
    return !this.unclear && !(this.row !== undefined && this.tracker.isNil(this.row))
  }

  /** The values of all attributes with this name in the document. */
  everywhere(attribute: string): ReadonlySet<string> {
    const { tree } = this.tracker
    const values = new Set<string>()
    for (let row = 1; row < tree.size; row++) if (this.tracker.name(row) === attribute && trim(tree.value(row))) values.add(trim(tree.value(row)))
    return values
  }

  enter(): At {
    if (this.row !== undefined) this.tracker.entered.add(this.row)
    return this
  }

  /** Leave this out as something else than EN 16931 means here, e.g. another tax than VAT. Its content is reported. */
  skip() {
    if (this.row !== undefined) this.tracker.skipped.add(this.row)
  }

  is(other: At): boolean {
    return this.row === other.row
  }

  /** The trimmed value without taking it; undefined if there is none. An unclear one equals nothing. */
  get peek(): string | undefined {
    if (this.unclear) return UNCLEAR
    if (this.row === undefined) return undefined
    return this.tracker.refusal(this.row) ? UNCLEAR : trim(this.tracker.text(this.row)) || undefined
  }

  /** Whether there is a value, and only one. */
  get isClear(): boolean {
    return this.peek !== undefined && this.peek !== UNCLEAR
  }

  /** Free text exactly as written, with its line breaks. */
  text(): string | undefined {
    return this.as(() => this.tracker.text(this.row!))
  }

  /** An identifier or code, without surrounding white space. */
  token(): string | undefined {
    return this.as((value) => value)
  }

  /** A value that `parse` understands; any other is reported. */
  as<A>(parse: (value: string) => A | undefined): A | undefined {
    const value = this.peek
    if (value === undefined) return undefined
    if (value === UNCLEAR) return this.refuse()
    const parsed = parse(value)
    if (parsed === undefined) this.note("unsupported-value")
    else this.take()
    return parsed
  }

  /** Take a value that says nothing new, e.g. the unit of the price if it is that of the quantity. */
  expect(isExpected: (value: string) => boolean, otherwise: UnmappedReason = "no-field") {
    const value = this.peek
    if (value === undefined) return
    if (value === UNCLEAR) this.refuse()
    else if (isExpected(value)) this.take()
    else this.note(otherwise)
  }

  /** Say why the content is reported, if no reader takes it. */
  note(reason: UnmappedReason, term?: string) {
    if (this.row !== undefined) this.tracker.notes.set(this.row, { reason, ...(term ? { term } : {}) })
  }

  /** Several values that differ are reported as such already. */
  private refuse(): undefined {
    if (!this.unclear && this.row !== undefined) this.note(this.tracker.refusal(this.row)!)
  }

  private take() {
    this.tracker.taken.add(this.row!)
  }
}

export interface Reading {
  readonly root: At
  /** Name of the root element, e.g. "ubl:Invoice". */
  readonly name: string
  /** Everything not taken so far, in document order. `terms` is by path below the root, without positions. */
  readonly rest: (terms: Readonly<Record<string, string>>) => UnmappedContent[]
}

export const track = (doc: Document): Reading => {
  const tree = treeOfDocument(doc)
  const tracker = new Tracker(tree)
  const { taken, entered, skipped, ambiguous, notes } = tracker

  const rest = (terms: Readonly<Record<string, string>>) => {
    const found: UnmappedContent[] = []
    const report = (row: number, location: string, path: string | undefined, repeated: boolean, attributes: ReadonlyArray<number> = []) => {
      const note = notes.get(row)
      const term = note?.term ?? (path !== undefined && Object.hasOwn(terms, path) ? terms[path] : undefined)
      found.push({
        location,
        value: tracker.text(row),
        ...(attributes.length ? { attributes: Object.fromEntries(attributes.map((a) => [tracker.name(a).slice(1), tree.value(a)])) } : {}),
        reason: note?.reason ?? (tracker.name(row) === "@xsi:nil" ? "conflict" : repeated ? "repeated" : "no-field"),
        ...(term ? { term } : {}),
      })
    }
    /** Says where the schema is, or that an element is or is not empty as everyone can see. */
    const isIdle = (row: number, a: number) => {
      const name = tracker.name(a)
      if (name === "@xsi:schemaLocation" || name === "@xsi:noNamespaceSchemaLocation") return true
      return name === "@xsi:nil" && (tracker.isNil(row) ? tracker.isEmpty(row) : /^\s*(?:false|0)\s*$/.test(tree.value(a)))
    }
    // `path` is undefined in what was skipped. The parsers limit how deep elements are nested, so recursion is safe.
    const visit = (row: number, location: string, path: string | undefined, repeated: boolean) => {
      const attributes = tracker.attributes(row).filter((a) => trim(tree.value(a)) && !isIdle(row, a))
      if (!taken.has(row) && trim(tracker.text(row))) report(row, location, path, repeated, attributes)
      else for (const a of attributes) if (!taken.has(a)) report(a, `${location}/${tracker.name(a)}`, path === undefined ? undefined : `${path}/${tracker.name(a)}`, repeated)

      const children = tracker.elements(row)
      const used = new Set(children.filter((c) => entered.has(c)).map((c) => tracker.name(c)))
      const positions = new Map<string, number>()
      for (const child of children) {
        const name = tracker.name(child)
        const position = (positions.get(name) ?? 0) + 1
        positions.set(name, position)
        const skip = skipped.has(child)
        const childPath = skip || path === undefined ? undefined : path ? `${path}/${name}` : name
        visit(child, `${location}/${name}[${position}]`, childPath, repeated || ambiguous.has(child) || (!skip && used.has(name) && !entered.has(child)))
      }
    }
    visit(1, `/${tracker.name(1)}[1]`, "", false)
    return found
  }
  return { root: new At(tracker, 1), name: tracker.name(1), rest }
}
