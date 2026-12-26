// Asserts that can never fail, or never hold, in an invoice that is valid against the XML Schema of its
// profile. Schematron only runs on those, so for example a rule that wants exactly one seller cannot
// fail where the schema wants the same. No corpus can reach these; all others are gaps in the corpus.
//
// The tests are evaluated on the schema instead of a document: with how often each element can occur,
// which attributes it must have, and which values. The answer is whether the test can be true and whether
// it can be false. Whatever is not known here can be both, so nothing is called impossible by mistake.
// The comparison fails if one of these does happen.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseXmlDocument, type Element } from "slimdom"
import type { RuleSet } from "beleglint"
import { parseXPath, type Ast, type Step } from "../../core/src/fast/parse.ts"
import { RULES_DIR } from "./compare.ts"

const XS = "http://www.w3.org/2001/XMLSchema"
const SCH = "http://purl.oclc.org/dsdl/schematron"

/** An element at one place of the invoice, or an attribute. */
interface Place {
  readonly name: string
  readonly parent: Place | undefined
  readonly min: number
  readonly max: number
  readonly attributes: ReadonlyMap<string, Place>
  /** The only texts it can have, exactly. */
  readonly values: ReadonlyArray<string> | undefined
  children: ReadonlyArray<Place>
}
interface Truth {
  readonly t: boolean
  readonly f: boolean
}
const EITHER: Truth = { t: true, f: true }
const always = (is: boolean): Truth => ({ t: is, f: !is })
const UNKNOWN = Symbol()
const unknown = (): never => {
  throw UNKNOWN
}
const orElse = <A>(f: () => A, other: A): A => {
  try {
    return f()
  } catch (e) {
    if (e !== UNKNOWN) throw e
    return other
  }
}

/** Reads a rule file by its path in the manifest. */
type Read = (path: string) => string
const fromRules: Read = (path) => readFileSync(join(RULES_DIR, "data", path), "utf8")

/** The invoice that a schema describes. Sequences and choices of elements are all that these schemas have. */
const placesOf = (rs: RuleSet, guidelines: ReadonlyArray<string>, source: Read): Place => {
  const xsd = rs.steps.find((s) => s.kind === "xsd")!
  const read = (path: string) => parseXmlDocument(source(path)).documentElement!
  const types = new Map<string, Element>()
  for (const schema of [...new Set([xsd.schema, ...xsd.files])].map(read))
    for (const c of schema.children) if (/^(?:complex|simple)Type$/.test(c.localName)) types.set(`${schema.getAttribute("targetNamespace")} ${c.getAttribute("name")}`, c)
  const within = (e: Element | undefined, name: string) => e?.children.find((c) => c.namespaceURI === XS && c.localName === name)
  const typeNamed = (at: Element, name: string | null): Element | undefined => {
    if (!name) return undefined
    const [prefix, local] = name.split(":")
    const uri = at.lookupNamespaceURI(prefix!)
    if (uri === XS) return undefined
    const type = types.get(`${uri} ${local}`)
    if (!type) throw new Error(`${rs.id}: no type ${name}`)
    return type
  }
  const content = (type: Element | undefined) => {
    const holder = within(type, "simpleContent") ?? within(type, "complexContent") ?? type
    return within(holder, "extension") ?? within(holder, "restriction")
  }
  const attributesOf = (type: Element | undefined, owner: Place): Map<string, Place> => {
    const derived = content(type)
    const inherited = derived ? attributesOf(typeNamed(derived, derived.getAttribute("base")), owner) : new Map<string, Place>()
    for (const a of [...(type?.children ?? []), ...(derived?.children ?? [])].filter((c) => c.localName === "attribute")) {
      const use = a.getAttribute("use")
      inherited.set(a.getAttribute("name")!, { name: a.getAttribute("name")!, parent: owner, min: use === "required" ? 1 : 0, max: use === "prohibited" ? 0 : 1, attributes: new Map(), values: undefined, children: [] })
    }
    return inherited
  }
  const place = (decl: Element, parent: Place, isChoice: boolean, types: ReadonlyArray<Element>): Place => {
    const type = typeNamed(decl, decl.getAttribute("type")) ?? within(decl, "complexType") ?? within(decl, "simpleType")
    if (type && types.includes(type)) throw new Error(`${rs.id}: a type that contains itself, which this cannot describe`)
    const max = decl.getAttribute("maxOccurs") ?? "1"
    const attributes = new Map<string, Place>()
    const name = decl.getAttribute("name")!
    const self: Place = {
      name,
      parent,
      min: isChoice ? 0 : Number(decl.getAttribute("minOccurs") ?? 1),
      max: max === "unbounded" ? Infinity : Number(max),
      attributes,
      // Without one of these exact texts, the rule set would not have been chosen.
      values: name === "ID" && parent.name === "GuidelineSpecifiedDocumentContextParameter" ? guidelines : undefined,
      children: [],
    }
    for (const [k, v] of attributesOf(type, self)) attributes.set(k, v)
    const group = within(type, "sequence") ?? within(type, "choice")
    if (group?.hasAttribute("minOccurs") || group?.hasAttribute("maxOccurs") || group?.children.some((c) => c.localName !== "element")) throw new Error(`${rs.id}: a group of ${name} is more than a list of elements`)
    self.children = (group?.children ?? []).map((c) => place(c, self, group!.localName === "choice" && group!.children.length > 1, type ? [...types, type] : types))
    return self
  }
  const document: Place = { name: "", parent: undefined, min: 1, max: 1, attributes: new Map(), values: undefined, children: [] }
  document.children = [place(within(read(xsd.schema), "element")!, document, false, [])]
  return document
}

/** Nodes of one place, at least and at most. */
interface Some {
  readonly at: Place
  readonly min: number
  readonly max: number
  /** The one node there around the context: the context, those it is in, and what each of them has at most once. */
  readonly own?: boolean
}
const times = (a: number, b: number) => (a === 0 || b === 0 ? 0 : a * b)

/** What the context says about own nodes: that there is none, that there is one, or also its text. */
type Said = Map<Place, false | true | string>

/** Evaluates expressions for a node at a place. Its parents are nodes too, so what is said of the document is said of theirs. */
class Evaluator {
  readonly document: Place
  readonly lets: ReadonlyMap<string, Ast>
  private readonly said: Said
  /** Whether there is what a path leads to, by the text of the path. */
  private readonly supposed: ReadonlyMap<string, boolean>
  constructor(document: Place, lets: ReadonlyMap<string, Ast>, said: Said = new Map(), supposed: ReadonlyMap<string, boolean> = new Map()) {
    this.document = document
    this.lets = lets
    this.said = said
    this.supposed = supposed
  }

  /** Like `truth`, but knows that a path that is there twice means the same: `a or not(a)` is always true. */
  whole(e: Ast, at: Place): Truth {
    const seen = new Map<string, number>()
    const look = (x: Ast): void => {
      if (x.kind === "path" && x.text !== undefined) seen.set(x.text, (seen.get(x.text) ?? 0) + 1)
      else if (x.kind === "and" || x.kind === "or" || x.kind === "sequence") x.items.forEach(look)
      else if (x.kind === "call" && !x.prefix && x.local === "not") x.args.forEach(look)
    }
    look(e)
    const paths = [...seen].flatMap(([text, n]) => (n > 1 ? [text] : [])).slice(0, 4)
    const truths = Array.from({ length: 2 ** paths.length }, (_, bits) => new Evaluator(this.document, this.lets, this.said, new Map(paths.map((p, i) => [p, ((bits >> i) & 1) === 1]))))
      // Without those that cannot be.
      .filter((v) => [...v.supposed].every(([p, is]) => (is ? this.truth(parseXPath(p)!, at).t : this.truth(parseXPath(p)!, at).f)))
      .map((v) => v.truth(e, at))
    return { t: truths.some((x) => x.t), f: truths.some((x) => x.f) }
  }

  /** For the nodes at a place that a context is for: with what its predicates ask for. */
  within(context: Ast, at: Place): Evaluator {
    const said: Said = new Map()
    if (context.kind === "path") {
      let node: Place | undefined = at
      for (const step of context.steps.toReversed()) {
        if (!node || step.kind !== "axis" || (step.axis !== "child" && step.axis !== "attribute")) break
        for (const p of step.predicates) this.listen(p, node, said)
        node = node.parent
      }
    }
    return new Evaluator(this.document, this.lets, said)
  }

  /** What must be so for a predicate to be true, or with `isNot` for it to be false. */
  private listen(e: Ast, at: Place, said: Said, isNot = false): void {
    if (e.kind === "sequence" && e.items.length === 1) return this.listen(e.items[0]!, at, said, isNot)
    if (e.kind === "and" && !isNot) for (const i of e.items) this.listen(i, at, said)
    if (e.kind === "call" && !e.prefix && e.local === "not") return this.listen(e.args[0]!, at, said, !isNot)
    const isEqual = !isNot && e.kind === "compare" && e.general && e.op === "=" && e.right.kind === "string"
    const path = isEqual ? e.left : e
    if (path.kind !== "path") return
    let node = at
    for (const [i, step] of path.steps.entries()) {
      if (step.kind !== "axis" || step.predicates.length > 0 || step.test.kind !== "name") return
      const local = step.test.local
      const next: Place | undefined = step.axis === "attribute" ? node.attributes.get(local) : step.axis === "child" ? node.children.find((c) => c.name === local) : undefined
      if (!next || next.max !== 1) return
      node = next
      const isLast = i === path.steps.length - 1
      // Of a path that leads nowhere, it is not known which part is missing, unless it has only one.
      if (!isNot) said.set(node, isLast && isEqual ? (e.right as { value: string }).value : (said.get(node) ?? true))
      else if (path.steps.length === 1) said.set(node, false)
    }
  }

  private down(s: Some, c: Place): Some {
    const own = s.own === true && c.max === 1
    const said = own ? this.said.get(c) : undefined
    return { at: c, min: said ? s.min : times(s.min, c.min), max: said === false ? 0 : times(s.max, c.max), own }
  }

  private step(from: ReadonlyArray<Some>, step: Step): Some[] {
    if (from.every((s) => s.max === 0)) return []
    if (step.kind === "expr") {
      const items = from.length === 1 && from[0]!.min === 1 && from[0]!.max === 1 ? this.nodes(step.expr, from[0]!.at) : unknown()
      return this.filter(items, step.predicates)
    }
    const { axis, test } = step
    const is = (p: Place) => (test.kind === "node" ? true : test.kind === "name" ? p.name === test.local : test.kind === "any" ? p.name !== "" : unknown())
    const below = (s: Some): Some[] => s.at.children.flatMap((c) => {
      const some = this.down(s, c)
      return [some, ...below(some)]
    })
    const one = (s: Some): Some[] => {
      switch (axis) {
        case "self":
          return is(s.at) ? [s] : []
        case "child":
          return s.at.children.filter(is).map((c) => this.down(s, c))
        case "attribute":
          return [...s.at.attributes.values()].filter(is).map((c) => this.down(s, c))
        case "parent":
          return s.at.parent && is(s.at.parent) ? [{ at: s.at.parent, min: Math.min(s.min, 1), max: s.max, own: s.own === true }] : s.at.parent ? [] : unknown()
        case "descendant":
          return below(s).filter((x) => is(x.at))
        case "descendant-or-self":
          return [s, ...below(s)].filter((x) => is(x.at))
        default:
          return unknown()
      }
    }
    // The same node could come from two of them, so more than one there cannot be sure of.
    const isDown = axis === "child" || axis === "attribute" || axis === "self" || from.length <= 1
    return this.filter(from.flatMap(one).map((s) => (isDown ? s : { ...s, min: 0 })), step.predicates)
  }

  private filter(items: ReadonlyArray<Some>, predicates: ReadonlyArray<Ast>): Some[] {
    return predicates.reduce<Some[]>(
      (left, p) =>
        left.flatMap((s) => {
          // By position: one of them stays, if there is one.
          if (p.kind === "number") return [{ ...s, min: 0 }]
          // What is said of the context holds for the own nodes only, and the variables are those of the context.
          const truth = new Evaluator(this.document, new Map(), s.own ? this.said : undefined).truth(p, s.at)
          return truth.t ? [truth.f ? { ...s, min: 0 } : s] : []
        }),
      [...items],
    )
  }

  nodes(e: Ast, at: Place): Some[] {
    const here = { at, min: 1, max: 1, own: true }
    if (e.kind === "context") return [here]
    if (e.kind === "root") return [{ at: this.document, min: 1, max: 1, own: true }]
    if (e.kind === "var") return this.nodes(this.lets.get(e.name) ?? unknown(), at)
    if (e.kind === "union") return e.items.flatMap((i) => this.nodes(i, at)).map((s) => ({ ...s, min: 0 }))
    if (e.kind === "sequence" && e.items.length === 1) return this.nodes(e.items[0]!, at)
    if (e.kind === "path") return e.steps.reduce<Some[]>((from, s) => this.step(from, s), [here])
    return unknown()
  }

  private count(e: Ast, at: Place): readonly [min: number, max: number] {
    return this.nodes(e, at).reduce<readonly [number, number]>(([min, max], s) => [min + s.min, max + s.max], [0, 0])
  }

  /** Between which numbers the value is. */
  private range(e: Ast, at: Place): readonly [min: number, max: number] {
    if (e.kind === "number") return [e.value, e.value]
    if (e.kind === "sequence" && e.items.length === 1) return this.range(e.items[0]!, at)
    if (e.kind === "call" && !e.prefix && e.local === "count" && e.args.length === 1) return this.count(e.args[0]!, at)
    if (e.kind === "call" && !e.prefix && e.local === "string-length" && e.args.length === 1) {
      const lengths = this.texts(e.args[0]!, at).map((s) => [...s].length)
      return [Math.min(...lengths), Math.max(...lengths)]
    }
    if (e.kind === "arithmetic" && e.op === "+") {
      const [a, b] = [this.range(e.left, at), this.range(e.right, at)]
      return [a[0] + b[0], a[1] + b[1]]
    }
    return unknown()
  }

  /** The only texts that the value can be. Of nothing, the text is empty. */
  private texts(e: Ast, at: Place): ReadonlyArray<string> {
    if (e.kind === "string") return [e.value]
    if (e.kind === "sequence" && e.items.length === 1) return this.texts(e.items[0]!, at)
    if (e.kind === "call" && !e.prefix && e.local === "normalize-space" && e.args.length === 1) return this.texts(e.args[0]!, at).map((s) => s.replace(/[ \t\r\n]+/g, " ").replace(/^ | $/g, ""))
    if (e.kind === "call" && !e.prefix && e.local === "substring-after" && e.args.length === 2) {
      const [all, part] = [this.texts(e.args[0]!, at), this.texts(e.args[1]!, at)]
      return all.flatMap((s) => part.map((p) => (s.includes(p) ? s.slice(s.indexOf(p) + p.length) : "")))
    }
    const nodes = this.nodes(e, at).filter((s) => s.max > 0)
    if (nodes.length === 0) return [""]
    const [only] = nodes
    const values = nodes.length === 1 && only!.max === 1 ? this.valuesOf(only!) : undefined
    return values ? (only!.min === 0 ? ["", ...values] : values) : unknown()
  }

  /** The only texts that a node can have, if that is known. */
  valuesOf(s: Some): ReadonlyArray<string> | undefined {
    const said = s.own ? this.said.get(s.at) : undefined
    return typeof said === "string" ? [said] : s.at.values
  }

  private isNodes(e: Ast): boolean {
    return e.kind === "path" || e.kind === "context" || e.kind === "union" || (e.kind === "var" && this.lets.has(e.name)) || (e.kind === "sequence" && e.items.length === 1 && this.isNodes(e.items[0]!))
  }

  truth(e: Ast, at: Place): Truth {
    return orElse(() => this.judge(e, at), EITHER)
  }

  private judge(e: Ast, at: Place): Truth {
    const all = (items: ReadonlyArray<Truth>): Truth => ({ t: items.every((i) => i.t), f: items.some((i) => i.f) })
    const not = ({ t, f }: Truth): Truth => ({ t: f, f: t })
    const supposed = e.kind === "path" && e.text !== undefined ? this.supposed.get(e.text) : undefined
    if (supposed !== undefined) return always(supposed)
    if (this.isNodes(e)) {
      const [min, max] = this.count(e, at)
      return { t: max > 0, f: min === 0 }
    }
    if (e.kind === "sequence" && e.items.length === 1) return this.truth(e.items[0]!, at)
    if (e.kind === "and") return all(e.items.map((i) => this.truth(i, at)))
    if (e.kind === "or") return not(all(e.items.map((i) => not(this.truth(i, at)))))
    if (e.kind === "call" && !e.prefix) {
      if (e.local === "true" || e.local === "false") return always(e.local === "true")
      if (e.local === "not" && e.args.length === 1) return not(this.truth(e.args[0]!, at))
      if ((e.local === "exists" || e.local === "empty") && e.args.length === 1) {
        const [min, max] = this.count(e.args[0]!, at)
        const exists = { t: max > 0, f: min === 0 }
        return e.local === "exists" ? exists : not(exists)
      }
    }
    if (e.kind === "quantified") {
      const [, max] = this.count(e.in, at)
      return max === 0 ? always(e.every) : EITHER
    }
    if (e.kind === "compare") {
      // Nothing compares with nothing.
      if (e.general) for (const side of [e.left, e.right]) if (this.isNodes(side) && this.count(side, at)[1] === 0) return always(false)
      const numbers = orElse(() => [this.range(e.left, at), this.range(e.right, at)] as const, undefined)
      if (numbers) {
        const [[a, b], [c, d]] = numbers
        const less: Truth = { t: a < d, f: b >= c }
        const more: Truth = { t: b > c, f: a <= d }
        const same: Truth = { t: a <= d && c <= b, f: !(a === b && c === d && a === c) }
        return { "<": less, ">=": not(less), ">": more, "<=": not(more), "=": same, "!=": not(same) }[e.op]
      }
      if (e.op === "=" || e.op === "!=") {
        // Only for a value that is there, which an empty text would hide.
        for (const side of [e.left, e.right]) if (this.isNodes(side) && this.count(side, at)[0] === 0) return EITHER
        const [left, right] = [this.texts(e.left, at), this.texts(e.right, at)]
        const same = left.flatMap((l) => right.map((r) => l === r))
        const equal: Truth = { t: same.includes(true), f: same.includes(false) }
        return e.op === "=" ? equal : not(equal)
      }
    }
    return unknown()
  }

  /** Whether a node at a place is one that a rule is for, whose context is a pattern like those of XSLT. */
  matches(context: Ast, at: Place): Truth {
    if (context.kind === "union") return this.anyOf(context.items.map((i) => this.matches(i, at)))
    if (context.kind === "sequence" && context.items.length === 1) return this.matches(context.items[0]!, at)
    if (context.kind !== "path") return EITHER
    const back = (i: number, node: Place | undefined): Truth => {
      if (i < 0) return always(true)
      const step = context.steps[i]!
      if (step.kind === "expr") return i === 0 && step.expr.kind === "root" ? always(node === this.document) : EITHER
      if (step.axis === "descendant-or-self" && step.test.kind === "node" && step.predicates.length === 0) {
        const up: Truth[] = []
        for (let n = node; n; n = n.parent) up.push(back(i - 1, n))
        return this.anyOf(up)
      }
      if (step.axis === "descendant") {
        const named = !node || (step.test.kind === "name" && step.test.local !== node.name) ? always(false) : EITHER
        return named
      }
      if (step.axis !== "child" && step.axis !== "attribute") return EITHER
      if (!node?.parent) return always(false)
      if ((step.axis === "attribute") !== (node.parent.attributes.get(node.name) === node)) return always(false)
      if (step.test.kind === "name" && step.test.local !== node.name) return always(false)
      if (step.test.kind === "text") return always(false)
      const kept = step.predicates.map((p) => (p.kind === "number" ? EITHER : new Evaluator(this.document, new Map()).truth(p, node)))
      const rest = back(i - 1, node.parent)
      return { t: rest.t && kept.every((k) => k.t), f: rest.f || kept.some((k) => k.f) }
    }
    return back(context.steps.length - 1, at)
  }

  private anyOf(items: ReadonlyArray<Truth>): Truth {
    return { t: items.some((i) => i.t), f: items.every((i) => i.f) }
  }
}

const everyPlace = (p: Place): Place[] => [p, ...p.attributes.values(), ...p.children.flatMap(everyPlace)]

export interface Impossible {
  /** By rule ID: why it cannot fail. */
  readonly failing: ReadonlyMap<string, "no such place" | "always true">
  readonly holding: ReadonlyMap<string, "no such place" | "always false">
}

/** @param guidelines the identifiers with which the rule set is chosen */
export const impossibleIn = (rs: RuleSet, guidelines: ReadonlyArray<string>, source: Read = fromRules): Impossible => {
  const document = placesOf(rs, guidelines, source)
  const places = everyPlace(document)
  const failing = new Map<string, "no such place" | "always true">()
  const holding = new Map<string, "no such place" | "always false">()
  const [possible, held] = [new Set<string>(), new Set<string>()]
  for (const step of rs.steps) {
    if (step.kind !== "schematron") continue
    const file = (name: string) => parseXmlDocument(source(name)).documentElement!
    const codes = new Map(step.includes.map((path) => [path.split("/").at(-1)!, file(path)]))
    /** The code list lookup, which is no XPath: all texts that the value can have are in the list. */
    const isListed = (test: string, evaluator: Evaluator, at: Place): Truth | undefined => {
      const [, name, id, variable] = /document\('([^']+)'\)\/codedb\/cl\[@id=(\d+)\]\/enumeration\[@value=\$([\w-]+)\]\s*$/.exec(test) ?? []
      if (!name) return undefined
      const value = evaluator.lets.get(variable!)
      const texts = value && orElse(() => evaluator.nodes(value, at), []).flatMap((s) => (s.min === 1 && s.max === 1 ? (evaluator.valuesOf(s) ?? []) : []))
      const list = codes.get(name)!.children.find((c) => c.getAttribute("id") === id)!.children.map((c) => c.getAttribute("value"))
      return texts?.length && texts.every((t) => list.includes(t)) ? always(true) : EITHER
    }
    for (const pattern of file(step.file).getElementsByTagNameNS(SCH, "pattern")) {
      const earlier: Array<{ readonly context: Ast; readonly evaluator: Evaluator }> = []
      for (const rule of pattern.children.filter((c) => c.localName === "rule")) {
        const lets = new Map(rule.children.filter((c) => c.localName === "let").flatMap((l) => {
          const ast = parseXPath(l.getAttribute("value") ?? "")
          return ast ? [[l.getAttribute("name")!, ast] as const] : []
        }))
        const evaluator = new Evaluator(document, lets)
        const context = parseXPath(rule.getAttribute("context")!)
        // A node goes to the first rule of a pattern that is for it, and to no other.
        const at = context ? places.filter((p) => evaluator.matches(context, p).t && !earlier.some((e) => !e.evaluator.matches(e.context, p).f)) : undefined
        if (context) earlier.push({ context, evaluator })
        for (const a of rule.children.filter((c) => c.localName === "assert" || c.localName === "report")) {
          const id = a.getAttribute("id")!
          const test = a.getAttribute("test")!
          const ast = parseXPath(test)
          const truths = at?.map((p) => {
            const there = evaluator.within(context!, p)
            return isListed(test, there, p) ?? (ast ? there.whole(ast, p) : EITHER)
          }) ?? [EITHER]
          const isAssert = a.localName === "assert"
          // An ID can be used more than once; then all of them must be impossible.
          if (truths.some((x) => (isAssert ? x.f : x.t))) possible.add(id)
          else failing.set(id, truths.length ? "always true" : "no such place")
          if (truths.some((x) => (isAssert ? x.t : x.f))) held.add(id)
          else holding.set(id, truths.length ? "always false" : "no such place")
        }
      }
    }
  }
  for (const id of possible) failing.delete(id)
  for (const id of held) holding.delete(id)
  return { failing, holding }
}
