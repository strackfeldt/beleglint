// Builds targeted/auto/: a few invoices that make the "forbidden element" asserts fail.
//
// About a thousand reach gaps (reach-baseline.json, neverFailed) are asserts of the form
// `not(<path>)`: UBL-CR-*, CII-SR-*, the DT rules and a few BR-O rules. The generated and mutated
// corpora never contain these elements, so the asserts never fail. This script takes donor invoices
// (corpus/, generated/) and, per target, adds the forbidden element or attribute:
//   - find the rule's context nodes (first matching rule per pattern wins, like Schematron),
//   - create the missing part of the path (reuse existing ancestors), give it a plausible value,
//   - try each insertion position among the siblings and repair the subtree from the XML Schema
//     errors (missing children, required attributes, wrong values),
//   - keep the change only if the whole document is still XSD-valid (KoSIT skips Schematron
//     otherwise) and the target assert now fails.
// Many targets are packed into one document. Every few insertions the full rule set runs to make
// sure the scenario is unchanged and no engine problems occur. Donors are picked greedily: the one
// whose rule contexts match most of the remaining targets first. Deterministic. Usage:
//   node --conditions=source src/gen/build-targeted.ts [--max-docs 20]
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Element, type Document, type Node } from "slimdom"
import { runRuleSet, runSchematron, selectRuleSet, type CompiledRuleSet, type CompiledSchematron } from "../../../core/src/internals.ts"
import type { RuleSet } from "beleglint"
import { compiled, coverageKey, kositConfigs, loadManifest, runOurs } from "../compare.ts"
import { parse, serialize } from "./mutate.ts"

type Pattern = CompiledSchematron["patterns"][number]
type Rule = Pattern["rules"][number]
type Assert = Rule["asserts"][number]

const args = process.argv.slice(2)
const opt = (name: string, def: number) => {
  const i = args.indexOf(name)
  return i >= 0 ? Number(args[i + 1]) : def
}
const MAX_DOCS = opt("--max-docs", 20)
const MAX_DONOR_BYTES = 100_000
const CHECKPOINT = 25

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..")
const OUT = join(ROOT, "targeted/auto")
const manifest = loadManifest()
const config = kositConfigs(manifest)[0]!
const enc = new TextEncoder()
const t0 = performance.now()
const elapsed = () => `${((performance.now() - t0) / 1000).toFixed(0)}s`

// --- targets -----------------------------------------------------------------------------------
const SIMPLE = /^not\(\s*([\w:@/.-]+)\s*\)$/
const baseline = JSON.parse(readFileSync(join(ROOT, "reach-baseline.json"), "utf8")) as { neverFailed: string[] }
const neverFailed = new Set(baseline.neverFailed)

interface Target {
  readonly key: string
  readonly schema: CompiledSchematron
  readonly pattern: Pattern
  readonly ruleIndex: number
  readonly assert: Assert
  readonly path: string
}

const comparable = manifest.ruleSets.filter((r) => r.kositComparable && r.origin.kind === "kosit-scenario" && r.origin.config === config)
/** Per rule set: target key → where its assert lives (first occurrence). */
const targetIndex = new Map<RuleSet, Map<string, Target>>()
const allTargets = new Set<string>()
for (const rs of comparable) {
  const idx = new Map<string, Target>()
  for (const step of compiled(rs).steps)
    if (step.kind === "schematron")
      for (const pattern of step.schema.patterns)
        pattern.rules.forEach((rule, ruleIndex) => {
          for (const assert of rule.asserts) {
            const key = coverageKey(rs, assert.id)
            const m = SIMPLE.exec(assert.test.trim())
            if (!m || !neverFailed.has(key) || idx.has(key) || assert.kind !== "assert") continue
            idx.set(key, { key, schema: step.schema, pattern, ruleIndex, assert, path: m[1]! })
            allTargets.add(key)
          }
        })
  targetIndex.set(rs, idx)
}
console.log(`targets: ${allTargets.size} never-failed not(<path>) asserts`)

// --- documents ---------------------------------------------------------------------------------
interface Work {
  doc: Document
  readonly rs: RuleSet
  readonly scenario: string
  readonly xsdOnly: CompiledRuleSet
  readonly index: Map<string, Target>
}

const scenarioOf = (rs: RuleSet) => (rs.origin.kind === "kosit-scenario" ? rs.origin.scenario : "")

const open = (doc: Document): Work | undefined => {
  const candidates = manifest.ruleSets.filter((r) => r.origin.kind === "kosit-scenario" && r.origin.config === config)
  const sel = selectRuleSet(candidates, doc, "9999-12-31", "conformance", undefined, { asKosit: true })
  if (sel.kind === "none" || !targetIndex.has(sel.ruleSet)) return undefined
  const c = compiled(sel.ruleSet)
  return { doc, rs: sel.ruleSet, scenario: scenarioOf(sel.ruleSet), xsdOnly: { ...c, steps: c.steps.filter((s) => s.kind === "xsd") }, index: targetIndex.get(sel.ruleSet)! }
}

const xsdErrors = (w: Work): string[] =>
  runRuleSet(w.xsdOnly, enc.encode(serialize(w.doc)), w.doc).findings.map((f) => f.message)

/** Full run the way KoSIT would: same scenario, XSD-valid, Schematron ran, no engine problems. */
const fullCheck = (w: Work) => {
  const coverage = new Map<string, { pass: number; fail: number }>()
  const r = runOurs(enc.encode(serialize(w.doc)), config, manifest, { coverage })
  const ok = r.scenario === w.scenario && r.xsdValid === true && r.schematron.some(Boolean) && r.problems.length === 0
  return { ok, coverage }
}

// --- XPath helpers via the Schematron runner ---------------------------------------------------
const elementsOf = (n: Node): Element[] => {
  const out: Element[] = []
  const walk = (x: Node) => {
    if (x instanceof Element) out.push(x)
    for (const c of x.childNodes) walk(c)
  }
  walk(n)
  return out
}

/** Resolve a location like /ubl:Invoice[1]/cac:TaxTotal[1] (prefixes from the schema). */
const resolve = (doc: Document, location: string, ns: Readonly<Record<string, string>>): Element | undefined => {
  let cur: Node = doc
  for (const step of location.split("/").slice(1)) {
    const m = /^(?:Q\{([^}]*)\}|([\w.-]+):)?([\w.-]+)\[(\d+)\]$/.exec(step)
    if (!m) return undefined
    const uri = m[1] ?? (m[2] ? ns[m[2]] : null) ?? null
    let n = Number(m[4])
    let found: Element | undefined
    for (const c of cur.childNodes)
      if (c instanceof Element && c.localName === m[3] && c.namespaceURI === uri && --n === 0) {
        found = c
        break
      }
    if (!found) return undefined
    cur = found
  }
  return cur instanceof Element ? cur : undefined
}

/** Nodes the target's rule fires on: its select, minus nodes claimed by earlier rules of the pattern. */
const probeCache = new WeakMap<Target, CompiledSchematron>()
const contextNodes = (doc: Document, t: Target): Element[] => {
  let schema = probeCache.get(t)
  if (!schema) {
    const probe: Assert = { ...t.assert, id: "__probe", kind: "report", expr: "true()", test: "true()", message: [], messagePrelude: "" }
    const rules = t.pattern.rules.slice(0, t.ruleIndex + 1).map((r, i) => ({ ...r, asserts: i === t.ruleIndex ? [probe] : [] }))
    schema = { ...t.schema, patterns: [{ ...t.pattern, rules }] }
    probeCache.set(t, schema)
  }
  const r = runSchematron(schema, doc)
  return r.findings.flatMap((f) => resolve(doc, f.location, t.schema.namespaces) ?? [])
}

/** Does the target assert fail on this document (its pattern only, no dynamic errors)? */
const fails = (doc: Document, t: Target): boolean => {
  const coverage = new Map<string, { pass: number; fail: number }>()
  const r = runSchematron({ ...t.schema, patterns: [t.pattern] }, doc, { coverage })
  return r.problems.length === 0 && (coverage.get(t.assert.id)?.fail ?? 0) > 0
}

// --- building elements -------------------------------------------------------------------------
const UBL = /^urn:oasis:names:specification:ubl:/

const attrValue = (name: string): string =>
  ({
    currencyID: "EUR",
    unitCode: "C62",
    mimeCode: "text/plain",
    filename: "a.txt",
    format: "102",
    languageID: "de",
    languageLocaleID: "de",
    characterSetCode: "UTF-8",
    encodingCode: "Base64Encoding",
    schemeID: "0088",
    listID: "UNCL1001",
  })[name] ?? (/URI$|^uri$/.test(name) ? "http://example.com" : "1")

const leafText = (el: Element) => {
  const n = el.localName
  const ubl = UBL.test(el.namespaceURI ?? "")
  const attrs: Record<string, string> = {}
  let text = "1"
  if (/DateTimeString$|DateString$/.test(n)) (text = "20240101"), (attrs["format"] = "102")
  else if (/Date$/.test(n)) text = "2024-01-01"
  else if (/Time$/.test(n)) text = "12:00:00"
  else if (/Indicator$/.test(n)) text = "true"
  else if (/Amount$/.test(n)) (text = "1.00"), ubl && (attrs["currencyID"] = "EUR")
  else if (/Quantity$|Measure$/.test(n)) ubl && (attrs["unitCode"] = "C62")
  else if (/URI$/.test(n)) text = "http://example.com"
  else if (/BinaryObject$/.test(n)) (text = "QUJD"), (attrs["mimeCode"] = "text/plain"), (attrs["filename"] = "a.txt")
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  el.textContent = text
}

const prefixFor = (doc: Document, uri: string, fallback: string | null) => doc.documentElement?.lookupPrefix(uri) ?? fallback
const make = (doc: Document, uri: string, local: string, fallbackPrefix: string | null): Element => {
  const p = prefixFor(doc, uri, fallbackPrefix)
  return doc.createElementNS(uri, p ? `${p}:${local}` : local)
}

const TYPE_VALUES: Record<string, string> = {
  decimal: "1",
  integer: "1",
  nonNegativeInteger: "1",
  positiveInteger: "1",
  date: "2024-01-01",
  time: "12:00:00",
  dateTime: "2024-01-01T12:00:00",
  boolean: "true",
  anyURI: "http://example.com",
  base64Binary: "QUJD",
}
const FALLBACK_VALUES = ["1", "true", "2024-01-01", "20240101", "102", "EUR", "C62", "VAT", "S", "DE", "http://example.com", "x"]

const FOREIGN_NS = "urn:beleglint:conformance:targeted"
const ERR = /^Element '(?:\{([^}]*)\})?([^']+)'(?:, attribute '([^']+)')?: (.*)$/s
const qnames = (list: string) => [...list.matchAll(/\{([^}]+)\}([\w.-]+)/g)].map((m) => ({ uri: m[1]!, local: m[2]! }))

/**
 * Fix the XML Schema errors inside the subtree at `root` until the document is valid. Gives up
 * (false) on an error outside the subtree (wrong position) or one it cannot fix.
 * `fixedRoot`: root is an existing element that only got an attribute (its position is right).
 */
const repair = (w: Work, root: Element, fixedRoot: boolean): boolean => {
  const tries = new Map<string, number>()
  for (let i = 0; i < 30; i++) {
    const errs = xsdErrors(w)
    if (errs.length === 0) return true
    const m = ERR.exec(errs[0]!.trim())
    if (!m) return false
    const [, uri = null, local, attr, msg = ""] = m
    const subtree = elementsOf(root).filter((e) => e.localName === local && e.namespaceURI === uri)
    const notExpected = msg.includes("This element is not expected")
    const el = subtree.find((e) => !(notExpected && e === root))
    if (!el) return false
    const tryKey = `${local}|${attr ?? ""}|${msg}`
    const n = tries.get(tryKey) ?? 0
    tries.set(tryKey, n + 1)
    if (n > FALLBACK_VALUES.length) return false
    const setValue = (v: string) => (attr ? el.setAttribute(attr, v) : (el.textContent = v))
    let mm: RegExpExecArray | null
    if ((mm = /The attribute '([^']+)' is required but missing/.exec(msg))) el.setAttribute(mm[1]!, attrValue(mm[1]!))
    else if (/is not allowed/.test(msg) && attr) return false
    else if ((mm = /Missing child element\(s\)\. Expected is (?:one of )?\( (.*) \)/.exec(msg))) {
      // Wildcard content (ext:ExtensionContent): any element from a foreign namespace.
      const q = qnames(mm[1]!.replace(/##\w+\{[^}]*\}\*/g, "")).at(-1) ?? (/##(other|any)/.test(mm[1]!) ? { uri: FOREIGN_NS, local: "Content" } : undefined)
      if (!q || n > 0) return false
      const c = make(w.doc, q.uri, q.local, q.uri === FOREIGN_NS ? "x" : el.prefix)
      el.appendChild(c)
      leafText(c)
    } else if (notExpected && (mm = /Expected is (?:one of )?\( (.*) \)/.exec(msg))) {
      const q = qnames(mm[1]!).at(-1)
      if (!q || n > 0 || (fixedRoot && el === root)) return false
      const c = make(w.doc, q.uri, q.local, el.prefix)
      el.parentNode!.insertBefore(c, el)
      leafText(c)
    } else if (/Character content other than whitespace is not allowed/.test(msg)) {
      if (fixedRoot && el === root) return false
      for (const c of [...el.childNodes]) if (!(c instanceof Element)) el.removeChild(c)
    } else if ((mm = /fixed value constraint '([^']*)'/.exec(msg))) setValue(mm[1]!)
    else if ((mm = /\[facet 'enumeration'\].*set \{'([^']*)'/.exec(msg))) setValue(mm[1]!)
    else if ((mm = /not a valid value of the atomic type 'xs:(\w+)'/.exec(msg)) && TYPE_VALUES[mm[1]!] && n === 0) setValue(TYPE_VALUES[mm[1]!]!)
    else if (/not a valid value|\[facet/.test(msg)) setValue(FALLBACK_VALUES[n % FALLBACK_VALUES.length]!)
    else return false
  }
  return false
}

/** Insert `build()` under `parent` at the first position where the repaired document is valid. */
const insertAnywhere = (w: Work, parent: Element, build: () => Element): (() => void) | undefined => {
  const kids = [...parent.children]
  for (let k = kids.length; k >= 0; k--) {
    const el = build()
    parent.insertBefore(el, kids[k] ?? null)
    if (repair(w, el, false)) return () => el.parentNode?.removeChild(el)
    el.parentNode?.removeChild(el)
  }
  return undefined
}

const setAttr = (w: Work, el: Element, name: string): (() => void) | undefined => {
  if (el.hasAttribute(name)) return undefined
  el.setAttribute(name, attrValue(name))
  const before = el.textContent
  if (repair(w, el, true)) return () => el.removeAttribute(name)
  el.removeAttribute(name)
  if (el.textContent !== before) el.textContent = before
  return undefined
}

type Step = { readonly kind: "el"; readonly uri: string; readonly local: string; readonly prefix: string } | { readonly kind: "attr"; readonly name: string }

const parseSteps = (path: string, ns: Readonly<Record<string, string>>): Step[] | undefined => {
  const out: Step[] = []
  for (const s of path.split("/")) {
    if (s.startsWith("@")) out.push({ kind: "attr", name: s.slice(1) })
    else {
      const [p, l] = s.split(":")
      const uri = l && p ? ns[p] : undefined
      if (!uri || !l) return undefined
      out.push({ kind: "el", uri, local: l, prefix: p! })
    }
  }
  return out
}

const childNamed = (el: Element, s: Step & { kind: "el" }) => [...el.children].find((c) => c.localName === s.local && c.namespaceURI === s.uri)

/** Make `steps` exist below `base`. Returns an undo, or undefined if no valid way was found. */
const realize = (w: Work, base: Element, steps: Step[], replace = false): (() => void) | undefined => {
  let cur = base
  let i = 0
  for (; i < steps.length; i++) {
    const s = steps[i]!
    if (s.kind !== "el") break
    const c = childNamed(cur, s)
    if (!c) break
    cur = c
  }
  if (i === steps.length) return undefined
  const s = steps[i]!
  if (s.kind === "attr") return setAttr(w, cur, s.name)
  const rest = steps.slice(i)
  const build = () => {
    let top: Element | undefined
    let deepest: Element | undefined
    for (const r of rest) {
      if (r.kind === "attr") deepest!.setAttribute(r.name, attrValue(r.name))
      else {
        const e = make(w.doc, r.uri, r.local, r.prefix)
        if (deepest) deepest.appendChild(e)
        else top = e
        deepest = e
      }
    }
    const last = rest.findLast((r) => r.kind === "el")!
    const leaf = elementsOf(top!).find((e) => e.localName === (last as { local: string }).local && !e.firstElementChild)
    if (leaf) {
      const attrs = [...leaf.attributes].map((a) => [a.name, a.value] as const)
      leafText(leaf)
      for (const [k, v] of attrs) leaf.setAttribute(k, v)
    }
    return top!
  }
  const parent = cur
  const undo = insertAnywhere(w, parent, build)
  if (undo || !replace) return undo
  // Replace mode: the new element takes the place of an existing child (XSD choices such as
  // udt:DateTimeString | udt:DateTime, where the donor already uses the other branch).
  for (const old of [...parent.children]) {
    const next = old.nextSibling
    parent.removeChild(old)
    const u = insertAnywhere(w, parent, build)
    if (u)
      return () => {
        u()
        parent.insertBefore(old, next && next.parentNode === parent ? next : null)
      }
    parent.insertBefore(old, next)
  }
  return undefined
}

const rule = (t: Target): Rule => t.pattern.rules[t.ruleIndex]!
const ABS = /^(\/[\w-]+:[\w-]+)+$/

/** Try to make target `t` fail in `w` (kept on success). */
const attempt = (w: Work, t: Target, replace: boolean): boolean => {
  const ns = t.schema.namespaces
  const leadingDesc = t.path.startsWith("//")
  const steps = parseSteps(leadingDesc ? t.path.slice(2) : t.path, ns)
  if (!steps || steps.length === 0) return false
  let ctx = contextNodes(w.doc, t)
  let undoContext: (() => void) | undefined
  if (ctx.length === 0 && ABS.test(rule(t).context.trim())) {
    const csteps = parseSteps(rule(t).context.trim().slice(1), ns)
    const root = w.doc.documentElement!
    const first = csteps?.[0]
    if (csteps && first?.kind === "el" && first.local === root.localName && first.uri === root.namespaceURI) {
      undoContext = realize(w, root, csteps.slice(1))
      if (undoContext) {
        ctx = contextNodes(w.doc, t)
        if (ctx.length === 0) undoContext()
      }
    }
  }
  if (ctx.length === 0) return false
  // `//x/...` is absolute: carriers are all x anywhere (any element for `//@a`).
  const bases: Array<{ base: Element; steps: Step[] }> = []
  if (leadingDesc) {
    const [head, ...tail] = steps
    const all = elementsOf(w.doc)
    for (const e of all)
      if (head!.kind === "attr") bases.push({ base: e, steps })
      else if (e.localName === head!.local && e.namespaceURI === head!.uri) bases.push({ base: e, steps: tail })
    // No x yet: create one under an element that is x's parent in some donor.
    if (head!.kind === "el" && bases.length === 0) {
      const parents = parentsOf.get(`{${head!.uri}}${head!.local}`) ?? new Set()
      for (const e of all) if (parents.has(`{${e.namespaceURI}}${e.localName}`)) bases.push({ base: e, steps })
    }
  } else for (const c of ctx.slice(0, 5)) bases.push({ base: c, steps })
  for (const { base, steps: s } of bases) {
    const undo = realize(w, base, s, replace)
    if (!undo) continue
    if (fails(w.doc, t)) return true
    undo()
  }
  undoContext?.()
  return false
}

// --- donors ------------------------------------------------------------------------------------
const xmlFiles = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((f) => {
      const p = join(dir, f)
      return statSync(p).isDirectory() ? xmlFiles(p) : /\.xml$/i.test(f) && statSync(p).size <= MAX_DONOR_BYTES ? [p] : []
    })

interface Donor {
  readonly file: string
  readonly text: string
  readonly size: number
  readonly root: string
  /** Targets whose rule context matches (or can be created, for plain absolute contexts). */
  readonly reachable: Set<string>
}

const donors: Donor[] = []
/** "{ns}local" → names of the parents it has in any donor. */
const parentsOf = new Map<string, Set<string>>()
for (const file of [...xmlFiles(join(ROOT, "corpus")), ...xmlFiles(join(ROOT, "generated"))]) {
  const text = readFileSync(file, "utf8")
  let doc: Document
  try {
    doc = parse(text)
  } catch {
    continue
  }
  const w = open(doc)
  if (!w || xsdErrors(w).length > 0) continue
  for (const e of elementsOf(doc)) {
    const p = e.parentElement
    if (!p) continue
    const k = `{${e.namespaceURI}}${e.localName}`
    if (!parentsOf.has(k)) parentsOf.set(k, new Set())
    parentsOf.get(k)!.add(`{${p.namespaceURI}}${p.localName}`)
  }
  const reachable = new Set<string>()
  const byContext = new Map<string, boolean>()
  for (const [key, t] of w.index) {
    const ctx = rule(t).context.trim()
    let ok = byContext.get(`${t.pattern.id}|${t.ruleIndex}|${ctx}`)
    if (ok === undefined) {
      ok = contextNodes(doc, t).length > 0 || (ABS.test(ctx) && ctx.split("/")[1] === `${doc.documentElement!.prefix}:${doc.documentElement!.localName}`)
      byContext.set(`${t.pattern.id}|${t.ruleIndex}|${ctx}`, ok)
    }
    if (ok) reachable.add(key)
  }
  if (reachable.size > 0) donors.push({ file, text, size: text.length, root: doc.documentElement!.localName, reachable })
}
console.log(`donors: ${donors.length} usable (${elapsed()})`)

// --- greedy packing ----------------------------------------------------------------------------
const remaining = new Set(allTargets)
const used = new Set<Donor>()
const outputs: Array<{ name: string; xml: string; closed: number }> = []
const failedIn = new Map<string, number>() // "<key>|<root element>" → documents where it was tried and failed
const failKey = (key: string, d: Donor) => `${key}|${d.root}`

while (outputs.length < MAX_DOCS && remaining.size > 0) {
  let best: Donor | undefined
  let bestScore = 0
  for (const d of donors) {
    if (used.has(d)) continue
    let score = 0
    for (const k of d.reachable) if (remaining.has(k) && (failedIn.get(failKey(k, d)) ?? 0) < 4) score++
    if (score > bestScore || (score === bestScore && best && d.size < best.size)) (best = d), (bestScore = score)
  }
  if (!best || bestScore === 0) break
  used.add(best)
  const w = open(parse(best.text))!
  const keys = [...best.reachable].filter((k) => remaining.has(k)).sort()
  console.log(`[${elapsed()}] doc ${outputs.length + 1}: ${basename(best.file)} (${w.scenario}), ${keys.length} candidate targets`)

  let checkpoint = serialize(w.doc)
  let batch: Array<{ key: string; replace: boolean }> = []
  const accepted: string[] = []
  const commitBatch = () => {
    if (batch.length === 0) return
    if (fullCheck(w).ok) {
      accepted.push(...batch.map((b) => b.key))
      checkpoint = serialize(w.doc)
    } else {
      // Something in the batch upsets the full run: redo it one target at a time.
      w.doc = parse(checkpoint)
      for (const b of batch) {
        if (!attempt(w, w.index.get(b.key)!, b.replace)) continue
        if (fullCheck(w).ok) (accepted.push(b.key), (checkpoint = serialize(w.doc)))
        else w.doc = parse(checkpoint)
      }
    }
    batch = []
  }
  // Pass 1 only adds; pass 2 retries the rest, letting the new element replace an existing one.
  let todo = keys
  for (const replace of [false, true]) {
    const missed: string[] = []
    todo.forEach((k, i) => {
      if (attempt(w, w.index.get(k)!, replace)) batch.push({ key: k, replace })
      else missed.push(k)
      if (batch.length >= CHECKPOINT) commitBatch()
      if ((i + 1) % 100 === 0) console.log(`  [${elapsed()}] pass ${replace ? 2 : 1}: ${i + 1}/${todo.length} tried, ${accepted.length + batch.length} kept`)
    })
    commitBatch()
    todo = missed
  }
  for (const k of todo) failedIn.set(failKey(k, best), (failedIn.get(failKey(k, best)) ?? 0) + 1)

  const final = fullCheck(w)
  const closed = [...remaining].filter((k) => (final.coverage.get(k)?.fail ?? 0) > 0)
  console.log(`  closes ${closed.length} (kept ${accepted.length} insertions, full check ${final.ok ? "ok" : "FAILED"})`)
  if (!final.ok || closed.length === 0) continue
  for (const k of closed) remaining.delete(k)
  const syntax = w.rs.syntax === "cii" ? "cii" : "ubl"
  const name = `auto-${String(outputs.length + 1).padStart(2, "0")}-${basename(best.file).replace(/(\.(ubl|cii))?\.xml$/i, "").replace(/[^\w.-]+/g, "_")}.${syntax}.xml`
  outputs.push({ name, xml: serialize(w.doc), closed: closed.length })
}

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
for (const o of outputs) writeFileSync(join(OUT, o.name), o.xml)
const bytes = outputs.reduce((n, o) => n + enc.encode(o.xml).length, 0)
console.log(`\nwrote ${outputs.length} documents (${bytes} bytes) to targeted/auto/, closing ${allTargets.size - remaining.size}/${allTargets.size} targets (${elapsed()})`)
console.log(`still open (${remaining.size}): ${[...remaining].sort().join(", ")}`)
