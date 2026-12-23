// Schematron <let> scoping. Lets are bound by composing XPath 3.1 `let` clauses in front of the
// upstream expression, so typed values (xs:decimal, nodes, sequences) are never round-tripped
// through JavaScript.

import type { Ast } from "../fast/parse.ts"

export interface Let {
  readonly name: string
  readonly value: string
  /** `value`, if it is already parsed. */
  readonly ast?: () => Ast
}

const VAR_REF = /\$((?:[A-Za-z_][\w.-]*:)?[A-Za-z_][\w.-]*)/g

const stripStrings = (s: string) => s.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'/g, "''")

/** Names of variables referenced in an expression (lexical scan; over-approximation is harmless). */
export const varRefs = (expr: string): Set<string> => {
  const out = new Set<string>()
  for (const m of stripStrings(expr).matchAll(VAR_REF)) out.add(m[1]!)
  return out
}

export const stringLiteral = (s: string) => `'${s.replace(/'/g, "''")}'`

/** `let $a := (..), $b := (..) return ` for the given lets, or "" if none. */
export const letPrefix = (lets: ReadonlyArray<Let>) =>
  lets.length === 0 ? "" : `let ${lets.map((l) => `$${l.name} := (${l.value})`).join(", ")} return `

export class Scope {
  readonly globals: ReadonlyArray<Let>
  readonly locals: ReadonlyArray<Let>
  readonly globalValue: (l: Let) => string
  readonly shadowed: ReadonlySet<string>

  /**
   * @param globals schema- and pattern-level lets (document order)
   * @param locals rule-level lets (document order)
   * @param globalValue how a global's value is bound (default: evaluated against the document node)
   * @param shadowed names that are bound elsewhere (e.g. function parameters) and hide globals
   */
  constructor(
    globals: ReadonlyArray<Let>,
    locals: ReadonlyArray<Let> = [],
    globalValue: (l: Let) => string = (l) => `root(.) ! (${l.value})`,
    shadowed: ReadonlySet<string> = new Set(),
  ) {
    this.globals = globals
    this.locals = locals
    this.globalValue = globalValue
    this.shadowed = shadowed
  }

  /** The lets that `exprs` (transitively) needs, in declaration order: globals first, then locals. */
  needed(...exprs: string[]): Let[] {
    const needG = new Set<number>()
    const needL = new Set<number>()
    const lastIndex = (lets: ReadonlyArray<Let>, name: string, limit: number) => {
      for (let i = Math.min(limit, lets.length) - 1; i >= 0; i--) if (lets[i]!.name === name) return i
      return -1
    }
    const visit = (expr: string, localLimit: number, globalLimit: number) => {
      for (const ref of varRefs(expr)) {
        // A let only sees lets declared before it; a local shadows a global of the same name.
        const li = lastIndex(this.locals, ref, localLimit)
        if (li >= 0) {
          if (!needL.has(li)) {
            needL.add(li)
            visit(this.locals[li]!.value, li, this.globals.length)
          }
          continue
        }
        if (this.shadowed.has(ref)) continue
        const gi = lastIndex(this.globals, ref, globalLimit)
        if (gi >= 0 && !needG.has(gi)) {
          needG.add(gi)
          visit(this.globals[gi]!.value, 0, gi)
        }
      }
    }
    for (const e of exprs) visit(e, this.locals.length, this.globals.length)
    return [
      ...[...needG].sort((a, b) => a - b).map((i) => ({ name: this.globals[i]!.name, value: this.globalValue(this.globals[i]!) })),
      ...[...needL].sort((a, b) => a - b).map((i) => this.locals[i]!),
    ]
  }

  prefixFor(...exprs: string[]): string {
    return letPrefix(this.needed(...exprs))
  }
}
