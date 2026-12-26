// xsl:function definitions embedded in Schematron (XRechnung ships ~13, partly from PEPPOL) are
// translated structurally into XQuery 3.1 library modules and registered with fontoxpath:
//   xsl:param → typed parameter, xsl:variable → let, xsl:sequence → expression,
//   xsl:choose/when/otherwise and xsl:if → if/then/else.
// The XPath inside is copied unchanged. Function namespaces are made unique per schema so that two
// rule-set versions with different `u:` functions can be loaded side by side (fontoxpath's module
// registry is global).
//
// A function that is slow to interpret can have a native implementation, pinned to a fingerprint of
// the upstream definition: if upstream changes the function, compilation fails instead of silently
// running stale native code.
import type { Element, Node } from "../dom.ts"
import type { UserFunction } from "../fast/xpath.ts"
import { fontoxpath } from "../lazy.ts"
import { inParts, isBlank } from "../fast/text.ts"
import { Scope, letPrefix, stringLiteral, type Let } from "./lets.ts"
import { SchematronCompileError } from "./errors.ts"

const XSL_NS = "http://www.w3.org/1999/XSL/Transform"

export interface CompiledFunctions {
  /** Prefix → (unique) namespace URI for every function namespace. */
  readonly namespaces: Readonly<Record<string, string>>
  /** Prefix → module URI, passed to fontoxpath as `moduleImports`. */
  readonly moduleImports: Readonly<Record<string, string>>
  /** Names of functions that run natively instead of being interpreted. */
  readonly native: ReadonlyArray<string>
  /** By `{namespace}local`; native ones as in NATIVE. */
  readonly definitions?: ReadonlyMap<string, UserFunction | NativeFunction>
  /** Make the functions known to fontoxpath (once). */
  readonly register?: () => void
}

/** FNV-1a 32-bit over whitespace-normalised text. */
export const fingerprint = (text: string): string => {
  let h = 0x811c9dc5
  for (const ch of text.replace(/\s+/g, " ").trim()) {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, "0")
}

/** Tells texts apart that differ in anything, also in white space. Not for secrets. */
const keyOf = (text: string): string =>
  [0x811c9dc5, 0x9e3779b1, 0xc2b2ae35, 0x27d4eb2f]
    .map((seed) => {
      let h = seed
      for (let i = 0; i < text.length; i++) h = Math.imul((h ^ text.charCodeAt(i)) + (seed >>> 7), 0x01000193) ^ (h >>> 15)
      return (h >>> 0).toString(16).padStart(8, "0")
    })
    .join("")

/** Everything that a function definition says. */
const contentOf = (node: Node): unknown => {
  if (node.nodeType !== 1) return node.nodeType === 3 ? node.textContent : null
  const e = node as Element
  return [e.namespaceURI, e.localName, e.attributes.map((a) => [a.name, a.value]), e.childNodes.map(contentOf)]
}

export interface NativeFunction {
  /** Fingerprint of the upstream xsl:function element this replaces. */
  readonly fingerprints: ReadonlyArray<string>
  readonly params: ReadonlyArray<string>
  readonly returns: string
  /** A schema variable the function uses. */
  readonly global: string
  readonly call: (arg: string, global: string, matches: (input: string, pattern: string) => boolean) => boolean
}

// Keyed by "{namespace-uri}local-name" of the upstream (not remapped) namespace.
export const NATIVE: Readonly<Record<string, NativeFunction>> = {
  // XRechnung: IBAN check digits (ISO 13616 mod 97 over a ~30-digit integer).
  "{xrechnung}checkIBAN": {
    fingerprints: ["20c91810" /* XRechnung Schematron 2.6.0 */],
    params: ["xs:string"],
    returns: "xs:boolean",
    global: "XR-IBAN-REGEX",
    call: (iban, regex, matches) => {
      // normalize-space(replace($iban, '([\s])', ''))  — XPath \s is [ \t\n\r]
      const normalized = inParts(iban, (part) => part.split(/[ \t\n\r]+/).join(""))
      if (!matches(normalized, regex)) return false
      const rearranged = normalized.slice(4) + normalized.slice(0, 2).toUpperCase() + normalized.slice(2, 4)
      let digits = ""
      for (const ch of rearranged) {
        const cp = ch.codePointAt(0)!
        digits += String(cp > 64 ? cp - 55 : cp - 48)
      }
      if (!/^-?\d+$/.test(digits)) return false
      return BigInt(digits) % 97n === 1n
    },
  },
}

export const nativeFunction = (key: string): NativeFunction => NATIVE[key]!

const registeredModules = new Set<string>()
const registeredNative = new Set<string>()

const xslChildren = (el: Element) => el.children.filter((c) => c.namespaceURI === XSL_NS)

/** Translate an XSLT sequence constructor (list of child nodes) into one XQuery expression. */
const translateSequence = (nodes: ReadonlyArray<Node>): string => {
  const items: string[] = []
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!
    if (n.nodeType === 3 || n.nodeType === 4) {
      const text = n.nodeValue ?? ""
      if (!isBlank(text)) items.push(stringLiteral(text))
      continue
    }
    if (n.nodeType !== 1) continue
    const el = n as Element
    if (el.namespaceURI !== XSL_NS) throw new SchematronCompileError(`literal result element <${el.nodeName}> in xsl:function is not supported`)
    switch (el.localName) {
      case "variable": {
        const name = el.getAttribute("name")!
        const rest = translateSequence(nodes.slice(i + 1))
        items.push(`let $${name} := (${variableValue(el)}) return (${rest})`)
        return seq(items)
      }
      case "sequence":
        items.push(el.getAttribute("select") ?? translateSequence(el.childNodes))
        break
      case "value-of":
        items.push(`string-join((${el.getAttribute("select") ?? translateSequence(el.childNodes)}) ! string(.), ${stringLiteral(el.getAttribute("separator") ?? " ")})`)
        break
      case "if":
        items.push(`if (${el.getAttribute("test")}) then (${translateSequence(el.childNodes)}) else ()`)
        break
      case "choose": {
        const branches = xslChildren(el)
        let expr = "()"
        for (const b of [...branches].reverse()) {
          if (b.localName === "otherwise") expr = `(${translateSequence(b.childNodes)})`
          else if (b.localName === "when") expr = `if (${b.getAttribute("test")}) then (${translateSequence(b.childNodes)}) else ${expr}`
        }
        items.push(expr)
        break
      }
      default:
        throw new SchematronCompileError(`xsl:${el.localName} in xsl:function is not supported`)
    }
  }
  return seq(items)
}

const seq = (items: string[]) => (items.length === 1 ? items[0]! : `(${items.join(", ")})`)

const variableValue = (el: Element): string => {
  const select = el.getAttribute("select")
  if (select !== null) return select
  // Content without @as builds a temporary tree; for the text-only content used in practice its
  // string value is what matters.
  if (!el.hasAttribute("as") && el.children.length === 0) return stringLiteral(el.textContent ?? "")
  return translateSequence(el.childNodes)
}

const splitQName = (qn: string) => {
  const i = qn.indexOf(":")
  if (i < 0) throw new SchematronCompileError(`xsl:function name "${qn}" has no namespace prefix`)
  return [qn.slice(0, i), qn.slice(i + 1)] as const
}

export const translateFunctions = (
  fnElements: Iterable<Element>,
  schemaNamespaces: Readonly<Record<string, string>>,
  globals: ReadonlyArray<Let>,
  schemaKey: string,
): CompiledFunctions => {
  const fns = [...fnElements]
  if (fns.length === 0) return { namespaces: {}, moduleImports: {}, native: [], definitions: new Map(), register: () => {} }
  // fontoxpath knows functions by name only, for all schemas. Included files may differ, too.
  const uriOf = (fn: Element) => fn.lookupNamespaceURI(splitQName(fn.getAttribute("name") ?? "")[0])
  const suffix = `#beleglint-${keyOf(JSON.stringify([schemaKey, Object.entries(schemaNamespaces).sort(([a], [b]) => (a < b ? -1 : 1)), fns.map((f) => [uriOf(f), contentOf(f)]), globals.map((g) => [g.name, g.value])]))}`
  // Constant globals referenced from function bodies: bound inside the function (no context item).
  const fnScope = (params: ReadonlySet<string>) => new Scope(globals, [], (l) => l.value, params)
  const globalValue = (name: string) => {
    const scope = new Scope(globals, [], (l) => l.value)
    return fontoxpath.get().evaluateXPathToString(scope.prefixFor(`$${name}`) + `$${name}`, null)
  }

  // Group by upstream namespace URI.
  const byNs = new Map<string, { prefix: string; decls: string[] }>()
  const namespaces: Record<string, string> = {}
  const moduleImports: Record<string, string> = {}
  const native: string[] = []
  const definitions = new Map<string, UserFunction | NativeFunction>()

  for (const fn of fns) {
    const qname = fn.getAttribute("name") ?? ""
    const [prefix, local] = splitQName(qname)
    const uri = fn.lookupNamespaceURI(prefix) ?? schemaNamespaces[prefix]
    if (!uri) throw new SchematronCompileError(`unbound prefix in xsl:function name "${qname}"`)
    const uniqueUri = uri + suffix
    // Every prefix bound to this namespace (in <ns> or on the function) resolves to the unique URI.
    namespaces[prefix] = uniqueUri
    for (const [p, u] of Object.entries(schemaNamespaces)) if (u === uri) namespaces[p] = uniqueUri

    const nativeFn = NATIVE[`{${uri}}${local}`]
    if (nativeFn) {
      const fp = fingerprint(paramsAndBodyText(fn) + "|" + (fn.textContent ?? ""))
      if (!nativeFn.fingerprints.includes(fp))
        throw new SchematronCompileError(`upstream definition of ${qname} changed (fingerprint ${fp}); the native implementation must be re-checked`)
      definitions.set(`{${uniqueUri}}${local}`, nativeFn)
      native.push(qname)
      continue
    }

    const params = xslChildren(fn).filter((c) => c.localName === "param")
    const paramNames = new Set(params.map((p) => p.getAttribute("name")!))
    const body = fn.childNodes.filter((n) => !(n.nodeType === 1 && (n as Element).namespaceURI === XSL_NS && (n as Element).localName === "param"))
    const bodyExpr = translateSequence(body)
    const lets = fnScope(paramNames).needed(bodyExpr)
    if (lets.length === 0)
      definitions.set(`{${uniqueUri}}${local}`, {
        params: params.map((p) => ({ name: p.getAttribute("name")!, as: p.getAttribute("as") ?? undefined })),
        body: bodyExpr,
        as: fn.getAttribute("as") ?? undefined,
      })
    const sig = params.map((p) => `$${p.getAttribute("name")} as ${p.getAttribute("as") ?? "item()*"}`).join(", ")
    const as = fn.getAttribute("as")
    const decl = `declare function ${prefix}:${local}(${sig})${as ? ` as ${as}` : ""} {\n  ${letPrefix(lets)}(${bodyExpr})\n};`
    const entry = byNs.get(uniqueUri) ?? { prefix, decls: [] }
    entry.decls.push(decl)
    byNs.set(uniqueUri, entry)
  }

  for (const [uniqueUri, { prefix }] of byNs) {
    moduleImports[prefix] = uniqueUri
    for (const [p, u] of Object.entries(namespaces)) if (u === uniqueUri) moduleImports[p] = uniqueUri
  }

  const register = () => {
    const { evaluateXPathToBoolean, registerCustomXPathFunction, registerXQueryModule } = fontoxpath.get()
    const matches = (s: string, r: string) => evaluateXPathToBoolean("matches($s, $r)", null, null, { s, r })
    for (const [key, f] of definitions) {
      if (!("call" in f) || registeredNative.has(key)) continue
      const [, namespaceURI, localName] = /^\{(.*)\}(.*)$/.exec(key)!
      let global: string | undefined
      registerCustomXPathFunction({ namespaceURI: namespaceURI!, localName: localName! }, [...f.params], f.returns, ((_context: unknown, arg: string) => f.call(arg, (global ??= globalValue(f.global)), matches)) as never)
      registeredNative.add(key)
    }
    for (const [uniqueUri, { prefix, decls }] of byNs) {
      if (registeredModules.has(uniqueUri)) continue
      const nsDecls = Object.entries({ ...schemaNamespaces, ...namespaces })
        .filter(([p]) => p !== prefix && p !== "xs" && p !== "xml")
        .map(([p, u]) => `declare namespace ${p} = ${stringLiteral(u)};`)
      const module = [`module namespace ${prefix} = ${stringLiteral(uniqueUri)};`, ...nsDecls, ...decls].join("\n")
      try {
        registerXQueryModule(module)
      } catch (e) {
        throw new SchematronCompileError(`could not register functions of namespace ${uniqueUri}: ${(e as Error).message}\n${module}`)
      }
      registeredModules.add(uniqueUri)
    }
  }
  return { namespaces, moduleImports, native, definitions, register }
}

/** Canonical text of a function definition (params, selects, tests) for fingerprinting. */
const paramsAndBodyText = (fn: Element): string => {
  const parts: string[] = []
  const walk = (el: Element) => {
    parts.push(el.localName, ...el.attributes.map((a) => `${a.name}=${a.value}`))
    for (const c of el.children) walk(c)
  }
  walk(fn)
  return parts.join("|")
}
