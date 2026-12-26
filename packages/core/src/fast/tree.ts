// A document as a table: one row per element and attribute, numbered in document order. Children,
// ancestors and "all elements named x" are integer arithmetic on typed arrays, which is what makes
// rule evaluation linear in the size of the invoice.
//
// parseTree reads the XML that invoices consist of. It never reports an error: whatever it does not
// read with certainty (malformed input, DOCTYPE, unusual names) yields undefined
// and is left to the full parser in xml.ts, whose result treeOf turns into the same table.
import { lineBreaks, withSpaces } from "./text.ts"
import type { Attr, Document, Element, Node } from "../dom.ts"
import { checkAttributes, checkName, checkTags, countInText } from "../xml-limits.ts"

/** Text directly inside an element: one run, several runs (split by elements or comments), not blank. */
export const TEXT = 1
export const TEXTS = 2
export const NOT_BLANK = 4
/** The value is not a verbatim slice of the source (entities, CDATA, markup in between). */
const ENCODED = 8
/** Contains a CDATA section. */
export const CDATA = 16

export interface Name {
  readonly namespace: string | null
  readonly local: string
  readonly attribute: boolean
}

// Ids for {namespace}local, shared by all documents. Only names that occur in rules and schemas are
// added; other names of a document get negative ids that are local to it.
type Ids = Map<string | null, Map<string, number>>
const elementIds: Ids = new Map()
const attributeIds: Ids = new Map()
const idsIn = (all: Ids, namespace: string | null) => {
  let ids = all.get(namespace)
  if (!ids) all.set(namespace, (ids = new Map()))
  return ids
}
export const names: Name[] = [{ namespace: null, local: "", attribute: false }]

/** The document being worked on. Rules and schemas are compiled meanwhile, and may add names. */
let current: Tree | undefined
export const workOn = (tree: Tree | undefined) => {
  current = tree
  tree?.sync()
}

/** The id of a name used in a rule or schema. */
export const nameId = (namespace: string | null, local: string, attribute = false): number => {
  const all = attribute ? attributeIds : elementIds
  const ids = idsIn(all, namespace)
  let id = ids.get(local)
  if (id === undefined) {
    ids.set(local, (id = names.length))
    names.push({ namespace, local, attribute })
    current?.adopt(id)
  }
  return id
}

let serials = 0

export class Tree {
  /** Tells documents apart without keeping them. */
  readonly serial = ++serials
  /** Number of rows. Row 0 is the document. */
  size = 1
  /** Per row: name id. */
  name: Int32Array
  /** Per row: index into `lexical`. */
  qname: Int32Array
  parent: Int32Array
  /** Per row: the row after the last descendant. */
  end: Int32Array
  /** Per row: number of attributes, which are the rows right after their element. */
  attrs: Int32Array
  flags: Uint8Array
  /** Per row: where the value is in `source`. */
  from: Int32Array
  to: Int32Array
  /** Values that have been read, by row. */
  values: Array<string | undefined> = []
  /** xs:decimal values that have been read, by row. */
  decimals: Float64Array | undefined
  /** Names as written, with prefix. */
  readonly lexical: string[] = [""]
  // By namespace first: together with it, every name could be a very long key.
  private readonly localElements: Ids = new Map()
  private readonly localAttributes: Ids = new Map()
  private readonly localNames: Name[] = []
  private known = names.length
  private index: Map<number, number[]> | undefined
  /** Per shared name id: whether the document uses it. */
  private present = new Uint8Array(names.length)
  private siblings: Int32Array | undefined
  readonly source: string
  /** Set when the table was made from the full parser's document: its node per row. */
  readonly nodes: Node[] | undefined
  /** libxml2 certainly reads the same document: it is UTF-8, and has nothing that libxml2 may object to. */
  plain = false
  /** The input the document was read from. */
  bytes: Uint8Array | undefined
  /** An attribute of the xsi namespace is present. */
  xsi = false

  constructor(source: string, capacity: number, nodes?: Node[]) {
    this.source = source
    this.nodes = nodes
    this.name = new Int32Array(capacity)
    this.qname = new Int32Array(capacity)
    this.parent = new Int32Array(capacity)
    this.end = new Int32Array(capacity)
    this.attrs = new Int32Array(capacity)
    this.flags = new Uint8Array(capacity)
    this.from = new Int32Array(capacity)
    this.to = new Int32Array(capacity)
    this.parent[0] = -1
  }

  grow() {
    const more = <A extends Int32Array | Uint8Array>(a: A): A => {
      const b = new (a.constructor as new (n: number) => A)(a.length * 2)
      b.set(a)
      return b
    }
    this.name = more(this.name)
    this.qname = more(this.qname)
    this.parent = more(this.parent)
    this.end = more(this.end)
    this.attrs = more(this.attrs)
    this.flags = more(this.flags)
    this.from = more(this.from)
    this.to = more(this.to)
  }

  /** The id for a name in this document. */
  id(namespace: string | null, local: string, attribute: boolean): number {
    const shared = (attribute ? attributeIds : elementIds).get(namespace)?.get(local)
    if (shared !== undefined) {
      this.present[shared] = 1
      return shared
    }
    const own = idsIn(attribute ? this.localAttributes : this.localElements, namespace)
    let id = own.get(local)
    if (id === undefined) {
      this.localNames.push({ namespace, local, attribute })
      own.set(local, (id = -this.localNames.length))
    }
    return id
  }

  /** Whether an element or attribute of that name occurs. */
  has(id: number): boolean {
    return this.present[id] === 1
  }

  nameOf(id: number): Name {
    return id < 0 ? this.localNames[-id - 1]! : names[id]!
  }

  /** Rules started to use a name after this document was read: give its rows the shared id. */
  adopt(id: number) {
    const { namespace, local, attribute } = names[id]!
    const ids = (attribute ? this.localAttributes : this.localElements).get(namespace)
    const own = ids?.get(local)
    if (own === undefined) return
    ids!.delete(local)
    for (let i = 0; i < this.size; i++) if (this.name[i] === own) this.name[i] = id
    this.index = undefined
    if (id >= this.present.length) {
      const more = new Uint8Array(id + 256)
      more.set(this.present)
      this.present = more
    }
    this.present[id] = 1
  }

  /** Adopt all names added since the last call. */
  sync() {
    if (this.localNames.length > 0) for (let id = this.known; id < names.length; id++) this.adopt(id)
    this.known = names.length
  }

  /** Every element (or attribute) with this name id, in document order. */
  named(id: number): ReadonlyArray<number> {
    if (!this.index) {
      this.index = new Map()
      for (let i = 1; i < this.size; i++) {
        const list = this.index.get(this.name[i]!)
        if (list) list.push(i)
        else this.index.set(this.name[i]!, [i])
      }
    }
    return this.index.get(id) ?? NONE
  }

  isAttribute(row: number): boolean {
    const p = this.parent[row]!
    return p >= 0 && row <= p + this.attrs[p]!
  }

  /** The typed value: an attribute's value, or all text inside an element. */
  value(row: number): string {
    return (this.values[row] ??= this.read(row))
  }

  private read(row: number): string {
    if (this.nodes) return row === 0 ? textOf(this.nodes[0]!) : (this.nodes[row]!.textContent ?? "")
    const from = this.from[row]!
    const to = this.to[row]!
    if (!(this.flags[row]! & ENCODED) && this.end[row]! === row + 1 + this.attrs[row]!) return this.source.slice(from, to)
    return this.isAttribute(row) ? attributeValue(this.source.slice(from, to)) : textBetween(this.source, from, to)
  }

  /** 1-based position among siblings of the same name. */
  position(row: number): number {
    if (!this.siblings) {
      const s = (this.siblings = new Int32Array(this.size))
      for (let p = 0; p < this.size; p++) {
        const end = this.end[p]!
        let c = p + 1 + this.attrs[p]!
        if (c >= end) continue
        const seen = new Map<number, number>()
        for (; c < end; c = this.end[c]!) {
          const n = (seen.get(this.name[c]!) ?? 0) + 1
          seen.set(this.name[c]!, n)
          s[c] = n
        }
      }
    }
    return this.siblings[row]!
  }
}

const NONE: ReadonlyArray<number> = []
const textOf = (node: Node): string => node.childNodes.map((c) => (c.nodeType === 1 ? c.textContent : "")).join("")

const ENTITIES: Readonly<Record<string, string>> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }
/** Only called on values whose references `checkReferences` has accepted. */
export const decodeText = (s: string) =>
  s.indexOf("&") < 0
    ? s
    : s.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-z]+));/g, (_, hex, dec, name) => (name ? ENTITIES[name]! : String.fromCodePoint(hex ? parseInt(hex, 16) : parseInt(dec, 10))))

/** An attribute's value: white space becomes spaces, unless it is written as a reference. */
export const attributeValue = (s: string) => decodeText(withSpaces(s))

const REFERENCE = /&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|lt|gt|amp|quot|apos);/y
const checkReferences = (s: string, at: number, end: number): boolean => {
  for (; at >= 0 && at < end; at = s.indexOf("&", at + 1)) {
    REFERENCE.lastIndex = at
    const m = REFERENCE.exec(s)
    if (!m) return false
    if (m[1] || m[2]) {
      const c = m[1] ? parseInt(m[1], 16) : parseInt(m[2]!, 10)
      if (!(c === 9 || c === 10 || c === 13 || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || (c >= 0x10000 && c <= 0x10ffff))) return false
    }
  }
  return true
}

/** The text of already checked markup. */
const textBetween = (s: string, from: number, to: number): string => {
  let out = ""
  let i = from
  while (i < to) {
    let lt = s.indexOf("<", i)
    if (lt < 0 || lt > to) lt = to
    if (lt > i) out += decodeText(s.slice(i, lt))
    if (lt === to) break
    if (s.startsWith("<![CDATA[", lt)) {
      const end = s.indexOf("]]>", lt)
      out += s.slice(lt + 9, end)
      i = end + 3
    } else if (s.startsWith("<!--", lt)) i = s.indexOf("-->", lt + 4) + 3
    else if (s.startsWith("<?", lt)) i = s.indexOf("?>", lt) + 2
    else {
      i = lt + 1
      for (let c = s.charCodeAt(i); c !== 62; c = s.charCodeAt(i)) i = c === 34 || c === 39 ? s.indexOf(c === 34 ? '"' : "'", i + 1) + 1 : i + 1
      i++
    }
  }
  return out
}

const MAX_DEPTH = 200
const MAX_NAME = 1000
/** URIs that are certainly valid; libxml2 checks those of namespaces, and rejects relative ones. */
const PLAIN_URI = /^(?:urn:[A-Za-z0-9-]+:[A-Za-z0-9:/._~-]+|https?:\/\/[A-Za-z0-9][A-Za-z0-9.-]*(?:\/[A-Za-z0-9/._~-]*)?)(?:#[A-Za-z0-9._~-]*)?$/
const XSI = "http://www.w3.org/2001/XMLSchema-instance"
const XML = "http://www.w3.org/XML/1998/namespace"

const DECLARATION = /^<\?xml[ \t\n]+version[ \t\n]*=[ \t\n]*(["'])1\.0\1(?:[ \t\n]+encoding[ \t\n]*=[ \t\n]*(["'])([A-Za-z0-9-]+)\2)?(?:[ \t\n]+standalone[ \t\n]*=[ \t\n]*(["'])(?:yes|no)\4)?[ \t\n]*\?>/
const ENCODINGS = /^(?:utf-8|us-ascii|iso-8859-1|iso-8859-15|windows-1252)$/i
// oxlint-disable-next-line no-control-regex
const INVALID = /[\0-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/
const SURROGATE = /[\uD800-\uDFFF]/
const LONE_SURROGATE = /[\uD800-\uDFFF]/u

// ASCII name characters: 1 = may start a name, 2 = may continue it, 3 = both. The colon is separate.
const NAME = new Uint8Array(128)
for (let c = 0; c < 128; c++) {
  if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95) NAME[c] = 3
  else if ((c >= 48 && c <= 57) || c === 45 || c === 46) NAME[c] = 2
}
/** End of the ASCII NCName at `i`, or -1. */
const ncname = (s: string, i: number): number => {
  let c = s.charCodeAt(i)
  if (!(c < 128 && NAME[c] === 3)) return -1
  do c = s.charCodeAt(++i)
  while (c < 128 && NAME[c] !== 0)
  return c < 128 ? i : -1
}

interface Resolved {
  readonly id: number
  readonly qname: number
  /** As written in the tag. */
  readonly raw: string
}

/** Namespace declarations in scope, with the names already resolved under them. */
interface Scope {
  readonly bindings: ReadonlyMap<string, string>
  /** Copying its bindings instead would be quadratic for many declarations on many elements. */
  readonly outer: Scope | undefined
  readonly elements: Map<string, Resolved>
  readonly attributes: Map<string, Resolved>
}
const scopeOf = (bindings: ReadonlyMap<string, string>, outer?: Scope): Scope => ({ bindings, outer, elements: new Map(), attributes: new Map() })

const namespaceOf = (scope: Scope | undefined, prefix: string): string | undefined => {
  for (; scope; scope = scope.outer) {
    const uri = scope.bindings.get(prefix)
    if (uri !== undefined) return uri
  }
  return undefined
}

/** Throws only if there are more tags than `maxTags`, or names that are too long. */
export const parseTree = (xml: string, maxTags = Infinity): Tree | undefined => {
  let s = xml
  if (INVALID.test(s) || (SURROGATE.test(s) && LONE_SURROGATE.test(s))) return undefined
  s = lineBreaks(s)
  const length = s.length
  let encoding: string | undefined
  let i = 0
  if (s.startsWith("<?xml") && !(NAME[s.charCodeAt(5)]! > 0)) {
    const m = DECLARATION.exec(s)
    if (!m) return undefined
    encoding = m[3]
    if (encoding !== undefined && !ENCODINGS.test(encoding)) return undefined
    i = m[0].length
  }
  // One row for 16 characters, but a long document is mostly attachments. The table grows if not.
  const t = new Tree(s, Math.min(Math.max(64, length >> 4), 1 << 20))
  t.plain = encoding === undefined || /^utf-8$/i.test(encoding)
  // "]]>" may only end a CDATA section; look closer only if it occurs at all.
  let cdataEnd = s.indexOf("]]>")
  // The next one from the current position on; searching again for every value would be quadratic.
  let amp = s.indexOf("&")
  let newline = s.indexOf("\n")
  let tab = s.indexOf("\t")

  const resolve = (scope: Scope, raw: string, attribute: boolean): Resolved | undefined => {
    const colon = raw.indexOf(":")
    const prefix = colon < 0 ? "" : raw.slice(0, colon)
    let namespace: string | null | undefined = attribute && colon < 0 ? null : prefix === "xml" ? XML : namespaceOf(scope, prefix)
    if (namespace === undefined) {
      if (prefix) return undefined
      namespace = null
    }
    if (prefix === "xmlns") return undefined
    if (raw.length > MAX_NAME) t.plain = false
    if (attribute && namespace === XSI) t.xsi = true
    const r = { id: t.id(namespace, raw.slice(colon + 1), attribute), qname: t.lexical.length, raw }
    t.lexical.push(raw)
    ;(attribute ? scope.attributes : scope.elements).set(raw, r)
    return r
  }

  let scope = scopeOf(new Map())
  const scopes: Scope[] = []
  const open: string[] = []
  let depth = 0
  let current = 0
  let rootSeen = false
  let size = 1
  let tags = countInText(s, maxTags)
  // For the attributes of the current tag.
  let declarations: Map<string, string> | undefined
  const raws: string[] = []
  const starts: number[] = []
  const stops: number[] = []

  while (i < length) {
    let lt = s.indexOf("<", i)
    if (lt < 0) lt = length
    if (lt > i) {
      if (depth === 0) {
        for (let k = i; k < lt; k++) {
          const c = s.charCodeAt(k)
          if (c !== 32 && c !== 10 && c !== 9) return undefined
        }
      } else {
        const f = t.flags[current]!
        let more = f & (TEXT | TEXTS) ? TEXTS : TEXT
        if (!(f & NOT_BLANK)) {
          for (let k = i; k < lt; k++) {
            const c = s.charCodeAt(k)
            if (c !== 32 && c !== 10 && c !== 9) {
              more |= NOT_BLANK
              break
            }
          }
        }
        // Inside blank text there is nothing to decode.
        if ((more | f) & NOT_BLANK) {
          if (amp >= 0 && amp < i) amp = s.indexOf("&", i)
          if (amp >= 0 && amp < lt) {
            if (!checkReferences(s, amp, lt)) return undefined
            more |= ENCODED
          }
          if (cdataEnd >= 0 && cdataEnd < i) cdataEnd = s.indexOf("]]>", i)
          if (cdataEnd >= 0 && cdataEnd < lt) return undefined
        }
        t.flags[current] = f | more
      }
      i = lt
      if (i === length) break
    }
    let c = s.charCodeAt(i + 1)
    if (c === 47) {
      // End tag.
      if (depth === 0) return undefined
      const raw = open[--depth]!
      if (!s.startsWith(raw, i + 2)) return undefined
      let k = i + 2 + raw.length
      c = s.charCodeAt(k)
      while (c === 32 || c === 10 || c === 9) c = s.charCodeAt(++k)
      if (c !== 62) return undefined
      if (depth === 0) t.to[0] = k + 1
      t.to[current] = i
      t.end[current] = size
      current = t.parent[current]!
      scope = scopes[depth]!
      i = k + 1
      continue
    }
    if (c === 33) {
      if (s.startsWith("<!--", i)) {
        const end = s.indexOf("--", i + 4)
        if (end < 0 || s.charCodeAt(end + 2) !== 62) return undefined
        checkTags(++tags, maxTags)
        if (depth > 0) t.flags[current]! |= ENCODED
        i = end + 3
        continue
      }
      if (depth > 0 && s.startsWith("<![CDATA[", i)) {
        const end = s.indexOf("]]>", i + 9)
        if (end < 0) return undefined
        // Text around a CDATA section is one run, which this parser does not track.
        t.flags[current]! |= TEXTS | ENCODED | CDATA
        if (/[^ \t\n]/.test(s.slice(i + 9, end))) t.flags[current]! |= NOT_BLANK
        i = end + 3
        continue
      }
      return undefined
    }
    if (c === 63) {
      const e = ncname(s, i + 2)
      if (e < 0 || s.slice(i + 2, e).toLowerCase() === "xml") return undefined
      if (e - i > MAX_NAME) t.plain = false
      const end = s.indexOf("?>", e)
      if (end < 0 || (end !== e && !(s.charCodeAt(e) === 32 || s.charCodeAt(e) === 10 || s.charCodeAt(e) === 9))) return undefined
      if (depth > 0) t.flags[current]! |= ENCODED
      checkTags(++tags, maxTags)
      i = end + 2
      continue
    }

    // Start tag.
    if (depth === 0 && rootSeen) return undefined
    if (depth >= MAX_DEPTH) return undefined
    if (!rootSeen) t.from[0] = i
    rootSeen = true
    let k = ncname(s, i + 1)
    if (k < 0) return undefined
    if (s.charCodeAt(k) === 58 && (k = ncname(s, k + 1)) < 0) return undefined
    checkName(k - i - 1)
    checkTags(++tags, maxTags)
    const raw = s.slice(i + 1, k)
    // Attribute values may not contain the next "<".
    let next = s.indexOf("<", k)
    if (next < 0) next = length
    raws.length = 0
    declarations = undefined
    let empty = false
    const first = tags
    for (;;) {
      c = s.charCodeAt(k)
      if (c === 62) break
      const before = k
      while (c === 32 || c === 10 || c === 9) c = s.charCodeAt(++k)
      if (c === 62) break
      if (c === 47) {
        if (s.charCodeAt(k + 1) !== 62) return undefined
        empty = true
        k++
        break
      }
      if (k === before) return undefined
      const start = k
      if ((k = ncname(s, k)) < 0) return undefined
      if (s.charCodeAt(k) === 58 && (k = ncname(s, k + 1)) < 0) return undefined
      checkName(k - start)
      checkTags(++tags, maxTags)
      checkAttributes(tags - first)
      const attribute = s.slice(start, k)
      c = s.charCodeAt(k)
      while (c === 32 || c === 10 || c === 9) c = s.charCodeAt(++k)
      if (c !== 61) return undefined
      c = s.charCodeAt(++k)
      while (c === 32 || c === 10 || c === 9) c = s.charCodeAt(++k)
      if (c !== 34 && c !== 39) return undefined
      const from = k + 1
      k = s.indexOf(c === 34 ? '"' : "'", from)
      if (k < 0 || k > next) return undefined
      if (attribute.startsWith("xmlns") && (attribute.length === 5 || attribute.charCodeAt(5) === 58)) {
        checkName(k - from)
        const uri = s.slice(from, k)
        const prefix = attribute.slice(6)
        // Everything else is rare, or an error.
        if (!/^[A-Za-z0-9:/.#_~?=%@!$,;*()'+-]+$/.test(uri)) return undefined
        if (prefix.length > MAX_NAME || !PLAIN_URI.test(uri)) t.plain = false
        if (prefix === "xml" || prefix === "xmlns" || uri === XML || uri === "http://www.w3.org/2000/xmlns/") return undefined
        declarations ??= new Map()
        if (declarations.has(prefix)) return undefined
        declarations.set(prefix, uri)
      } else {
        starts[raws.length] = from
        stops[raws.length] = k
        raws.push(attribute)
      }
      k++
    }
    scopes[depth] = scope
    if (declarations) scope = scopeOf(declarations, scope)
    const name = scope.elements.get(raw) ?? resolve(scope, raw, false)
    if (!name) return undefined
    while (size + raws.length + 1 > t.name.length) t.grow()
    const row = size++
    t.name[row] = name.id
    t.qname[row] = name.qname
    t.parent[row] = current
    t.attrs[row] = raws.length
    // Comparing each with all others is quickest for the few that elements usually have.
    const seen = raws.length > 16 ? new Set<number>() : undefined
    for (let a = 0; a < raws.length; a++) {
      const r = scope.attributes.get(raws[a]!) ?? resolve(scope, raws[a]!, true)
      if (!r) return undefined
      if (seen) {
        if (seen.has(r.id)) return undefined
        seen.add(r.id)
      } else for (let b = row + 1; b < size; b++) if (t.name[b] === r.id) return undefined
      const from = starts[a]!
      const to = stops[a]!
      if (amp >= 0 && amp < from) amp = s.indexOf("&", from)
      if (newline >= 0 && newline < from) newline = s.indexOf("\n", from)
      if (tab >= 0 && tab < from) tab = s.indexOf("\t", from)
      if (amp >= 0 && amp < to && !checkReferences(s, amp, to)) return undefined
      if ((amp >= 0 && amp < to) || (newline >= 0 && newline < to) || (tab >= 0 && tab < to)) t.flags[size] = ENCODED
      t.name[size] = r.id
      t.qname[size] = r.qname
      t.parent[size] = row
      t.from[size] = from
      t.to[size] = to
      t.end[size] = ++size
    }
    i = k + 1
    t.from[row] = i
    if (empty) {
      t.to[row] = i
      if (depth === 0) t.to[0] = i
      t.end[row] = size
      scope = scopes[depth]!
    } else {
      open[depth++] = raw
      current = row
    }
  }
  if (depth !== 0 || !rootSeen) return undefined
  t.end[0] = t.size = size
  return t
}

const XMLNS = "http://www.w3.org/2000/xmlns/"

/** The same table for a document read by the full parser. */
export const treeOf = (doc: Document): Tree => {
  const nodes: Node[] = [doc]
  const t = new Tree("", 256, nodes)
  const lexical = new Map<string, number>()
  const add = (node: Element | Attr, parent: number) => {
    const row = t.size++
    if (row >= t.name.length) t.grow()
    const attribute = node.nodeType === 2
    const raw = node.nodeName
    let q = lexical.get(raw)
    if (q === undefined) {
      lexical.set(raw, (q = t.lexical.length))
      t.lexical.push(raw)
    }
    nodes.push(node)
    t.name[row] = t.id(node.namespaceURI, node.localName, attribute)
    t.qname[row] = q
    t.parent[row] = parent
    return row
  }
  const walk = (el: Element, parent: number) => {
    const row = add(el, parent)
    for (const a of el.attributes) {
      if (a.namespaceURI === XMLNS) continue
      const r = add(a, row)
      t.attrs[row]!++
      t.end[r] = r + 1
    }
    for (const c of el.childNodes) {
      if (c.nodeType === 1) walk(c as Element, row)
      else if (c.nodeType === 3) t.flags[row]! |= t.flags[row]! & TEXT ? TEXTS : TEXT
    }
    t.end[row] = t.size
  }
  for (const c of doc.childNodes) if (c.nodeType === 1) walk(c as Element, 0)
  t.end[0] = t.size
  return t
}
