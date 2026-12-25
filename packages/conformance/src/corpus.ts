// The comparison corpus: upstream samples and test suites, plus "retargeted" variants of each
// invoice (its specification identifier set to every KoSIT scenario of its syntax), so every
// invoice is checked by EN 16931 *and* XRechnung (standard, extension, CVD) rules.
import { readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import type { RuleSet } from "beleglint"
import { createInvoice } from "beleglint/create"
import { randomInvoice } from "../../core/test/helpers/invoices.ts"

export const CORPUS_DIR = join(dirname(fileURLToPath(import.meta.url)), "../corpus")

export interface CorpusItem {
  /** Stable name, e.g. "xrechnung-testsuite/standard/01.01a-INVOICE_ubl.xml" or "…#xrechnung_3.0". */
  readonly name: string
  readonly origin: "upstream" | "retargeted" | "generated" | "mutated" | "targeted" | "created"
  readonly bytes: Uint8Array
}

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f)
    return statSync(p).isDirectory() ? walk(p) : f.toLowerCase().endsWith(".xml") ? [p] : []
  })

const enc = new TextEncoder()
const dec = new TextDecoder()

const ZUGFERD_DIR = join(CORPUS_DIR, "zugferd")
/** The official ZUGFeRD samples, which are compared with the publisher's rules and not with KoSIT. */
export const zugferdSamples = (): CorpusItem[] =>
  walk(ZUGFERD_DIR)
    .sort()
    .map((p) => ({ name: relative(CORPUS_DIR, p), origin: "upstream" as const, bytes: readFileSync(p) }))

/** Upstream invoices: the XRechnung test suite, EN 16931 examples and test files (not the unit-test sets). */
export const upstreamInvoices = (): CorpusItem[] =>
  walk(CORPUS_DIR)
    .filter((p) => !p.startsWith(ZUGFERD_DIR) && !/\/test\/(Invoice|CreditNote)-unit-UBL\//.test(p) && !/\/test\/cii\//.test(p))
    .map((p) => ({ name: relative(CORPUS_DIR, p), origin: "upstream" as const, bytes: readFileSync(p) }))
    .filter((i) => /<(\w+:)?(Invoice|CreditNote|CrossIndustryInvoice)\b/.test(dec.decode(i.bytes.subarray(0, 4000))))

/** Specification identifiers that KoSIT scenarios match on, per syntax (read from the match XPaths). */
export const scenarioIds = (ruleSets: ReadonlyArray<RuleSet>): Map<string, Set<string>> => {
  const out = new Map<string, Set<string>>()
  for (const rs of ruleSets) {
    if (rs.origin.kind !== "kosit-scenario") continue
    const id = /'(urn:[^']+)'/.exec(rs.match.xpath)?.[1]
    if (!id) continue
    const syn = rs.syntax === "cii" ? "cii" : "ubl"
    out.set(syn, (out.get(syn) ?? new Set()).add(id))
  }
  return out
}

const UBL_ID = /(<(?:\w+:)?CustomizationID(?:\s[^>]*)?>)([^<]*)(<\/(?:\w+:)?CustomizationID>)/
const CII_ID = /(<(?:\w+:)?GuidelineSpecifiedDocumentContextParameter\b[^>]*>\s*<(?:\w+:)?ID(?:\s[^>]*)?>)([^<]*)(<\/(?:\w+:)?ID>)/

export const syntaxOfText = (text: string): "ubl" | "cii" | undefined =>
  /<(\w+:)?CrossIndustryInvoice\b/.test(text) ? "cii" : /<(\w+:)?(Invoice|CreditNote)\b/.test(text) ? "ubl" : undefined

/** Set the specification identifier (CustomizationID / guideline ID). Undefined if not present. */
export const retarget = (bytes: Uint8Array, specId: string): Uint8Array | undefined => {
  const text = dec.decode(bytes)
  const re = syntaxOfText(text) === "cii" ? CII_ID : UBL_ID
  if (!re.test(text)) return undefined
  return enc.encode(text.replace(re, (_m, a: string, _old: string, c: string) => a + specId + c))
}

/** Short unique label for a specification identifier. */
export const variantLabel = (id: string) =>
  id === "urn:cen.eu:en16931:2017"
    ? "en16931"
    : id.includes("extension")
      ? "xrechnung-extension"
      : id.includes("cvd")
        ? "xrechnung-cvd"
        : id.includes("xrechnung")
          ? "xrechnung"
          : id.replace(/[^a-z0-9]+/gi, "_")

export const retargetedVariants = (items: ReadonlyArray<CorpusItem>, ruleSets: ReadonlyArray<RuleSet>): CorpusItem[] => {
  const ids = scenarioIds(ruleSets)
  const out: CorpusItem[] = []
  for (const item of items) {
    const text = dec.decode(item.bytes)
    const syn = syntaxOfText(text)
    if (!syn) continue
    const current = (syn === "cii" ? CII_ID : UBL_ID).exec(text)?.[2]?.trim()
    for (const id of ids.get(syn) ?? []) {
      if (id === current) continue
      const b = retarget(item.bytes, id)
      if (b) out.push({ name: `${item.name}#${variantLabel(id)}`, origin: "retargeted", bytes: b })
    }
  }
  return out
}

/** Invoices written by createInvoice from random input. All must be accepted, also by KoSIT. */
export const createdInvoices = async (count: number): Promise<CorpusItem[]> => {
  const items: CorpusItem[] = []
  for (let seed = 1; seed <= count; seed++)
    for (const syntax of ["ubl", "cii"] as const) {
      const { xml } = await createInvoice(randomInvoice(seed), { syntax, validate: false })
      items.push({ name: `created/${String(seed).padStart(4, "0")}.${syntax}.xml`, origin: "created", bytes: enc.encode(xml) })
    }
  return items
}
