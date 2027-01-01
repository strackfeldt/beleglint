// Checks the texts of the rule pages: every rule has a title, an explanation and a fix in both languages, every
// field is where src/lib/invoice-fields.ts says, and the codes given as examples are in the official lists.
import assert from "node:assert/strict"
import { globSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { RuleData } from "./generate-rules.ts"
import { fieldIds, invoiceFields } from "../src/lib/invoice-fields.ts"
import { releases, retired, successors } from "../src/lib/rule-changes.ts"
import { PEPPOL_VERSIONS } from "../../../packages/core/src/peppol-rules.ts"
import peppolFacts from "../src/lib/peppol-facts.json" with { type: "json" }
import { ruleHelp, ruleTitles } from "../src/lib/rule-texts.ts"
import { gone, unreviewed } from "./review-rules.ts"
import { schemaErrors } from "../src/lib/schema-errors.ts"
import { isSyntaxRule, syntaxHelp } from "../src/lib/syntax-help.ts"

const { rules } = JSON.parse(readFileSync(join(import.meta.dirname, "../src/generated/rules.json"), "utf8")) as RuleData
const business = rules.filter((r) => !isSyntaxRule(r))

// ---- Texts ----

const languages = ["en", "de"] as const
const texts: Array<readonly [string, string, "en" | "de"]> = []
// Rules that no longer exist keep their page, with what applies instead.
const ids = new Set(rules.map((r) => r.id))
const retiredIds = Object.keys(retired).filter((id) => !ids.has(id))
for (const id of retiredIds) {
  assert.ok(successors[id], `${id} no longer exists: say in rule-changes.ts what applies instead`)
  assert.deepEqual(successors[id].rules.filter((next) => !ids.has(next)), [], `what applies instead of ${id}`)
}
const shownRetired = retiredIds.filter((id) => !successors[id]!.renamed)
for (const id of shownRetired)
  for (const locale of languages) {
    assert.ok(ruleTitles[locale][id], `${id} has no title (${locale})`)
    texts.push([id, ruleHelp[id]!.why[locale], locale], [id, ruleHelp[id]!.fix[locale], locale])
  }
assert.deepEqual(peppolFacts.versions.map((v) => v.version), PEPPOL_VERSIONS.map((v) => v.version), "other versions of Peppol: run scripts/peppol-facts.ts")
assert.deepEqual(Object.keys(ruleHelp).sort(), [...business.map((r) => r.id), ...shownRetired].sort(), "rule-help.ts has a text for every business rule, and for no other")
// The texts are about the rules as they are now. If this fails, scripts/review-rules.ts shows what to read.
assert.deepEqual([...unreviewed, ...gone], [], "rules that have changed since their pages were last read; see scripts/review-rules.ts")
// The changes on the pages go up to the releases that beleglint runs.
for (const [standard, prefix] of [["EN 16931", "en16931"], ["XRechnung", "xrechnung"], ["Peppol BIS Billing", "peppol"]] as const) {
  const used = rules.flatMap((r) => r.severities.flatMap((s) => s.ruleSets)).filter((key) => key.startsWith(prefix)).map((key) => key.split("@")[1]!.replace(/\+.*/, ""))
  for (const version of new Set(used)) assert.ok(releases.some((r) => r.standard === standard && r.version === version), `${standard} ${version} is missing: run scripts/rule-history.ts`)
}
for (const r of rules) {
  const help = isSyntaxRule(r) ? syntaxHelp(r) : ruleHelp[r.id]!
  for (const locale of languages) {
    const title = isSyntaxRule(r) ? syntaxHelp(r).title[locale] : ruleTitles[locale][r.id]
    assert.ok(title, `${r.id} has no title (${locale})`)
    assert.doesNotMatch(title, /(?<!IdNr)\.$|undefined/, r.id)
    texts.push([r.id, title, locale])
    for (const text of [help.why[locale], help.fix[locale]]) {
      assert.match(text, /[.!?“”)]$/, `${r.id}: a sentence has no end: ${text}`)
      texts.push([r.id, text, locale])
    }
  }
}
for (const e of schemaErrors) for (const locale of languages) for (const text of [e.why, e.fix, e.title, ...e.causes]) texts.push([e.id, text[locale], locale])
for (const [id, text, locale] of texts) {
  assert.doesNotMatch(text, /undefined|\$\{| {2}|\[object|\.\.| [.,;:]/, `${id}: ${text}`)
  if (locale === "de") assert.doesNotMatch(text, /\b(the|and|or|Ihre?[mnrs]?|Ihnen|(können|müssen|sollten) Sie|(?<!^|[.:?] )Sie)\b/, `${id}: German texts are in German and say “du”: ${text}`)
  else assert.doesNotMatch(text, /\b(und|oder|nicht|der|die|das)\b|„/, `${id}: German in an English text: ${text}`)
}
console.log(`${rules.length} rules: titles and explanations ok`)

// Only tests that count characters report zeros at the end of an amount.
for (const r of business.filter((r) => /^BR-DEC-/.test(r.id)))
  assert.equal(/12\.300/.test(ruleHelp[r.id]!.fix.en), r.implementations.every((i) => i.test.includes("string-length")), `${r.id}: zeros at the end`)

// ---- Codes ----

const root = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
/** The codes that a test allows: a list in the test itself, or one in a file of ZUGFeRD. */
const allowed = (test: string) => {
  const [, file, id] = /document\('([^']+)'\)\/codedb\/cl\[@id=(\d+)\]/.exec(test) ?? []
  if (!file) return [...test.matchAll(/contains\(\s*'( [^']+ )'/g)].flatMap((m) => m[1]!.trim().split(" "))
  const [path] = globSync(`data/zugferd/*/*/${file}`, { cwd: root }).sort().slice(-1)
  const list = new RegExp(`<cl id="${id}">([^]*?)</cl>`).exec(readFileSync(join(root, path!), "utf8"))![1]!
  return [...list.matchAll(/value="([^"]*)"/g)].map((m) => m[1]!)
}
/** The codes that a text names, without numbers of standards and fields and without other abbreviations. */
const abbreviations = new Set("BIC BT CII CPV CSV EAS EN EU GLN GTIN IBAN ICD ID ISO PDF PNG JPEG SEPA UBL UN UNTDID VAT VATEX XML WL".split(" "))
const named = (text: string) =>
  (text.replace(/\b(UNTDID|ISO(\/IEC)?|EN|UN\/ECE[ -](Recommendations|Empfehlungen)|Empfehlungen) [\d-]+( (and|und) \d+)?|\bB[TG]-[\w-]+|D-U-N-S|ZUGFeRD [A-Z]+/g, "").match(/(?<![\w.:-])(\d{2,4}|[A-Z][A-Z\d]{1,3}|VATEX-[A-Z\d-]+)(?![\w-])/g) ?? []).filter((c) => !abbreviations.has(c))
// Only sellers and manufacturers may have a tax number (FC), says BR-FXEXT-03.
for (const r of rules.filter((r) => isSyntaxRule(r) && r.implementations.some((i) => /SpecifiedTaxRegistration\/ram:ID$/.test(i.context) && i.test.trim() === "@schemeID"))) {
  const { en, de } = syntaxHelp(r).fix
  const both = /\/ram:((Item)?Seller|Manufacturer)TradeParty\//.test(r.implementations[0]!.context.replace(/ram:SpecifiedTaxRegistration.*/, ""))
  for (const text of [en, de]) assert.equal(text.includes('"FC"'), both, `${r.id}: ${text}`)
}
let suggested = 0
for (const r of rules.filter((r) => r.codes || /^BR-CL-/.test(r.id))) {
  const lists = r.implementations.map((i) => allowed(i.test)).filter((l) => l.length)
  if (!lists.length) continue
  const help = isSyntaxRule(r) ? syntaxHelp(r) : ruleHelp[r.id]!
  const codes = { en: named(`${help.why.en} ${help.fix.en}`), de: named(`${help.why.de} ${help.fix.de}`) }
  assert.deepEqual([...new Set(codes.de)].sort(), [...new Set(codes.en)].sort(), `${r.id} suggests other codes in German`)
  // BR-CL-06 has other codes in CII than in UBL, and its text names both. BR-CL-14 says that EL is wrong for Greece.
  for (const code of codes.en.filter((c) => r.id !== "BR-CL-14" || c !== "EL")) assert.ok(r.id === "BR-CL-06" ? lists.some((l) => l.includes(code)) : lists.every((l) => l.includes(code)), `${r.id} suggests ${code}, which is not in its list`)
  if (/other than VAT/.test(help.why.en + help.fix.en)) assert.ok(lists.every((l) => !l.includes("VAT")), `${r.id} allows VAT`)
  suggested += codes.en.length
}
assert.ok(suggested > 200, `only ${suggested} suggested codes found`)
console.log(`${suggested} suggested codes: ok`)

// ---- Fields ----

/** The children of every type and the types of the elements, from the XML Schemas. That is enough to follow a path. */
const load = (pattern: string) => {
  const types = new Map<string, Map<string, string>>()
  const elements = new Map<string, string>()
  const files = globSync(pattern, { cwd: root })
  assert.ok(files.length, pattern)
  const local = (name: string) => name.replace(/^.*:/, "")
  for (const file of files) {
    const xsd = readFileSync(join(root, file), "utf8")
    for (const [, name, body] of xsd.matchAll(/<xsd?:complexType name="([^"]+)">([^]*?)<\/xsd?:complexType>/g)) {
      const children = new Map<string, string>()
      for (const [tag] of body!.matchAll(/<xsd?:element [^>]*>/g)) {
        const ref = / ref="([^"]+)"/.exec(tag)?.[1]
        const child = / name="([^"]+)"/.exec(tag)?.[1]
        if (ref) children.set(local(ref), `ref ${local(ref)}`)
        else if (child) children.set(child, local(/ type="([^"]+)"/.exec(tag)?.[1] ?? ""))
      }
      // UBL has two types named LocationType; the one without children is a text.
      if (children.size) types.set(name!, children)
    }
    for (const [, name, type] of xsd.replace(/<xsd?:complexType [^]*?<\/xsd?:complexType>/g, "").matchAll(/<xsd?:element name="([^"]+)" type="([^"]+)"/g)) elements.set(name!, local(type!))
  }
  return (start: string, path: string) => {
    let type = elements.get(start)
    for (const step of path.replace(/\[[^\]]*\]/g, "").split("/")) {
      if (step.startsWith("@")) return true
      const next: string | undefined = type && types.get(type)?.get(local(step))
      if (next === undefined) return false
      type = next.startsWith("ref ") ? elements.get(local(next.slice(4))) : next
    }
    return true
  }
}
const inUbl = load("data/kosit-config/*/resources/ubl/2.1/xsd/{common/UBL-Common*,maindoc/UBL-Invoice-*}.xsd")
const inCreditNote = load("data/kosit-config/*/resources/ubl/2.1/xsd/{common/UBL-Common*,maindoc/UBL-CreditNote-*}.xsd")
const inCii = load("data/zugferd/*/EXTENDED/*.xsd")
assert.ok(inUbl("Invoice", "cac:InvoiceLine/cac:Item/cbc:Name") && !inUbl("Invoice", "cac:InvoiceLine/cbc:Name"), "the lookup works")
const lost: string[] = []
for (const [id, { ubl, cii }] of Object.entries(invoiceFields)) {
  const isCredit = id.startsWith("credit-note-")
  for (const [path, found, start] of [[ubl, isCredit ? inCreditNote : inUbl, isCredit ? "CreditNote" : "Invoice"], [cii, inCii, "CrossIndustryInvoice"]] as const) {
    if (!path || path.startsWith("//")) continue
    if (!found(start, path)) lost.push(`${id}: ${path}`)
    // `[cbc:ChargeIndicator="false"]` names an element, too.
    for (const m of path.matchAll(/\[([^\]="!]+)!?="[^"]*"\]/g)) if (!m[1]!.startsWith("@") && !found(start, `${path.slice(0, m.index)}/${m[1]}`)) lost.push(`${id}: ${path.slice(0, m.index)}/${m[1]}`)
  }
}
assert.deepEqual(lost, [], "paths that are not in the XML Schema")
// A rule about the scheme of a field is about the field, too.
const used = new Set(business.flatMap((r) => fieldIds(r)).flatMap((id) => [id, id.replace(/^(BT-\d+)-1$/, "$1")]))
assert.deepEqual(Object.keys(invoiceFields).filter((id) => !used.has(id)), [], "fields that no rule is about")
const without = business.filter((r) => !fieldIds(r).length).map((r) => r.id)
assert.deepEqual(without, ["PEPPOL-EN16931-R008"], "business rules without a field")
console.log(`${Object.keys(invoiceFields).length} fields: ok`)
