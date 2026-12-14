// The hot loop: evaluate a compiled Schematron against one parsed document. Plain, synchronous.
import type { Attr, Document, Element, Node } from "../xml.ts"
import { evaluateXPathToBoolean, evaluateXPathToNodes, evaluateXPathToString } from "../xpath.ts"
import type { CompiledAssert, CompiledSchematron, Flag, MessagePart } from "./compile.ts"

export interface SchematronFinding {
  readonly id: string
  readonly flag: Flag
  readonly kind: "failed-assert" | "successful-report"
  readonly message: string
  /** XPath location of the context node, e.g. /Invoice[1]/cac:TaxTotal[1]. */
  readonly location: string
  readonly test: string
}

export interface SchematronProblem {
  /** The upstream expression that could not be evaluated. */
  readonly expr: string
  readonly id: string | undefined
  readonly error: string
}

export interface SchematronResult {
  readonly findings: SchematronFinding[]
  /** Expressions that raised a dynamic error. Treated like an aborted run by callers. */
  readonly problems: SchematronProblem[]
}

/**
 * Test hooks used by the conformance harness: rule coverage ("reach") and deliberate engine faults
 * ("calibration": the harness must detect each fault as a KoSIT mismatch). Not public API.
 */
export interface RunHooks {
  /** assert id → how often it held / failed. */
  readonly coverage?: Map<string, { pass: number; fail: number }>
  readonly fault?: Fault
}

/**
 * Plausible engine bugs. Each must cause KoSIT mismatches on the corpus, or the corpus is too weak:
 * - every-rule-matches: no "first matching rule per pattern wins"
 * - first-node-only: a rule fires on its first context node only
 * - float-decimals: xs:decimal arithmetic in binary floating point (unpatched fontoxpath)
 * - warnings-as-errors: assert flags ignored, everything is an error
 */
export type Fault = "every-rule-matches" | "first-node-only" | "float-decimals" | "warnings-as-errors"

export const runSchematron = (schema: CompiledSchematron, doc: Document, hooks: RunHooks = {}): SchematronResult => {
  const g = globalThis as { __beleglintFault?: string }
  if (hooks.fault) g.__beleglintFault = hooks.fault
  try {
    return run(schema, doc, hooks)
  } finally {
    delete g.__beleglintFault
  }
}

const run = (schema: CompiledSchematron, doc: Document, hooks: RunHooks): SchematronResult => {
  const options = { namespaceResolver: (p: string | null) => (p ? schema.namespaces[p] ?? null : null), moduleImports: schema.functions.moduleImports }
  const findings: Array<SchematronFinding & { order: number }> = []
  const problems: SchematronProblem[] = []
  const order = documentOrder(doc)

  for (const pattern of schema.patterns) {
    const claimed = new Set<Node>()
    for (const rule of pattern.rules) {
      let nodes: Node[]
      try {
        nodes = evaluateXPathToNodes(rule.select, doc, null, null, options) as Node[]
      } catch (e) {
        problems.push({ expr: rule.context, id: undefined, error: message(e) })
        continue
      }
      if (hooks.fault === "first-node-only") nodes = nodes.slice(0, 1)
      for (const node of nodes) {
        if (claimed.has(node) && hooks.fault !== "every-rule-matches") continue
        claimed.add(node)
        for (const a of rule.asserts) {
          let result: boolean
          try {
            result = evaluateXPathToBoolean(a.expr, node, null, null, options)
          } catch (e) {
            problems.push({ expr: a.test, id: a.id, error: message(e) })
            continue
          }
          if (hooks.coverage) {
            const c = hooks.coverage.get(a.id) ?? { pass: 0, fail: 0 }
            if (a.kind === "assert" ? result : !result) c.pass++
            else c.fail++
            hooks.coverage.set(a.id, c)
          }
          if (a.kind === "assert" ? result : !result) continue
          findings.push({
            id: a.id,
            flag: hooks.fault === "warnings-as-errors" ? "error" : a.flag,
            kind: a.kind === "assert" ? "failed-assert" : "successful-report",
            message: renderMessage(a, node, options),
            location: locationOf(node, schema.namespaces),
            test: a.test,
            order: order.get(node) ?? 0,
          })
        }
      }
    }
  }
  findings.sort((x, y) => x.order - y.order)
  return { findings: findings.map(({ order: _, ...f }) => f), problems }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 500)

const renderMessage = (a: CompiledAssert, node: Node, options: object): string =>
  a.message
    .map((part: MessagePart) => {
      switch (part.kind) {
        case "text":
          return part.text
        case "name":
          try {
            return part.path ? evaluateXPathToString(`name(${part.path})`, node, null, null, options) : nodeName(node)
          } catch {
            return nodeName(node)
          }
        case "value-of":
          try {
            return evaluateXPathToString(`${a.messagePrelude}string-join((${part.expr}) ! string(.), ' ')`, node, null, null, options)
          } catch {
            return ""
          }
      }
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim()

const nodeName = (n: Node) => (n.nodeType === 1 ? (n as Element).nodeName : n.nodeType === 2 ? (n as Attr).name : "")

/** Document order index of every element and attribute (for stable, SVRL-like output order). */
const documentOrder = (doc: Document): Map<Node, number> => {
  const m = new Map<Node, number>()
  let i = 0
  const walk = (n: Node) => {
    m.set(n, i++)
    if (n.nodeType === 1) for (const a of (n as Element).attributes) m.set(a, i++)
    for (const c of n.childNodes) if (c.nodeType === 1) walk(c)
  }
  walk(doc)
  return m
}

/** XPath location using the schema's prefixes where possible: /ubl:Invoice[1]/cac:TaxTotal[1]/@currencyID */
export const locationOf = (node: Node, namespaces: Readonly<Record<string, string>>): string => {
  const prefixFor = new Map<string, string>()
  for (const [p, u] of Object.entries(namespaces)) if (!prefixFor.has(u)) prefixFor.set(u, p)
  const qname = (ns: string | null, local: string) => {
    if (!ns) return local
    const p = prefixFor.get(ns)
    return p ? `${p}:${local}` : `Q{${ns}}${local}`
  }
  const steps: string[] = []
  let n: Node | null = node
  if (n.nodeType === 2) {
    const a = n as Attr
    steps.push(`@${qname(a.namespaceURI, a.localName)}`)
    n = a.ownerElement
  }
  while (n && n.nodeType === 1) {
    const el = n as Element
    let idx = 1
    for (let s = el.previousElementSibling; s; s = s.previousElementSibling)
      if (s.localName === el.localName && s.namespaceURI === el.namespaceURI) idx++
    steps.push(`${qname(el.namespaceURI, el.localName)}[${idx}]`)
    n = el.parentNode
  }
  return "/" + steps.reverse().join("/")
}
