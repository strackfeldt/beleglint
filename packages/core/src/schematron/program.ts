// The expressions of a compiled schema as closures (fast/xpath.ts), each made on first use.
import { compileXPath, globalVariable, joined, matches, mentionId, ruleVariable, selectionOf, testOf, type Expr, type Names, type UserFunction } from "../fast/xpath.ts"
import type { NameTest } from "../fast/parse.ts"
import type { Tree } from "../fast/tree.ts"
import { scopeOf, type CompiledRule, type CompiledSchematron, type Scoped } from "./schema.ts"
import type { Let } from "./lets.ts"

export interface RuleProgram {
  /** The rows the rule's context selects. Undefined, here and below: evaluate with fontoxpath. */
  readonly select: (() => ReadonlyArray<number>) | undefined
  /** Number of asserts. */
  readonly count: number
  /** The result of the test if all is well. */
  readonly expected: (assert: number) => boolean
  /** The asserts that may not be as expected; the others hold because the document lacks a name. */
  readonly relevant: ((tree: Tree) => ReadonlyArray<number>) | undefined
  readonly test: (assert: number) => ((row: number) => boolean) | undefined
  readonly message: (assert: number, part: number) => ((row: number) => string) | undefined
}

/** For numbers from 0. */
const lazily = <V>(make: (i: number) => V) => {
  const made: Array<{ readonly value: V } | undefined> = []
  return (i: number): V => (made[i] ??= { value: make(i) }).value
}

const once = <K, V>(make: (key: K) => V) => {
  const made = new Map<K, V>()
  return (key: K): V => {
    let v = made.get(key)
    if (v === undefined && !made.has(key)) made.set(key, (v = make(key)))
    return v as V
  }
}

/** The last let of that name among the first `limit`. */
const indexOf = (lets: ReadonlyArray<Let>, name: string, limit: number): number => {
  for (let i = Math.min(limit, lets.length) - 1; i >= 0; i--) if (lets[i]!.name === name) return i
  return -1
}

// Prefixes that fontoxpath binds itself, whatever the schema says.
const RESERVED: ReadonlySet<string> = new Set(["xml", "fn", "map", "array", "math", "fontoxpath", "local"])
const XS = "http://www.w3.org/2001/XMLSchema"

/** How prefixes and functions in expressions resolve; reserved prefixes are left to fontoxpath. */
export const namesOf = (namespaces: Readonly<Record<string, string>>, functions: Names["functions"] = new Map()): Names => ({
  namespace: (p) => {
    const uri = namespaces[p]
    if (p === "xs") return uri === undefined || uri === XS ? XS : undefined
    return RESERVED.has(p) ? undefined : uri
  },
  functions,
  shared: new Map(),
})

/**
 * The asserts of an image that may not hold for a document. For each it is known which names a document
 * must have for that, so all others need not even be read.
 */
const relevantAsserts = ({ count, needs }: NonNullable<Scoped["tests"]>, names: Names) => {
  /** Per assert: where its names end in `ids`. */
  const ends = new Int32Array(count)
  let ids: Int32Array | undefined
  let known = 0
  let relevant: number[] = []
  return (tree: Tree) => {
    if (tree.serial === known) return relevant
    if (!ids) {
      const all: number[] = []
      const add = (test: NameTest, attribute: boolean) => void all.push(mentionId(test, attribute, names))
      for (let i = 0; i < count; i++) {
        needs(i, add)
        ends[i] = all.length
      }
      ids = Int32Array.from(all)
    }
    relevant = []
    for (let i = 0, k = 0; i < count; i++) {
      const end = ends[i]!
      while (k < end && tree.has(ids[k]!)) k++
      if (k === end) relevant.push(i)
      k = end
    }
    known = tree.serial
    return relevant
  }
}

const compileProgram = (schema: CompiledSchematron) => {
  const functions = new Map<string, UserFunction | ((arg: string) => boolean)>()
  const names = namesOf(schema.namespaces, functions)

  // Variables are resolved as Scope (lets.ts) does: a let sees the ones before it.
  const globalAt = once((lets: ReadonlyArray<Let>) =>
    once((i: number): Expr | undefined => {
      const e = compileXPath(lets[i]!.ast?.() ?? lets[i]!.value, names, (name) => globalNamed(lets, name, i))
      return e && globalVariable(e)
    }),
  )
  const globalNamed = (lets: ReadonlyArray<Let>, name: string, limit: number) => {
    const i = indexOf(lets, name, limit)
    return i < 0 ? undefined : globalAt(lets)(i)
  }

  /** Functions that are not in `functions` yet, which only the first rule has to look at. */
  let missing = [...(schema.functions.definitions ?? [])]
  return once((rule: CompiledRule): RuleProgram => {
    const scope = scopeOf(rule)
    const expected = (i: number) => rule.asserts[i]!.kind === "assert"
    if (!scope) return { select: undefined, count: rule.asserts.length, expected, relevant: undefined, test: () => undefined, message: () => undefined }
    const { globals, locals, tests } = scope
    if (missing.length > 0)
      missing = missing.filter(([key, f]) => {
        const value = "call" in f ? globalNamed(globals, f.global, globals.length) : undefined
        if (!("call" in f)) functions.set(key, f)
        else if (value?.constant) functions.set(key, (arg) => f.call(arg, value.one(0) as string, matches))
        return !functions.has(key)
      })
    const localAt = once((i: number): Expr | undefined => {
      const e = compileXPath(locals[i]!.ast?.() ?? locals[i]!.value, names, (name) => variable(name, i))
      return e && ruleVariable(e)
    })
    const variable = (name: string, limit = locals.length): Expr | undefined => {
      const i = indexOf(locals, name, limit)
      return i < 0 ? globalNamed(globals, name, globals.length) : localAt(i)
    }

    const global = (name: string) => globalNamed(globals, name, globals.length)
    const select = scope.ast ? undefined : compileXPath(scope.expr, names, global)
    return {
      relevant: tests && relevantAsserts(tests, names),
      select: scope.ast ? selectionOf(scope.ast(), names, global) : select?.type === "node" ? () => select.all(0) as number[] : undefined,
      count: tests?.count ?? rule.asserts.length,
      expected: tests ? (i) => !tests.isReport(i) : expected,
      test: lazily((i) => {
        if (tests) return testOf(tests.ast(i), names, variable)
        const a = scopeOf(rule.asserts[i]!)
        const e = a?.locals === locals ? compileXPath(a.expr, names, variable) : undefined
        return e && ((row) => e.test(row))
      }),
      message: ((parts) => (i: number, part: number) => parts(i)(part))(
        once((i: number) =>
          once((k: number) => {
            const part = rule.asserts[i]!.message[k]!
            if (part.kind === "text" || !scopeOf(rule.asserts[i]!)) return undefined
            const e = part.kind === "name" ? compileXPath(`name(${part.path})`, names, () => undefined) : compileXPath(part.expr, names, variable)
            return e && joined(e)
          }),
        ),
      ),
    }
  })
}

const programs = new WeakMap<CompiledSchematron["functions"], (rule: CompiledRule) => RuleProgram>()

/** Keyed by a part of the schema that copies of it share. */
export const programOf = (schema: CompiledSchematron) => {
  let program = programs.get(schema.functions)
  if (!program) programs.set(schema.functions, (program = compileProgram(schema)))
  return program
}
