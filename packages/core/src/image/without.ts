// Which elements a test is about. "If there is an A, then ..." holds in a document without any A, and
// that is how most rules are written, so a look at the names in a document settles most tests.
import type { Ast, Mention, NameTest } from "../fast/parse.ts"

const same = (a: Mention, b: Mention) => a.attribute === b.attribute && a.test.prefix === b.test.prefix && a.test.local === b.test.local

/** Whether the path yields nothing, and raises no error, in a document without the name. */
const isEmpty = (e: Ast, without: Mention): boolean => {
  if (e.kind === "union" || e.kind === "sequence") return e.items.every((i) => isEmpty(i, without))
  if (e.kind !== "path") return false
  for (const s of e.steps) {
    if (s.kind === "expr") {
      if (isEmpty(s.expr, without)) return true
      if (s.expr.kind !== "root" && s.expr.kind !== "context") return false
    } else if (s.test.kind === "name" && same({ test: s.test, attribute: s.axis === "attribute" }, without)) return true
    // A predicate may raise an error.
    if (s.predicates.length > 0) return false
  }
  return false
}

const COMPARE: Readonly<Record<string, (a: number, b: number) => boolean>> = {
  "=": (a, b) => a === b,
  "!=": (a, b) => a !== b,
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
}

const numberWithout = (e: Ast, without: Mention): number | undefined => {
  if (e.kind === "number") return e.value
  return e.kind === "call" && e.prefix === "" && e.local === "count" && isEmpty(e.args[0]!, without) ? 0 : undefined
}

/** The value of a test in a document without the name, or undefined if that depends on the document. */
const valueWithout = (e: Ast, without: Mention): boolean | undefined => {
  switch (e.kind) {
    case "path":
    case "union":
      return isEmpty(e, without) ? false : undefined
    case "and":
    case "or":
      // As they are evaluated: from left to right, until one decides.
      for (const item of e.items) {
        const v = valueWithout(item, without)
        if (v === undefined || v === (e.kind === "or")) return v
      }
      return e.kind === "and"
    case "call": {
      if (e.prefix !== "") return undefined
      const [arg] = e.args
      if (e.local === "true" || e.local === "false") return e.local === "true"
      if (e.local === "exists" || e.local === "empty") return isEmpty(arg!, without) ? e.local === "empty" : undefined
      if (e.local !== "not" && e.local !== "boolean") return undefined
      const v = valueWithout(arg!, without)
      return e.local === "not" && v !== undefined ? !v : v
    }
    case "compare": {
      const { left, right } = e
      if (e.general && ((isEmpty(left, without) && right.kind === "string") || (isEmpty(right, without) && left.kind === "string"))) return false
      const a = numberWithout(left, without)
      const b = numberWithout(right, without)
      return a === undefined || b === undefined ? undefined : COMPARE[e.op]!(a, b)
    }
    case "quantified":
      return isEmpty(e.in, without) ? e.every : undefined
    default:
      return undefined
  }
}

const mentions = (e: Ast): Mention[] => {
  const out: Mention[] = []
  const visit = (v: unknown) => {
    if (typeof v !== "object" || v === null) return
    const step = v as { axis?: string; test?: { kind?: string } }
    if (step.axis !== undefined && step.test?.kind === "name") {
      const m = { test: step.test as NameTest, attribute: step.axis === "attribute" }
      if (!out.some((o) => same(o, m))) out.push(m)
    }
    Object.values(v).forEach(visit)
  }
  visit(e)
  return out
}

/** The names without any of which in the document the test has the value. */
export const namesNeeded = (e: Ast, value: boolean): Mention[] => mentions(e).filter((m) => valueWithout(e, m) === value)
