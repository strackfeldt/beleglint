// Document inspection and rule-set selection. Pure.
import type { Document } from "./dom.ts"
import { treeOfDocument } from "./fast/documents.ts"
import { matchKey } from "./checksum.ts"
import { isDate, requireDate } from "./dates.ts"
import { BAIL, begin, compileXPath, finish, joined, type Expr } from "./fast/xpath.ts"
import { fontoxpath, Missing } from "./lazy.ts"
import { shorten } from "./limited.ts"
import { trim } from "./fast/text.ts"
import { isShippedForSyntax, isShippedMatch } from "./shipped.ts"
import { namesOf } from "./schematron/program.ts"
import type { Explained } from "./advice.ts"
import { hintFor } from "./unsupported.ts"
import type { DocumentInfo, RuleSet, Syntax } from "./types.ts"

const NS = {
  ubl: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  cn: "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2",
  cbc: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
  rsm: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
  ram: "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100",
  udt: "urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100",
} as const

const compiled = new WeakMap<object, Map<string, Expr | undefined>>()
const compile = (xpath: string, namespaces: Readonly<Record<string, string>>): Expr | undefined => {
  let cache = compiled.get(namespaces)
  if (!cache) compiled.set(namespaces, (cache = new Map()))
  if (!cache.has(xpath)) cache.set(xpath, compileXPath(xpath, namesOf(namespaces), () => undefined))
  return cache.get(xpath)
}

/** Evaluate an expression at the document node; like the rules, with fontoxpath where necessary, and always if it is not a shipped one. */
const evaluate = <A>(doc: Document, xpath: string, namespaces: Readonly<Record<string, string>>, fast: (e: Expr) => ((n: number) => A) | undefined, slow: (engine: ReturnType<typeof fontoxpath.get>) => EvaluateXPath<A>, shipped = true): A => {
  const tree = treeOfDocument(doc)
  const e = shipped ? compile(xpath, namespaces) : undefined
  const run = e && fast(e)
  if (run) {
    begin(tree)
    try {
      return run(0)
    } catch (x) {
      if (x !== BAIL) throw x
    } finally {
      finish()
    }
  }
  return slow(fontoxpath.get())(xpath, doc, null, null, { namespaceResolver: (p: string | null) => (p ? namespaces[p] ?? null : null) })
}
type EvaluateXPath<A> = (selector: string, contextItem: Document, domFacade: null, variables: null, options: { readonly namespaceResolver: (p: string | null) => string | null }) => A

const str = (expr: string, doc: Document) => evaluate(doc, expr, NS, joined, (x) => x.evaluateXPathToString)

/** Where a document names its specification. */
const IDENTIFIER: Readonly<Record<Syntax, string>> = {
  "ubl-invoice": "/ubl:Invoice/cbc:CustomizationID",
  "ubl-creditnote": "/cn:CreditNote/cbc:CustomizationID",
  cii: "/rsm:CrossIndustryInvoice/rsm:ExchangedDocumentContext/ram:GuidelineSpecifiedDocumentContextParameter/ram:ID",
}
/** The identifiers that an official rule set is for, as they are in its match. */
const identifiersOf = (rs: RuleSet): ReadonlyArray<string> => [...rs.match.xpath.matchAll(/'(urn:[^']+)'/g)].map((m) => m[1]!)

/**
 * Whether an identifier of the document is one that the rule set is for, with its whole value.
 *
 * KoSIT compares each text() node. A comment or processing instruction divides the text, so for KoSIT
 * `urn:cen.eu:en16931:2017<!-- -->#compliant#urn:factur-x.eu:1p0:basic` is an EN 16931 invoice.
 */
const isNamedWhole = (rs: RuleSet, doc: Document): boolean => {
  const ids = identifiersOf(rs)
  return ids.length === 0 || evaluate(doc, `${IDENTIFIER[rs.syntax]} = (${ids.map((id) => `'${id}'`).join(", ")})`, NS, (e) => (n) => e.test(n), (x) => x.evaluateXPathToBoolean)
}

/** ZUGFeRD 2.x / Factur-X profiles by guideline (specification) identifier. */
export const PROFILES: Readonly<Record<string, string>> = {
  "urn:factur-x.eu:1p0:minimum": "ZUGFeRD/Factur-X MINIMUM",
  "urn:factur-x.eu:1p0:basicwl": "ZUGFeRD/Factur-X BASIC WL",
  "urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic": "ZUGFeRD/Factur-X BASIC",
  "urn:cen.eu:en16931:2017": "EN 16931 (ZUGFeRD/Factur-X EN 16931 / COMFORT)",
  "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended": "ZUGFeRD/Factur-X EXTENDED",
  // ZUGFeRD 2.0, still accepted by the current rules.
  "urn:zugferd.de:2p0:minimum": "ZUGFeRD/Factur-X MINIMUM",
  "urn:zugferd.de:2p0:basicwl": "ZUGFeRD/Factur-X BASIC WL",
  "urn:cen.eu:en16931:2017#compliant#urn:zugferd.de:2p0:basic": "ZUGFeRD/Factur-X BASIC",
  "urn:cen.eu:en16931:2017#conformant#urn:zugferd.de:2p0:extended": "ZUGFeRD/Factur-X EXTENDED",
  "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0": "XRechnung 3.0 (ZUGFeRD XRECHNUNG)",
}

const syntaxOf = (doc: Document): Syntax | undefined => {
  const tree = treeOfDocument(doc)
  const root = tree.size > 1 ? tree.nameOf(tree.name[1]!) : undefined
  if (root?.namespace === NS.ubl && root.local === "Invoice") return "ubl-invoice"
  if (root?.namespace === NS.cn && root.local === "CreditNote") return "ubl-creditnote"
  if (root?.namespace === NS.rsm && root.local === "CrossIndustryInvoice") return "cii"
  return undefined
}

export const inspect = (doc: Document): Omit<DocumentInfo, "source" | "attachment"> => {
  const syntax = syntaxOf(doc)
  if (!syntax) return {}
  const specificationId = trim(str(IDENTIFIER[syntax], doc))
  const rawDate = trim(str(syntax === "cii" ? "/rsm:CrossIndustryInvoice/rsm:ExchangedDocument/ram:IssueDateTime/udt:DateTimeString" : "/*/cbc:IssueDate", doc))
  const written = /^\d{8}$/.test(rawDate) ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : rawDate
  const issueDate = isDate(written) ? written : undefined
  const profile = PROFILES[specificationId]
  return { syntax, ...(specificationId ? { specificationId } : {}), ...(issueDate ? { issueDate } : {}), ...(profile ? { profile } : {}) }
}

/** Why no rule set is for a document, as far as its identifier says. */
export const whyNone = (ruleSets: ReadonlyArray<RuleSet>, doc: Document, { syntax, specificationId, profile }: Omit<DocumentInfo, "source" | "attachment">): Explained | undefined => {
  if (!syntax) return { message: "The root element is not a UBL Invoice/CreditNote or a CII CrossIndustryInvoice." }
  if (specificationId === undefined) return undefined
  // Peppol's may go on after `#` or `::`.
  const isKnown = ruleSets.some((rs) => rs.syntax === syntax && identifiersOf(rs).some((id) => id === specificationId || (/(?:#|::)$/.test(id) && specificationId.startsWith(id))))
  const written = str(IDENTIFIER[syntax], doc)
  if (isKnown && written !== specificationId) return { message: `The specification identifier ${JSON.stringify(shorten(written))} has white space around it, which is not allowed. Without it, it would be ${profile ?? "known"}.` }
  if (isKnown) return { message: `The specification identifier ${specificationId} is known, but the document does not have it in one piece: a comment or processing instruction divides it, or there is more than one.` }
  return profile ? { message: `Detected profile: ${profile}; no shipped rule set covers it.` } : (hintFor(specificationId, syntax) ?? { message: `Specification identifier: ${specificationId}.` })
}

export const ruleSetKey = (rs: Pick<RuleSet, "id" | "version">) => `${rs.id}@${rs.version}`

export type Selection =
  | { readonly kind: "selected"; readonly ruleSet: RuleSet; readonly reason: string; readonly inForce: boolean; readonly unclear?: ReadonlyArray<UnclearMatch> }
  | { readonly kind: "none"; readonly reason: string; readonly unclear?: ReadonlyArray<UnclearMatch> }

/** A rule set of which it is not known whether it is for the document, because its match could not be evaluated. */
export interface UnclearMatch {
  readonly ruleSet: string
  readonly expr: string
  readonly error: string
}

/**
 * Among versions of one rule set: the specification version valid on `date`, and within it the
 * newest KoSIT-verified rule release (KoSIT config / CEN release = bugfixes), else the newest release. Before every shipped spec version:
 * the earliest spec version's newest release. `inForce` says whether the version chosen is valid on `date`.
 */
export const pickVersion = (versions: ReadonlyArray<RuleSet>, date: string): { ruleSet: RuleSet; note: string; inForce: boolean } | undefined => {
  requireDate(date)
  if (versions.length === 0) return undefined
  // Within a spec version, releases checked against KoSIT win over newer unchecked ones
  // (e.g. EN 16931 1.3.16 as bundled by KoSIT before a standalone 1.3.17); request others explicitly.
  // Not localeCompare, which first has to load the rules of a language: 5 ms, a tenth of the first validation.
  const later = (a: string, b: string) => Number(b > a) - Number(b < a)
  const newestFirst = (a: RuleSet, b: RuleSet) => later(a.validFrom, b.validFrom) || Number(b.kositComparable) - Number(a.kositComparable) || later(a.releasedAt, b.releasedAt)
  const sorted = [...versions].sort(newestFirst)
  const valid = sorted.find((v) => v.validFrom <= date && (v.validUntil === undefined || date < v.validUntil))
  if (valid) return { ruleSet: valid, note: `(${valid.spec}, valid on ${date}; newest release)`, inForce: true }
  const started = sorted.find((v) => v.validFrom <= date)
  if (started) return { ruleSet: started, note: `(${started.spec} ended before ${date}; newest shipped spec version that had started)`, inForce: false }
  const earliestSpec = sorted.at(-1)!.validFrom
  const fallback = sorted.find((v) => v.validFrom === earliestSpec)!
  return { ruleSet: fallback, note: `(${date} is before every shipped spec version; using ${fallback.spec})`, inForce: false }
}

/** Whether the `match` of a rule set names a document, or why that cannot be evaluated. */
const matches = (rs: RuleSet, doc: Document): boolean | string => {
  try {
    return evaluate(doc, rs.match.xpath, rs.match.namespaces, (e) => (n) => e.test(n), (x) => x.evaluateXPathToBoolean, isShippedMatch(rs.match))
  } catch (e) {
    if (e instanceof Missing) throw e
    return (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 500)
  }
}

const KINDS: Readonly<Record<Syntax, string>> = { "ubl-invoice": "UBL invoice", "ubl-creditnote": "UBL credit note", cii: "CII invoice" }
/** Why a rule set chosen by hand is not for a document. It is for those of its syntax, and for those that its `match` names. */
export const whyNotFor = (rs: RuleSet, doc: Document, syntax: Syntax | undefined): string | undefined => {
  const matched = rs.syntax === syntax || matches(rs, doc)
  if (matched === true) return undefined
  const unclear = matched === false ? "" : `. Its match ${rs.match.xpath} cannot be evaluated: ${matched}`
  return `the rule set ${ruleSetKey(rs)} is for ${KINDS[rs.syntax]}s (${rs.syntax}), but ${syntax ? `this is a ${KINDS[syntax]} (${syntax})` : "the root element of this document is not a UBL Invoice/CreditNote or a CII CrossIndustryInvoice"}, so its rules say nothing about it${unclear}`
}

const keys = new WeakMap<RuleSet["match"], string>()

/** A rule set of the user's may have the ID of an official one. It takes its place, except on dates that it is not for. */
export const preferOwn = (versions: ReadonlyArray<RuleSet>, date: string, isOwn: (rs: RuleSet) => boolean): ReadonlyArray<RuleSet> => {
  const own = versions.filter((v) => isOwn(v) && v.validFrom <= date && (v.validUntil === undefined || date < v.validUntil))
  return own.length > 0 ? own : versions
}

/**
 * Auto-selection: every rule set whose KoSIT-style match XPath holds; then the version valid on the date.
 * Other than with KoSIT, an official rule set must be for the whole identifier. `asKosit` is for the comparison with it.
 */
export const selectRuleSet = (ruleSets: ReadonlyArray<RuleSet>, doc: Document, date: string, dateSource: string, isOwn: (rs: RuleSet) => boolean = () => false, { asKosit = false } = {}): Selection => {
  const matching = new Map<string, RuleSet[]>()
  const cache = new Map<string, boolean | string>()
  const unclear: UnclearMatch[] = []
  const syntax = syntaxOf(doc)
  for (const rs of ruleSets) {
    // Every shipped expression begins with the document element of its syntax. A custom rule set may say otherwise.
    if (rs.syntax !== syntax && isShippedForSyntax(rs)) continue
    let key = keys.get(rs.match)
    if (!key) keys.set(rs.match, (key = matchKey(rs.match)))
    let ok = cache.get(key)
    if (ok === undefined) cache.set(key, (ok = matches(rs, doc)))
    if (typeof ok === "string") unclear.push({ ruleSet: ruleSetKey(rs), expr: rs.match.xpath, error: ok })
    else if (ok) matching.set(rs.id, [...(matching.get(rs.id) ?? []), rs])
  }
  const notes = unclear.length ? { unclear } : {}
  const none = { kind: "none", reason: "no rule set matches this document's syntax and specification identifier", ...notes } as const
  if (matching.size === 0) return none
  // KoSIT: a document matching several scenarios is ambiguous and gets no scenario (e.g. two
  // guideline IDs, one for the extension and one for CVD). Mirror that instead of guessing.
  // Rule sets that KoSIT knows nothing of come last, so they never change what is chosen without them.
  const rank = (versions: ReadonlyArray<RuleSet>) => (versions.some((r) => r.origin.kind === "kosit-scenario") ? 0 : versions.every((r) => r.origin.kind === "publisher") ? 2 : 1)
  const matched = [...matching.entries()].sort(([a, av], [b, bv]) => rank(av) - rank(bv) || a.localeCompare(b))
  // What KoSIT finds ambiguous stays so, also if only one of them is for the whole identifier.
  const isAmbiguous = matched.filter(([, v]) => rank(v) === 0).length > 1
  const families = asKosit || isAmbiguous ? matched : matched.flatMap(([id, all]) => {
    const whole = all.filter((rs) => rs.origin.kind === "custom" || isOwn(rs) || isNamedWhole(rs, doc))
    return whole.length ? [[id, whole] as const] : []
  })
  if (families.length === 0) return none
  const [id, all] = families[0]!
  const versions = preferOwn(all, date, isOwn)
  const equals = families.filter(([, v]) => rank(v) === rank(versions)).map(([id]) => id)
  if (equals.length > 1 && rank(versions) !== 1) return { kind: "none", reason: `the document matches several rule sets (${equals.join(", ")}), so the choice is ambiguous; choose one explicitly`, ...notes }
  const picked = pickVersion(versions, date)!
  return { kind: "selected", ruleSet: picked.ruleSet, reason: `matched ${id}; version ${picked.ruleSet.version} ${picked.note} (${dateSource})`, inForce: picked.inForce, ...notes }
}
