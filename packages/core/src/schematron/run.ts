// The hot loop: evaluate a compiled Schematron against one parsed document. Plain, synchronous.
//
// The expressions of shipped rule files run as closures over the document's table (fast/xpath.ts).
// Those it cannot compile, or that meet something it leaves alone, and those of all other rules are
// evaluated by fontoxpath on the document's nodes, so error messages are always fontoxpath's.
import type { Document, Node } from "../dom.ts"
import { NumberError } from "../exact.ts"
import { useFloats } from "../fast/decimal.ts"
import { nodeAt, rowOf, treeOfDocument } from "../fast/documents.ts"
import type { Tree } from "../fast/tree.ts"
import { TooManyPartsError } from "../fast/text.ts"
import { BAIL, begin, enterRule, finish } from "../fast/xpath.ts"
import { fontoxpath } from "../lazy.ts"
import { type Counts, Kept, MAX_PROBLEMS, Places, shorten } from "../limited.ts"
import type { Severity } from "../types.ts"
import { programOf, type RuleProgram } from "./program.ts"
import type { CompiledAssert, CompiledRule, CompiledSchematron, Flag, MessagePart } from "./compile.ts"

export interface SchematronFinding {
  readonly id: string
  readonly flag: Flag
  readonly kind: "failed-assert" | "successful-report"
  readonly message: string
  /** XPath location of the context node, e.g. /ubl:Invoice[1]/cac:TaxTotal[1]. */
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
  /** As many as a report may have (limited.ts). */
  readonly findings: SchematronFinding[]
  /** Of all findings. */
  readonly counts: Readonly<Counts>
  /** Expressions that raised a dynamic error. Treated like an aborted run by callers. */
  readonly problems: SchematronProblem[]
  /** How many more there are. */
  readonly omittedProblems: number
  /** Whether any rule with asserts or reports was for something in the document. If not, nothing was checked. */
  readonly applied: boolean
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
 * - float-decimals: xs:decimal arithmetic in binary floating point (as fontoxpath has it)
 * - warnings-as-errors: assert flags ignored, everything is an error
 */
export type Fault = "every-rule-matches" | "first-node-only" | "float-decimals" | "warnings-as-errors"

const severityOfFlag = (_: string, flag: Flag): Severity => (flag === "fatal" ? "error" : flag)

/** @param severityOf of a finding, by its ID and flag. Errors are kept before others. */
export const runSchematron = (schema: CompiledSchematron, doc: Document, hooks: RunHooks = {}, severityOf = severityOfFlag): SchematronResult => {
  useFloats(hooks.fault === "float-decimals")
  const tree = treeOfDocument(doc)
  begin(tree)
  try {
    return run(schema, tree, hooks, severityOf)
  } finally {
    finish()
    useFloats(false)
  }
}

/** What a rule applies to: a row of the table, or a text, comment or processing instruction, which have none. */
type Context = number | Node

/** Run compiled code; undefined if fontoxpath has to do it. */
const attempt = <A>(fast: ((row: number) => A) | undefined, row: Context): A | TooManyPartsError | undefined => {
  if (!fast || typeof row !== "number") return undefined
  try {
    return fast(row)
  } catch (e) {
    // fontoxpath would run out of memory.
    if (e instanceof TooManyPartsError) return e
    if (e !== BAIL && !(e instanceof NumberError)) throw e
    return undefined
  }
}

/** Leaves everything to fontoxpath. */
const interpreted = (rule: CompiledRule): RuleProgram => ({
  select: undefined,
  count: rule.asserts.length,
  expected: (i) => rule.asserts[i]!.kind === "assert",
  relevant: undefined,
  test: () => undefined,
  message: () => undefined,
})

const run = (schema: CompiledSchematron, tree: Tree, hooks: RunHooks, severityOf: typeof severityOfFlag): SchematronResult => {
  const options = { namespaceResolver: (p: string | null) => (p ? schema.namespaces[p] ?? null : null), moduleImports: schema.functions.moduleImports }
  /** Only to be called outside `try` blocks that record problems: it may ask for fontoxpath to be loaded. */
  const engine = () => {
    schema.functions.register?.()
    return fontoxpath.get()
  }
  const program = schema.shipped ? programOf(schema) : interpreted
  const kept = new Kept<SchematronFinding & { row: number }>((f) => f.message.length + f.location.length)
  const problems: SchematronProblem[] = []
  let omittedProblems = 0
  const problem = (p: SchematronProblem) => {
    if (problems.length < MAX_PROBLEMS) problems.push(p)
    else omittedProblems++
  }
  /** Most messages are the same for every finding. */
  const messages = new Map<CompiledAssert, string>()
  const claimed = new Int32Array(tree.size)
  const claimedNodes = new Map<Node, number>()
  const nodeOf = (context: Context) => (typeof context === "number" ? nodeAt(tree, context) : context)
  let patternNumber = 0
  let applied = false
  let places: Places | undefined

  for (const pattern of schema.patterns) {
    patternNumber++
    for (const rule of pattern.rules) {
      const compiled = program(rule)
      let rows = select(rule, attempt(compiled.select, 0))
      if (hooks.fault === "first-node-only") rows = rows.slice(0, 1)
      for (const row of rows) {
        if (typeof row !== "number") {
          if (claimedNodes.get(row) === patternNumber && hooks.fault !== "every-rule-matches") continue
          claimedNodes.set(row, patternNumber)
          fire(rule, compiled, row)
          continue
        }
        if (claimed[row] === patternNumber && hooks.fault !== "every-rule-matches") continue
        claimed[row] = patternNumber
        enterRule(row)
        fire(rule, compiled, row)
      }
    }
  }
  const findings = kept.items().sort((x, y) => x.row - y.row)
  return { findings: findings.map(({ row: _, ...f }) => f), counts: kept.counts, problems, omittedProblems, applied }

  function select(rule: CompiledRule, result: ReadonlyArray<Context> | TooManyPartsError | undefined): ReadonlyArray<Context> {
    if (result instanceof TooManyPartsError) {
      problem({ expr: rule.context, id: undefined, error: message(result) })
      return []
    }
    if (result !== undefined) return result
    const { evaluateXPathToNodes } = engine()
    try {
      return (evaluateXPathToNodes(rule.select, nodeAt(tree, 0), null, null, options) as Node[]).map((n) => rowOf(tree, n) ?? n)
    } catch (e) {
      problem({ expr: rule.context, id: undefined, error: message(e) })
      return []
    }
  }

  function fire(rule: CompiledRule, compiled: RuleProgram, row: Context) {
    applied ||= compiled.count > 0
    const relevant = hooks.coverage || typeof row !== "number" ? undefined : compiled.relevant?.(tree)
    const count = relevant?.length ?? compiled.count
    for (let k = 0; k < count; k++) {
      const i = relevant ? relevant[k]! : k
      const result = test(compiled, i, rule, row)
      if (result === undefined) continue
      const holds = result === compiled.expected(i)
      if (holds && !hooks.coverage) continue
      const a = rule.asserts[i]!
      if (hooks.coverage) {
        const c = hooks.coverage.get(a.id) ?? { pass: 0, fail: 0 }
        if (holds) c.pass++
        else c.fail++
        hooks.coverage.set(a.id, c)
      }
      if (holds) continue
      const flag = hooks.fault === "warnings-as-errors" ? "error" : a.flag
      // Also if it is only counted: its message may have an expression that cannot be evaluated.
      const text = messages.get(a) ?? renderMessage(compiled, i, a, row)
      if (a.message.every((part) => part.kind === "text")) messages.set(a, text)
      kept.add(severityOf(a.id, flag), () => ({
        id: a.id,
        flag,
        kind: a.kind === "assert" ? "failed-assert" : "successful-report",
        message: text,
        location: typeof row === "number" ? (places ??= new Places(tree, prefixesOf(schema.namespaces))).location(row) : "/",
        test: a.test,
        row: typeof row === "number" ? row : 0,
      }))
    }
  }

  /** The result of an assert's test; undefined if it raised an error. */
  function test(compiled: RuleProgram, i: number, rule: CompiledRule, row: Context): boolean | undefined {
    const result = attempt(compiled.test(i), row)
    if (result !== undefined && !(result instanceof TooManyPartsError)) return result
    // Not before: a rule makes its asserts when they are first asked for, which takes time.
    const a = rule.asserts[i]!
    if (result) {
      problem({ expr: a.test, id: a.id, error: message(result) })
      return undefined
    }
    const { evaluateXPathToBoolean } = engine()
    try {
      return evaluateXPathToBoolean(a.expr, nodeOf(row), null, null, options)
    } catch (e) {
      problem({ expr: a.test, id: a.id, error: message(e) })
      return undefined
    }
  }

  function renderMessage(compiled: RuleProgram, i: number, a: CompiledAssert, row: Context): string {
    const evaluate = (part: number, expr: () => string, onError: string) => {
      const result = attempt(compiled.message(i, part), row)
      if (result instanceof TooManyPartsError) {
        problem({ expr: expr(), id: a.id, error: message(result) })
        return onError
      }
      if (result !== undefined) return result
      const { evaluateXPathToString } = engine()
      try {
        return evaluateXPathToString(expr(), nodeOf(row), null, null, options)
      } catch (e) {
        problem({ expr: expr(), id: a.id, error: message(e) })
        return onError
      }
    }
    return a.message
      .map((part: MessagePart, k) => {
        switch (part.kind) {
          case "text":
            return part.text
          case "name": {
            const own = typeof row === "number" ? tree.lexical[tree.qname[row]!]! : ""
            return shorten(part.path ? evaluate(k, () => `name(${part.path})`, own) : own)
          }
          case "value-of":
            return shorten(evaluate(k, () => `${a.messagePrelude}string-join((${part.expr}) ! string(.), ' ')`, ""))
        }
      })
      .join("")
      .replace(/\s+/g, " ")
      .trim()
  }
}

const message = (e: unknown) => shorten((e instanceof Error ? e.message : String(e)).split("\n")[0]!, 500)

/** The first prefix for each namespace. */
const prefixesOf = (namespaces: Readonly<Record<string, string>>): ReadonlyMap<string, string> => {
  const prefixFor = new Map<string, string>()
  for (const [p, u] of Object.entries(namespaces)) if (!prefixFor.has(u)) prefixFor.set(u, p)
  return prefixFor
}
