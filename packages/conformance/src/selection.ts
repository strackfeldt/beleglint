// Which rule set beleglint chooses by itself. The two comparisons in cli.ts let it choose among the rule
// sets of one reference only, and there it follows KoSIT to the letter. Here it has all of them, as users do.
//
// Expected is the scenario of KoSIT, or else that of the publisher, with one difference: KoSIT looks at each
// text node, so that it takes `urn:cen.eu:en16931:2017<!-- -->#something` for an EN 16931 invoice. For
// beleglint the whole identifier must be the one that the scenario is for.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseXmlDocument } from "slimdom"
import { createValidator, type Manifest, type RuleSet } from "beleglint"
import { inspect, parseInput, selectRuleSet } from "../../core/src/internals.ts"
import { RULES_DIR } from "./compare.ts"
import { scenarioIdsByRoot, type CorpusItem } from "./corpus.ts"
import type { KositResult } from "./kosit.ts"
import { PROFILES } from "./zugferd.ts"

export const identifiersWithRules = (manifest: Manifest): Map<string, Set<string>> => {
  const ids = scenarioIdsByRoot(manifest.ruleSets)
  for (const p of PROFILES) for (const id of p.guidelines) ids.get("cii")!.add(id)
  return ids
}

const CBC = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
const RAM = "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
const decode = (bytes: Uint8Array) => new TextDecoder(bytes[0] === 0xff || bytes[1] === 0 ? "utf-16le" : bytes[0] === 0xfe || bytes[0] === 0 ? "utf-16be" : "utf-8").decode(bytes)

/** Whether an identifier in the document is this one, without comments and processing instructions. */
const isNamed = (bytes: Uint8Array, id: string): boolean => {
  const xml = decode(bytes)
  // Most have nothing that could divide it.
  if (!/<!|<\?(?!xml )/.test(xml)) return xml.includes(`>${id}</`)
  let root
  try {
    root = parseXmlDocument(xml).documentElement!
  } catch {
    return true // Not for this parser to judge; then KoSIT's choice stands.
  }
  const parameters = root.getElementsByTagNameNS(RAM, "GuidelineSpecifiedDocumentContextParameter").flatMap((p) => p.children.filter((c) => c.localName === "ID"))
  return [...root.children.filter((c) => c.namespaceURI === CBC && c.localName === "CustomizationID"), ...parameters].some((e) => e.textContent === id)
}

interface Asked {
  readonly item: CorpusItem
  /** Undefined if this reference was not asked. */
  readonly kosit?: KositResult
  readonly published?: KositResult
}

/**
 * @param byKosit what KoSIT says to its documents
 * @param byPublisher what the publisher's configuration says to its documents; those in both lists have the same name
 */
export const selectionDifferences = async (manifest: Manifest, byKosit: ReadonlyArray<Required<Pick<Asked, "item" | "kosit">>>, byPublisher: ReadonlyArray<Required<Pick<Asked, "item" | "published">>>) => {
  const all = new Map<string, Asked>(byKosit.map((a) => [a.item.name, a]))
  for (const a of byPublisher) all.set(a.item.name, { ...all.get(a.item.name), ...a })
  const scenarios = new Map(manifest.ruleSets.flatMap((rs) => (rs.origin.kind === "kosit-scenario" ? [[rs.origin.scenario, rs] as const] : [])))
  const idOf = (rs: RuleSet) => /'(urn:[^']+)'/.exec(rs.match.xpath)![1]!
  const validator = createValidator({ rules: { manifest: async () => manifest, file: async (path) => new Uint8Array(readFileSync(join(RULES_DIR, "data", path))) } })

  const profileIds = PROFILES.flatMap((p) => p.guidelines)
  const differences: string[] = []
  let [compared, stricter, skipped] = [0, 0, 0]
  for (const [name, { item, kosit, published }] of all) {
    const parsed = parseInput(item.bytes)
    if (!parsed.ok) continue
    const matched = kosit?.scenario === undefined ? undefined : scenarios.get(kosit.scenario)!
    const isWhole = matched !== undefined && isNamed(item.bytes, idOf(matched))
    // Only one of the two was asked, and the other could know the document. The publisher's profiles are all for CII.
    const couldKnow = () => (!published ? profileIds.some((id) => isNamed(item.bytes, id)) : !kosit && inspect(parsed.value.doc).profile !== undefined)
    if (!isWhole && published?.scenario === undefined && couldKnow()) {
      skipped++
      continue
    }
    compared++
    if (matched && !isWhole) stricter++
    const expected = isWhole ? matched.id : published?.scenario
    const selected = selectRuleSet(manifest.ruleSets, parsed.value.doc, "9999-12-31", "conformance")
    const found = selected.kind === "selected" ? selected.ruleSet.id : undefined
    if (found !== expected) differences.push(`${name}: ${found ?? "none"} instead of ${expected ?? "none"}`)
    if (item.origin !== "identifiers") continue
    // The same for the whole way that users go, which must not accept what the reference does not.
    const report = await validator.validate(item.bytes).catch((e: Error & { _tag?: string }) => (e._tag === "beleglint/NoMatchingRuleSet" ? undefined : Promise.reject(e)))
    const accepts = isWhole ? kosit!.accept : (published?.accept ?? false)
    if (report?.ruleSet?.id !== expected || (report?.valid ?? false) !== accepts) differences.push(`${name}: validate() says ${report ? `${report.ruleSet?.id}, ${report.valid ? "valid" : "invalid"}` : "no rule set"}; expected ${expected ?? "no rule set"}, ${accepts ? "valid" : "invalid"}`)
  }
  await validator.dispose()
  return { compared, stricter, skipped, differences }
}
