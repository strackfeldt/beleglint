// XML Schema validation of ordinary documents, straight from the .xsd files.
//
// The answer is either "certainly valid" or "ask libxml2": libxml2 decides every other case and
// writes the messages, except for a few values that it does not check. So a construct or value that is
// missing here costs time, never correctness; what must not happen is accepting something invalid. Checks are therefore stricter than
// the specification wherever that keeps them simple (no surrounding white space, no time zones, ...).
import type { XsdStep } from "../types.ts"
import { isAboutValue, isAnyURI, normalizeSpace } from "./text.ts"
import { CDATA, nameId, NOT_BLANK, parseTree, TEXTS, workOn, type Tree } from "./tree.ts"

const XSD = "http://www.w3.org/2001/XMLSchema"
const XSI_LOCATION = nameId("http://www.w3.org/2001/XMLSchema-instance", "schemaLocation", true)

const UNSUPPORTED = Symbol()
const unsupported = (): never => {
  throw UNSUPPORTED
}

type Check = (value: string) => boolean

interface Attribute {
  readonly check: Check
  readonly required: boolean
}
type Particle = ElementParticle | GroupParticle
interface Occurs {
  readonly min: number
  readonly max: number
}
interface ElementParticle extends Occurs {
  readonly kind: "element"
  readonly name: number
  /** Undefined: not supported. */
  readonly type: () => Type | undefined
}
interface GroupParticle extends Occurs {
  readonly kind: "sequence" | "choice"
  readonly items: ReadonlyArray<Particle>
  /** Names an occurrence can start with. */
  readonly starts: ReadonlySet<number>
  readonly canBeEmpty: boolean
}
interface Type {
  readonly attributes: ReadonlyMap<number, Attribute>
  readonly required: number
  readonly text: Check | undefined
  readonly children: Particle | undefined
}

// ---------------------------------------------------------------------------------------------
// Built-in types

const isDate = (s: string): boolean => {
  const m = /^([1-9]\d{3})-(\d\d)-(\d\d)(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d)?$/.exec(s)
  return m !== null && +m[2]! >= 1 && +m[2]! <= 12 && +m[3]! >= 1 && +m[3]! <= new Date(Date.UTC(+m[1]!, +m[2]!, 0)).getUTCDate()
}
const isTime = (s: string): boolean => /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(s)

/** 0-63 for the characters of the alphabet, 64 for white space. */
const BASE64 = new Uint8Array(128).fill(255)
;[..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].forEach((c, i) => (BASE64[c.charCodeAt(0)] = i))
BASE64[32] = BASE64[13] = BASE64[10] = BASE64[9] = 64

const isBase64 = (s: string): boolean => {
  let end = s.length
  while (end > 0 && s.charCodeAt(end - 1) <= 32) end--
  let padding = 0
  while (padding < 2 && s.charCodeAt(end - 1) === 61) {
    end--
    padding++
  }
  let count = 0
  let last = 0
  for (let i = 0; i < end; i++) {
    const c = s.charCodeAt(i)
    const v = c < 128 ? BASE64[c]! : 255
    if (v < 64) {
      count++
      last = v
    } else if (v !== 64) return false
  }
  // The bits that padding leaves over must be zero.
  return (count + padding) % 4 === 0 && (padding === 0 || (last & (padding === 2 ? 15 : 3)) === 0)
}

const isAnything: Check = () => true
/** Text without anything that white space normalisation would change. */
const isPlain: Check = (s) => {
  let previous = 32
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 32 || (c === 32 && previous === 32)) return false
    previous = c
  }
  return s.length === 0 || previous !== 32
}

const BUILT_IN: Readonly<Record<string, Check>> = {
  string: isAnything,
  normalizedString: isAnything,
  token: isAnything,
  language: (s) => /^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*$/.test(s),
  boolean: (s) => s === "true" || s === "false" || s === "1" || s === "0",
  decimal: (s) => s.length <= 24 && /^[+-]?\d+(?:\.\d*)?$/.test(s),
  date: isDate,
  time: isTime,
  dateTime: (s) => s[10] === "T" && isDate(s.slice(0, 10)) && isTime(s.slice(11)),
  anyURI: isAnyURI,
  base64Binary: isBase64,
}

// ---------------------------------------------------------------------------------------------
// Schema documents

interface SchemaFile {
  readonly tree: Tree
  readonly path: string
  readonly target: string
  readonly qualified: boolean
  readonly prefixes: ReadonlyMap<string, string>
  /** Top-level components by kind and name. */
  readonly components: ReadonlyMap<string, number>
  /** Namespace → path. */
  readonly imports: ReadonlyMap<string, string>
}

const resolvePath = (from: string, href: string) => {
  const parts = from.split("/").slice(0, -1)
  for (const part of href.split("/")) {
    if (part === "..") parts.pop()
    else if (part !== "." && part !== "") parts.push(part)
  }
  return parts.join("/")
}

/** Files a schema document refers to. */
export const schemaLocations = (path: string, source: string): string[] => [...source.matchAll(/\sschemaLocation\s*=\s*["']([^"']+)["']/g)].map((m) => resolvePath(path, m[1]!))

/** The files of a step that its schema refers to, directly or not, starting with the schema. */
export const reachableFiles = (step: XsdStep, read: (path: string) => string): string[] => {
  const found = [step.schema]
  for (const path of found) for (const p of schemaLocations(path, read(path))) if (step.files.includes(p) && !found.includes(p)) found.push(p)
  return found
}

const attribute = (t: Tree, row: number, name: string): string | undefined => {
  for (let a = row + 1; a <= row + t.attrs[row]!; a++) if (t.lexical[t.qname[a]!] === name) return t.value(a)
  return undefined
}

/** Child elements in the XML Schema namespace, without annotations. */
const childrenOf = (t: Tree, row: number): Array<{ row: number; kind: string }> => {
  const out: Array<{ row: number; kind: string }> = []
  for (let c = row + 1 + t.attrs[row]!; c < t.end[row]!; c = t.end[c]!) {
    const { namespace, local } = t.nameOf(t.name[c]!)
    if (namespace !== XSD) unsupported()
    if (local !== "annotation") out.push({ row: c, kind: local })
  }
  return out
}

const onlyAttributes = (t: Tree, row: number, allowed: ReadonlyArray<string>) => {
  for (let a = row + 1; a <= row + t.attrs[row]!; a++) if (!allowed.includes(t.lexical[t.qname[a]!]!)) unsupported()
}

const readSchema = (path: string, source: string): SchemaFile => {
  const tree = parseTree(source) ?? unsupported()
  const root = tree.nameOf(tree.name[1]!)
  if (root.namespace !== XSD || root.local !== "schema") unsupported()
  onlyAttributes(tree, 1, ["targetNamespace", "elementFormDefault", "attributeFormDefault", "version", "id", "xml:lang"])
  const target = attribute(tree, 1, "targetNamespace") ?? unsupported()
  if ((attribute(tree, 1, "attributeFormDefault") ?? "unqualified") !== "unqualified") unsupported()
  // Prefixes are declared on the root only.
  if (tree.source.indexOf("xmlns", tree.from[1]) >= 0) unsupported()
  const prefixes = new Map([...tree.source.slice(tree.from[0], tree.from[1]).matchAll(/\sxmlns(?::([^\s=]+))?\s*=\s*["']([^"']*)["']/g)].map((m) => [m[1] ?? "", m[2]!]))
  const components = new Map<string, number>()
  const imports = new Map<string, string>()
  for (const { row, kind } of childrenOf(tree, 1)) {
    if (kind === "import") {
      const location = attribute(tree, row, "schemaLocation")
      if (location) imports.set(attribute(tree, row, "namespace") ?? "", resolvePath(path, location))
    } else if (kind === "element" || kind === "complexType" || kind === "simpleType") components.set(`${kind} ${attribute(tree, row, "name")}`, row)
    else unsupported()
  }
  return { tree, path, target, qualified: attribute(tree, 1, "elementFormDefault") === "qualified", prefixes, components, imports }
}

// ---------------------------------------------------------------------------------------------
// Validation

const matchOnce = (t: Tree, group: GroupParticle, child: number, end: number): number => {
  if (group.kind === "sequence") {
    for (const item of group.items) {
      child = match(t, item, child, end)
      if (child < 0) return -1
    }
    return child
  }
  const item = group.items.find((p) => (p.kind === "element" ? p.name === t.name[child] : p.starts.has(t.name[child]!)))
  return item ? match(t, item, child, end) : -1
}

/** Match as many occurrences as there are; returns the first child after them, or -1. */
const match = (t: Tree, p: Particle, child: number, end: number): number => {
  let count = 0
  if (p.kind === "element") {
    while (count < p.max && child < end && t.name[child] === p.name) {
      if (!isValid(t, child, p.type())) return -1
      child = t.end[child]!
      count++
    }
    return count >= p.min ? child : -1
  }
  while (count < p.max && child < end && p.starts.has(t.name[child]!)) {
    const next = matchOnce(t, p, child, end)
    if (next <= child) return -1
    child = next
    count++
  }
  return count >= p.min || p.canBeEmpty ? child : -1
}

const isValid = (t: Tree, row: number, type: Type | undefined): boolean => {
  if (!type) return false
  let required = 0
  const content = row + 1 + t.attrs[row]!
  for (let a = row + 1; a < content; a++) {
    if (t.name[a] === XSI_LOCATION && t.parent[row] === 0) continue
    const declared = type.attributes.get(t.name[a]!)
    if (!declared || !declared.check(t.value(a))) return false
    if (declared.required) required++
  }
  if (required !== type.required) return false
  const end = t.end[row]!
  const flags = t.flags[row]!
  if (type.text) return content === end && (flags & TEXTS) === 0 && type.text(t.value(row))
  // An element that must be empty cannot even contain white space.
  if (!type.children) return content === end && t.value(row) === ""
  return (flags & (NOT_BLANK | CDATA)) === 0 && match(t, type.children, content, end) === end
}

// ---------------------------------------------------------------------------------------------
// What the schema files say, in a form that can be stored (see image.ts)

/** A built-in type, by name; with facets only if its value is its text. */
export interface CheckInfo {
  readonly type: string
  readonly facets?: { readonly values: ReadonlyArray<string>; readonly min: number; readonly max: number | null }
  readonly fixed?: string
}
export type ParticleInfo =
  /** `type` is a key for SchemaSource.type. */
  | { readonly kind: "element"; readonly namespace: string | null; readonly local: string; readonly type: string; readonly min: number; readonly max: number | null }
  | { readonly kind: "sequence" | "choice"; readonly items: ReadonlyArray<ParticleInfo>; readonly min: number; readonly max: number | null }
export interface TypeInfo {
  readonly attributes: ReadonlyArray<{ readonly name: string; readonly check: CheckInfo | null; readonly required: boolean }>
  readonly text?: CheckInfo
  readonly children?: ParticleInfo
}

/** Undefined, wherever it is returned: something is not supported. */
export interface SchemaSource {
  /** The key of the type of a document element. */
  readonly root: (namespace: string | null, local: string) => string | undefined
  readonly type: (key: string) => TypeInfo | undefined
  /** Whether libxml2 has loaded a schema for the namespace. */
  readonly knows: (namespace: string) => boolean
}

/** Runs `f`; undefined if it meets something unsupported. */
const attempt = <A>(f: () => A): A | undefined => {
  try {
    return f()
  } catch (e) {
    if (e === UNSUPPORTED) return undefined
    throw e
  }
}

/** Reads schema files as they are needed. @param read the text of a schema file */
export const schemaFiles = (step: XsdStep, read: (path: string) => string): SchemaSource => {
  const files = new Map<string, SchemaFile | undefined>()
  const fileAt = (path: string): SchemaFile => {
    if (!files.has(path)) {
      const source = read(path)
      files.set(path, attempt(() => readSchema(path, source)))
    }
    return files.get(path) ?? unsupported()
  }

  /** Resolve a name as written in `from`. */
  const nameIn = (from: SchemaFile, qname: string) => {
    const colon = qname.indexOf(":")
    return { namespace: from.prefixes.get(colon < 0 ? "" : qname.slice(0, colon)) ?? unsupported(), local: qname.slice(colon + 1) }
  }
  const find = (from: SchemaFile, kind: string, qname: string): { file: SchemaFile; row: number; key: string } | undefined => {
    const { namespace, local } = nameIn(from, qname)
    const file = namespace === from.target ? from : fileAt(from.imports.get(namespace) ?? unsupported())
    if (file.target !== namespace) unsupported()
    const row = file.components.get(`${kind} ${local}`)
    return row === undefined ? undefined : { file, row, key: `${kind} {${namespace}}${local}` }
  }
  const types = new Map<string, TypeInfo | undefined>()

  const typeNamed = (from: SchemaFile, qname: string): TypeInfo => {
    const { namespace, local } = nameIn(from, qname)
    if (namespace === XSD) return { attributes: [], text: { type: Object.hasOwn(BUILT_IN, local) ? local : unsupported() } }
    const found = find(from, "complexType", qname) ?? find(from, "simpleType", qname) ?? unsupported()
    if (!types.has(found.key)) types.set(found.key, attempt(() => typeAt(found.file, found.row)))
    return types.get(found.key) ?? unsupported()
  }

  const simpleTypeAt = (file: SchemaFile, row: number): CheckInfo => {
    const [restriction, ...rest] = childrenOf(file.tree, row)
    if (restriction?.kind !== "restriction" || rest.length > 0) return unsupported()
    const base = typeNamed(file, attribute(file.tree, restriction.row, "base") ?? unsupported())
    return restrict(file, base.text ?? unsupported(), childrenOf(file.tree, restriction.row))
  }

  const restrict = (file: SchemaFile, base: CheckInfo, facets: ReadonlyArray<{ row: number; kind: string }>): CheckInfo => {
    let min = 0
    let max: number | null = null
    const values: string[] = []
    for (const { row, kind } of facets) {
      const value = attribute(file.tree, row, "value") ?? unsupported()
      if (kind === "minLength") min = +value
      else if (kind === "maxLength") max = +value
      else if (kind === "enumeration") values.push(value)
      else unsupported()
    }
    if (facets.length === 0) return base
    if (base.facets || BUILT_IN[base.type] !== isAnything) unsupported()
    return { type: base.type, facets: { values, min, max } }
  }

  const attributesAt = (file: SchemaFile, rows: ReadonlyArray<{ row: number; kind: string }>, inherited: TypeInfo["attributes"]): TypeInfo["attributes"] => {
    const attributes = new Map(inherited.map((a) => [a.name, a]))
    const t = file.tree
    for (const { row, kind } of rows) {
      if (kind !== "attribute") unsupported()
      onlyAttributes(t, row, ["name", "type", "use", "fixed", "id"])
      if (childrenOf(t, row).length > 0) unsupported()
      const name = attribute(t, row, "name") ?? unsupported()
      const use = attribute(t, row, "use") ?? "optional"
      if (use === "prohibited") attributes.delete(name)
      else {
        const type = attribute(t, row, "type") ?? unsupported()
        const check = attempt(() => typeNamed(file, type).text) ?? null
        const fixed = attribute(t, row, "fixed")
        attributes.set(name, { name, check: check && fixed !== undefined ? { ...check, fixed } : check, required: use === "required" })
      }
    }
    return [...attributes.values()]
  }

  const typeAt = (file: SchemaFile, row: number): TypeInfo => {
    const t = file.tree
    onlyAttributes(t, row, ["name", "id"])
    if (t.nameOf(t.name[row]!).local === "simpleType") return { attributes: [], text: simpleTypeAt(file, row) }
    const [first, ...rest] = childrenOf(t, row)
    if (!first) return { attributes: [] }
    if (first.kind === "simpleContent") {
      const [derivation] = childrenOf(t, first.row)
      if (!derivation || rest.length > 0) return unsupported()
      const base = typeNamed(file, attribute(t, derivation.row, "base") ?? unsupported())
      const text = base.text ?? unsupported()
      const parts = childrenOf(t, derivation.row)
      const facets = parts.filter((p) => p.kind !== "attribute")
      if (facets.length > 0 && derivation.kind !== "restriction") unsupported()
      return { attributes: attributesAt(file, parts.filter((p) => p.kind === "attribute"), base.attributes), text: restrict(file, text, facets) }
    }
    if (first.kind !== "sequence" && first.kind !== "choice") return unsupported()
    return { attributes: attributesAt(file, rest, []), children: particleAt(file, first) }
  }

  const occursAt = (t: Tree, row: number) => {
    const max = attribute(t, row, "maxOccurs") ?? "1"
    return { min: +(attribute(t, row, "minOccurs") ?? "1"), max: max === "unbounded" ? null : +max }
  }

  const particleAt = (file: SchemaFile, { row, kind }: { row: number; kind: string }): ParticleInfo => {
    const t = file.tree
    if (kind === "element") {
      const ref = attribute(t, row, "ref")
      onlyAttributes(t, row, [ref === undefined ? "name" : "ref", ...(ref === undefined ? ["type"] : []), "minOccurs", "maxOccurs", "id"])
      const { namespace, local } = ref === undefined ? { namespace: file.qualified ? file.target : null, local: attribute(t, row, "name") ?? unsupported() } : nameIn(file, ref)
      return { kind, namespace, local, type: `${row} ${file.path}`, ...occursAt(t, row) }
    }
    if (kind !== "sequence" && kind !== "choice") return unsupported()
    onlyAttributes(t, row, ["minOccurs", "maxOccurs", "id"])
    return { kind, items: childrenOf(t, row).map((c) => particleAt(file, c)), ...occursAt(t, row) }
  }

  /** The type of an element declaration, or of the one it refers to. */
  const typeOfElement = (file: SchemaFile, row: number): TypeInfo => {
    const t = file.tree
    const ref = attribute(t, row, "ref")
    if (ref !== undefined) {
      const found = find(file, "element", ref) ?? unsupported()
      onlyAttributes(found.file.tree, found.row, ["name", "type", "id"])
      return typeOfElement(found.file, found.row)
    }
    const named = attribute(t, row, "type")
    const [inline, ...rest] = childrenOf(t, row)
    if (rest.length > 0 || (named !== undefined) === (inline !== undefined)) return unsupported()
    if (named !== undefined) return typeNamed(file, named)
    return inline!.kind === "complexType" || inline!.kind === "simpleType" ? typeAt(file, inline!.row) : unsupported()
  }

  return {
    root: (namespace, local) =>
      attempt(() => {
        const file = fileAt(step.schema)
        const row = namespace === file.target ? file.components.get(`element ${local}`) : undefined
        if (row === undefined) return undefined
        onlyAttributes(file.tree, row, ["name", "type", "id"])
        return `${row} ${file.path}`
      }),
    type: (key) =>
      attempt(() => {
        const space = key.indexOf(" ")
        return typeOfElement(fileAt(key.slice(space + 1)), +key.slice(0, space))
      }),
    knows: (namespace) => [...files.values()].some((f) => f && (f.target === namespace || f.imports.has(namespace))),
  }
}

// ---------------------------------------------------------------------------------------------

export interface FastSchema {
  /** Whether a document is certainly valid. */
  readonly isValid: (tree: Tree) => boolean
  /** Values that libxml2 accepts and XML Schema, as KoSIT's validator reads it, does not: of xs:base64Binary and xs:anyURI, and with a maximum length. */
  readonly errors: (tree: Tree, report: (error: { readonly message: string; readonly line?: number; /** The place and value, as valueOfError gives them for libxml2's error. */ readonly same: string }) => void) => void
}

/** The element or attribute and the value that an error of libxml2 is about. Messages differ in the white space of values. */
export const valueOfError = (message: string): string | undefined => {
  if (!isAboutValue(message)) return undefined
  const m = /^(Element '[^']*'(?:, attribute '[^']*')?: )'([^]*)' is not a valid value of /.exec(message)
  return m ? m[1]! + normalizeSpace(m[2]!) : undefined
}

/** The maximum length for the checks that have one. */
const maxLengths = new WeakMap<Check, number>()

const checkOf = ({ type, facets, fixed }: CheckInfo): Check => {
  let check = BUILT_IN[type]!
  if (facets) {
    const { min } = facets
    const max = facets.max ?? Infinity
    const values = new Set(facets.values)
    // Lengths count characters, not UTF-16 units.
    // Surrogates are left to `errors` below.
    check = (s) => isPlain(s) && (values.size === 0 || values.has(s)) && s.length >= min && s.length <= max && !/[\uD800-\uDFFF]/.test(s)
    if (max !== Infinity) maxLengths.set(check, max)
  }
  if (fixed === undefined) return check
  const other = check
  return (s) => s === fixed && other(s)
}

export const compileSchema = (source: SchemaSource): FastSchema => {
  const types = new Map<string, Type | undefined>()
  const typeOf = (key: string): Type | undefined => {
    if (!types.has(key)) {
      const info = source.type(key)
      types.set(key, info && {
        attributes: new Map(info.attributes.map((a) => [nameId(null, a.name, true), { check: a.check ? checkOf(a.check) : () => false, required: a.required }])),
        required: info.attributes.filter((a) => a.required).length,
        text: info.text && checkOf(info.text),
        children: info.children && particleOf(info.children),
      })
    }
    return types.get(key)
  }

  const isEmptiable = (p: Particle) => p.min === 0 || (p.kind !== "element" && p.canBeEmpty)
  const particleOf = (info: ParticleInfo): Particle => {
    const { min } = info
    const max = info.max ?? Infinity
    if (info.kind === "element") {
      const { type: key } = info
      let type: { readonly value: Type | undefined } | undefined
      return { kind: "element", name: nameId(info.namespace, info.local), type: () => (type ??= { value: typeOf(key) }).value, min, max }
    }
    const { kind } = info
    const items = info.items.map(particleOf)
    const starts = new Set<number>()
    for (const p of items) {
      if (p.kind === "element") starts.add(p.name)
      else for (const n of p.starts) starts.add(n)
      if (kind === "sequence" && !isEmptiable(p)) break
    }
    return { kind, items, starts, canBeEmpty: kind === "sequence" ? items.every(isEmptiable) : items.some(isEmptiable), min, max }
  }

  /** libxml2 would load schemas for namespaces it does not know yet. */
  const isKnownLocation = (t: Tree): boolean => {
    for (let a = 2; a < 2 + t.attrs[1]!; a++) {
      if (t.name[a] !== XSI_LOCATION) continue
      let isNamespace = true
      for (const [part] of t.value(a).matchAll(/[^ \t\n]+/g)) {
        if (isNamespace && !source.knows(part)) return false
        isNamespace = !isNamespace
      }
      if (!isNamespace) return false
    }
    return true
  }

  const isValidDocument = (t: Tree): boolean => {
    if (!t.plain || t.nodes) return false
    workOn(t)
    try {
      const { namespace, local } = t.nameOf(t.name[1]!)
      const root = source.root(namespace, local)
      return root !== undefined && isKnownLocation(t) && isValid(t, 1, typeOf(root))
    } finally {
      workOn(undefined)
    }
  }

  const typesOfChildren = new Map<Type, Map<number, () => Type | undefined>>()
  const childrenOfType = (type: Type) => {
    let found = typesOfChildren.get(type)
    if (!found) {
      typesOfChildren.set(type, (found = new Map()))
      const add = (p: Particle): void => (p.kind === "element" ? void found!.set(p.name, p.type) : p.items.forEach(add))
      if (type.children) add(type.children)
    }
    return found
  }
  const errors: FastSchema["errors"] = (t, report) => {
    // Elements come in the order of the document, so each line is only counted once.
    let line = 1
    let next = t.source.indexOf("\n")
    const lineOf = (row: number) => {
      for (; next >= 0 && next < t.from[row]!; next = t.source.indexOf("\n", next + 1)) line++
      return line
    }
    const check = (row: number, element: number, check: Check | undefined) => {
      const max = check && maxLengths.get(check)
      if (check !== isBase64 && check !== isAnyURI && max === undefined) return
      const value = t.value(row)
      const length = max === undefined ? 0 : normalizeSpace(value).length
      const other = check === isBase64 ? /[^A-Za-z0-9+/= \t\n\r]/u.exec(value)?.[0] : undefined
      // Xerces counts UTF-16 units, libxml2 characters, of which each has at most two units.
      if (max !== undefined ? length <= max || length > 2 * max || [...normalizeSpace(value)].length > max : check === isBase64 ? other === undefined : isAnyURI(value)) return
      const { namespace, local } = t.nameOf(t.name[element]!)
      const line = t.nodes ? undefined : lineOf(element)
      const where = `Element '${namespace ? `{${namespace}}` : ""}${local}'${row === element ? "" : `, attribute '${t.nameOf(t.name[row]!).local}'`}`
      const what = max !== undefined ? `'${value}' is longer than the ${max} characters that are allowed. Characters such as emoji count as two.` : other === undefined ? `'${value}' is not a valid value of the atomic type 'xs:anyURI'.` : `The value contains '${other}', which is not allowed in the atomic type 'xs:base64Binary'.`
      report({ message: `${where}: ${what}`, same: `${where}: ${normalizeSpace(value)}`, ...(line ? { line } : {}) })
    }
    const visit = (row: number, type: Type | undefined) => {
      if (!type) return
      for (let a = row + 1; a <= row + t.attrs[row]!; a++) check(a, row, type.attributes.get(t.name[a]!)?.check)
      check(row, row, type.text)
      if (!type.children) return
      const types = childrenOfType(type)
      for (let c = row + 1 + t.attrs[row]!; c < t.end[row]!; c = t.end[c]!) visit(c, types.get(t.name[c]!)?.())
    }
    workOn(t)
    try {
      if (t.size < 2) return
      const { namespace, local } = t.nameOf(t.name[1]!)
      const root = source.root(namespace, local)
      if (root !== undefined) visit(1, typeOf(root))
    } finally {
      workOn(undefined)
    }
  }

  return { isValid: isValidDocument, errors }
}
