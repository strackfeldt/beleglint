// Compiles an unmodified ISO Schematron file (queryBinding xslt2) into a structure the runner can
// evaluate with fontoxpath. Nothing is rewritten into code: rule contexts, tests and lets are kept
// as the upstream XPath strings and only composed (lets → XPath `let` clauses).
//
// Semantics follow SchXslt, which KoSIT uses to compile the official rules:
// - all patterns of the active phase run independently; within a pattern, the first rule whose
//   context matches a node wins (later rules are "shadowed" for that node);
// - schema-level and pattern-level <let>s are global variables evaluated against the document;
//   rule-level <let>s are evaluated against the context node, in order;
// - the document node, every element and every attribute are candidate context nodes.
import { attach, type Element } from "../dom.ts"
import { parseDocument } from "../fast/documents.ts"
import type { Ast } from "../fast/parse.ts"
import type { AstReader } from "../image/ast.ts"
import { translateFunctions, type CompiledFunctions } from "./functions.ts"
import { Scope, type Let, stringLiteral } from "./lets.ts"
import { patternToSelect } from "./match.ts"
import { SchematronCompileError } from "./errors.ts"
import { orderChargePredicates, type Erratum } from "./errata.ts"
import { codeLists } from "./code-lists.ts"

export const SCH_NS = "http://purl.oclc.org/dsdl/schematron"
export const XSL_NS = "http://www.w3.org/1999/XSL/Transform"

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
  /** See CompileOptions. */
  readonly shipped?: boolean
}

export { SchematronCompileError }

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

/** Resolves an include href relative to the including file; returns the file content. */
export type IncludeResolver = (href: string, from: string) => { readonly path: string; readonly content: string }

export interface CompileOptions {
  /** Path of the main file (used to resolve includes). */
  readonly path?: string
  readonly resolveInclude?: IncludeResolver
  /** Phase to use; default: the schema's defaultPhase, else all patterns. */
  readonly phase?: string
  /** Assert corrections (see errata.ts); each must match its upstream test exactly. */
  readonly errata?: ReadonlyArray<Erratum>
  /**
   * One of the rule files that come with beleglint. Their expressions run as closures (program.ts),
   * whose results are compared with KoSIT's for exactly these files, and fontoxpath is only prepared
   * when it has to evaluate something. All other rules run on fontoxpath, which knows all of XPath.
   * Asked once all includes and code lists are resolved.
   */
  readonly shipped?: () => boolean
}

const schChildren = (el: Element, localName?: string) =>
  el.children.filter((c) => c.namespaceURI === SCH_NS && (localName === undefined || c.localName === localName))

const requireAttr = (el: Element, name: string) => {
  const v = el.getAttribute(name)
  if (v === null) throw new SchematronCompileError(`<${el.localName}> without @${name}`)
  return v
}

const UNSUPPORTED = new Set(["extends", "param"])

/**
 * Expands <include> in place (recursively). Included files are parsed and their document element
 * replaces the <include> element, as ISO Schematron specifies.
 */
const expandIncludes = (el: Element, path: string, resolve: IncludeResolver | undefined, depth = 0): void => {
  if (depth > 20) throw new SchematronCompileError("include depth > 20 (cycle?)")
  for (const child of el.children) {
    if (child.namespaceURI === SCH_NS && child.localName === "include") {
      if (!resolve) throw new SchematronCompileError(`<include href="${child.getAttribute("href")}"> but no include resolver given`)
      const r = resolve(requireAttr(child, "href"), path)
      const included = parseDocument(r.content).documentElement
      if (!included) throw new SchematronCompileError(`included file ${r.path} is empty`)
      attach(el, included, child)
      expandIncludes(included, r.path, resolve, depth + 1)
    } else {
      expandIncludes(child, path, resolve, depth)
    }
  }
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

const FLAGS: ReadonlySet<string> = new Set(["fatal", "error", "warning", "information"])

export const compileSchematron = (source: string, options: CompileOptions = {}): CompiledSchematron => {
  const doc = parseDocument(source)
  const schema = doc.documentElement
  if (!schema || schema.namespaceURI !== SCH_NS || schema.localName !== "schema")
    throw new SchematronCompileError("not an ISO Schematron schema (root must be sch:schema)")
  const qb = schema.getAttribute("queryBinding")
  if (qb !== null && !["xslt2", "xslt3", "xpath2", "xpath3", "xpath31"].includes(qb.toLowerCase()))
    throw new SchematronCompileError(`unsupported queryBinding "${qb}" (supported: xslt2/xslt3/xpath2/xpath3)`)

  expandIncludes(schema, options.path ?? "", options.resolveInclude)

  for (const el of schema.getElementsByTagNameNS(SCH_NS, "*")) {
    if (UNSUPPORTED.has(el.localName)) throw new SchematronCompileError(`unsupported Schematron element <${el.localName}>`)
    if (el.getAttribute("abstract") === "true") throw new SchematronCompileError(`abstract ${el.localName}s are not supported; use the preprocessed schema`)
    if (el.localName === "pattern" && el.hasAttribute("is-a")) throw new SchematronCompileError("pattern/@is-a is not supported; use the preprocessed schema")
  }

  // Namespaces: <ns> declarations; the function translator may remap function namespaces.
  const namespaces: Record<string, string> = { xs: "http://www.w3.org/2001/XMLSchema" }
  for (const ns of schema.getElementsByTagNameNS(SCH_NS, "ns")) namespaces[requireAttr(ns, "prefix")] = requireAttr(ns, "uri")

  // Active patterns.
  const phaseId = options.phase ?? schema.getAttribute("defaultPhase") ?? "#ALL"
  let active: Set<string> | undefined
  if (phaseId !== "#ALL" && phaseId !== "#DEFAULT") {
    const phase = schChildren(schema, "phase").find((p) => p.getAttribute("id") === phaseId)
    if (!phase) throw new SchematronCompileError(`phase "${phaseId}" not found`)
    active = new Set(schChildren(phase, "active").map((a) => requireAttr(a, "pattern")))
  }

  // Patterns may be nested one level by includes (an included file's root is a <pattern>).
  const allPatterns = schema.getElementsByTagNameNS(SCH_NS, "pattern")

  // Global lets: schema-level and pattern-level (including of inactive patterns, as SchXslt does), document order.
  const globals: Let[] = []
  const collectLets = (el: Element) => {
    for (const c of el.children) {
      if (c.namespaceURI !== SCH_NS) continue
      if (c.localName === "let") globals.push({ name: requireAttr(c, "name"), value: c.getAttribute("value") ?? stringLiteral(c.textContent ?? "") })
      else if (c.localName === "pattern") collectLets(c)
    }
  }
  collectLets(schema)

  const inline = codeLists(globals, (href) => {
    if (!options.resolveInclude) throw new SchematronCompileError(`document('${href}') but no include resolver given`)
    return options.resolveInclude(href, options.path ?? "").content
  }, (text) => schema.getElementsByTagNameNS("*", "*").some((e) => e.attributes.some((a) => a.value.includes(text)) || e.childNodes.some((c) => c.nodeType !== 1 && c.nodeValue?.includes(text))))

  const functions = translateFunctions(
    schema.getElementsByTagNameNS(XSL_NS, "function"),
    namespaces,
    globals,
    source,
  )
  Object.assign(namespaces, functions.namespaces)

  const patterns: CompiledPattern[] = []
  for (const p of allPatterns) {
    const id = p.getAttribute("id") ?? undefined
    if (active && (id === undefined || !active.has(id))) continue
    const rules: CompiledRule[] = []
    for (const r of schChildren(p, "rule")) {
      const context = requireAttr(r, "context")
      const locals: Let[] = schChildren(r, "let").map((l) => ({ name: requireAttr(l, "name"), value: l.getAttribute("value") ?? stringLiteral(l.textContent ?? "") }))
      const ruleScope = new Scope(globals, locals)
      const ctxScope = new Scope(globals, [])
      const select = patternToSelect(context)
      const asserts: CompiledAssert[] = []
      for (const a of r.children) {
        if (a.namespaceURI !== SCH_NS || (a.localName !== "assert" && a.localName !== "report")) continue
        const upstreamTest = requireAttr(a, "test")
        const id = a.getAttribute("id") ?? ""
        const erratum = options.errata?.find((e) => e.id === id)
        if (erratum && erratum.upstream !== upstreamTest)
          throw new SchematronCompileError(`erratum for ${erratum.id} expects test "${erratum.upstream}", upstream has "${upstreamTest}"`)
        const test = erratum ? erratum.test : upstreamTest
        const expr = inline(orderChargePredicates(options.path ?? "", id, test))
        const flag = a.getAttribute("flag") ?? "error"
        if (!FLAGS.has(flag)) throw new SchematronCompileError(`unknown flag "${flag}" on ${a.getAttribute("id") ?? test}`)
        const message = readMessage(a)
        const valueExprs = message.flatMap((m) => (m.kind === "value-of" ? [m.expr] : []))
        const assert: CompiledAssert = {
          id,
          flag: flag as Flag,
          kind: a.localName,
          test,
          get expr() {
            return ruleScope.prefixFor(expr) + `(${expr})`
          },
          message,
          get messagePrelude() {
            return ruleScope.prefixFor(...valueExprs)
          },
        }
        scoped.set(assert, { expr, globals, locals })
        asserts.push(assert)
      }
      const rule: CompiledRule = {
        context,
        get select() {
          return ctxScope.prefixFor(context) + `(${select})`
        },
        asserts,
      }
      scoped.set(rule, { expr: select, globals, locals })
      rules.push(rule)
    }
    patterns.push({ id, rules })
  }
  const shipped = options.shipped?.() === true
  if (!shipped) functions.register?.()

  return {
    ...(shipped ? { shipped: true } : {}),
    title: schChildren(schema, "title")[0]?.textContent?.trim() ?? "",
    namespaces,
    functions,
    patterns,
  }
}

