// A compiled Schematron file, whether it was made from its source (compile.ts) or from an image
// (../image/image.ts). Every validation needs this, and only few need compile.ts.
import type { Element } from "../dom.ts"
import type { Ast } from "../fast/parse.ts"
import type { AstReader } from "../image/ast.ts"
import { SchematronCompileError } from "./errors.ts"
import type { Let } from "./lets.ts"
import type { CompiledFunctions } from "./native.ts"

export const SCH_NS = "http://purl.oclc.org/dsdl/schematron"

export type Flag = "fatal" | "error" | "warning" | "information"

export type MessagePart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "name"; readonly path: string | undefined }
  | { readonly kind: "value-of"; readonly expr: string }

export interface CompiledAssert {
  readonly id: string
  readonly flag: Flag
  readonly kind: "assert" | "report"
  /** Test expression: upstream, unmodified, unless an erratum (errata.ts) replaces it. */
  readonly test: string
  /** Test with the lets it needs bound in front (what is evaluated). */
  readonly expr: string
  readonly message: ReadonlyArray<MessagePart>
  /** Lets needed by value-of expressions in the message, as a prefix ("let ... return "). */
  readonly messagePrelude: string
}

export interface CompiledRule {
  readonly context: string
  /** Expression selecting every node this rule's context matches, evaluated at the document node. */
  readonly select: string
  readonly asserts: ReadonlyArray<CompiledAssert>
}

export interface CompiledPattern {
  readonly id: string | undefined
  readonly rules: ReadonlyArray<CompiledRule>
}

export interface CompiledSchematron {
  readonly title: string
  readonly namespaces: Readonly<Record<string, string>>
  readonly functions: CompiledFunctions
  readonly patterns: ReadonlyArray<CompiledPattern>
  /** See CompileOptions in compile.ts. */
  readonly shipped?: boolean
}

/** What program.ts needs to compile an expression, for the asserts and rules made here or in image.ts. */
export interface Scoped {
  readonly expr: string
  /** `expr`, if it is already parsed. */
  readonly ast?: () => Ast
  readonly globals: ReadonlyArray<Let>
  readonly locals: ReadonlyArray<Let>
  /** For a rule: its asserts, if they need not be made to be evaluated. */
  readonly tests?: { readonly count: number; readonly isReport: (assert: number) => boolean; readonly ast: (assert: number) => Ast; readonly needs: AstReader["needs"] }
}
export const scoped = new WeakMap<CompiledRule | CompiledAssert, Scoped>()
export const scopeOf = (o: CompiledRule | CompiledAssert) => scoped.get(o)

export const requireAttr = (el: Element, name: string) => {
  const v = el.getAttribute(name)
  if (v === null) throw new SchematronCompileError(`<${el.localName}> without @${name}`)
  return v
}

export const readMessage = (el: Element): MessagePart[] => {
  const parts: MessagePart[] = []
  const walk = (n: Element) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3 || c.nodeType === 4) parts.push({ kind: "text", text: c.nodeValue ?? "" })
      else if (c.nodeType === 1) {
        const e = c as Element
        if (e.namespaceURI === SCH_NS && e.localName === "name") parts.push({ kind: "name", path: e.getAttribute("path") ?? undefined })
        else if (e.namespaceURI === SCH_NS && e.localName === "value-of") parts.push({ kind: "value-of", expr: requireAttr(e, "select") })
        else walk(e) // emph, dir, span, foreign elements: keep their text
      }
    }
  }
  walk(el)
  return parts
}
