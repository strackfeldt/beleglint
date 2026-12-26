// The reference for the ZUGFeRD / Factur-X profiles, which KoSIT has no rules for.
//
// The publishers (FeRD and FNFE-MPE) deliver every profile twice: as Schematron, which beleglint runs,
// and compiled to XSLT. The reference is that XSLT, run with Saxon, and the XML Schema, run with
// Xerces. The KoSIT validator is only the program that starts the two and writes the report. It is
// not KoSIT that says what the rules are, and agreement here is no statement by KoSIT.
//
// What the reference is made of is written down here and not taken from our manifest: with that, a
// profile, an identifier or a file that is missing or wrong there would be so in both.
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { retarget, syntaxOfText, zugferdSamples, type CorpusItem } from "./corpus.ts"
import { CACHE, fetchAsset, unpack, writeWhole } from "./kosit.ts"
import type { Manifest } from "beleglint"
import type { Unreachable } from "./gates.ts"
import { impossibleIn } from "./impossible.ts"
import { unusualVariants } from "./gen/unusual.ts"

const REPO = "LandrixSoftware/validator-configuration-zugferd"
const TAG = "validation-configuration-zugferd-2.6"
const SHA256 = "6bfc1cf378930b9a03d4592c5140fe35a878a96fc92704c5f62cb230f0178e44"

/** The configuration name, which is the `spec` of our rule sets. */
export const ZUGFERD = "zugferd-2.6"

export interface Profile {
  /** The ID that our rule set must have. */
  readonly id: string
  /** The identifiers since ZUGFeRD 2.1 / Factur-X 1.0, and of ZUGFeRD 2.0. */
  readonly guidelines: readonly [string, string]
  /** In the published archive. */
  readonly schema: string
  readonly rules: string
}
const FILES = "Schema/factur-x-1.10"
export const PROFILES: ReadonlyArray<Profile> = [
  {
    id: "zugferd-minimum",
    guidelines: ["urn:factur-x.eu:1p0:minimum", "urn:zugferd.de:2p0:minimum"],
    schema: `${FILES}/0_Factur-X_1.10.0_MINIMUM/Factur-X_1.10.0_MINIMUM.xsd`,
    rules: `${FILES}/0_Factur-X_1.10.0_MINIMUM/_XSLT_MINIMUM/FACTUR-X_MINIMUM.xslt`,
  },
  {
    id: "zugferd-basic-wl",
    guidelines: ["urn:factur-x.eu:1p0:basicwl", "urn:zugferd.de:2p0:basicwl"],
    schema: `${FILES}/1_Factur-X_1.10.0_BASICWL/Factur-X_1.10.0_BASICWL.xsd`,
    rules: `${FILES}/1_Factur-X_1.10.0_BASICWL/_XSLT_BASIC-WL/FACTUR-X_BASIC-WL.xslt`,
  },
  {
    id: "zugferd-basic",
    guidelines: ["urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic", "urn:cen.eu:en16931:2017#compliant#urn:zugferd.de:2p0:basic"],
    schema: `${FILES}/2_Factur-X_1.10.0_BASIC/Factur-X_1.10.0_BASIC.xsd`,
    rules: `${FILES}/2_Factur-X_1.10.0_BASIC/_XSLT_BASIC/FACTUR-X_BASIC.xslt`,
  },
  {
    id: "zugferd-extended",
    guidelines: ["urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended", "urn:cen.eu:en16931:2017#conformant#urn:zugferd.de:2p0:extended"],
    schema: `${FILES}/4_Factur-X_1.10.0_EXTENDED/Factur-X_1.10.0_EXTENDED.xsd`,
    rules: `${FILES}/4_Factur-X_1.10.0_EXTENDED/_XSLT_EXTENDED/FACTUR-X_EXTENDED.xslt`,
  },
]

/** The configuration that is written beside the published files. */
export const SCENARIOS = "beleglint-scenarios.xml"

/** Unpacks the published files and writes a configuration that runs them. */
export const zugferdConfigDir = async (): Promise<string> => {
  const archive = readFileSync(await fetchAsset(REPO, TAG, /^validation-configuration-zugferd-.*\.zip$/))
  const found = createHash("sha256").update(archive).digest("hex")
  if (found !== SHA256) throw new Error(`${TAG} is not the archive that this comparison was made for: sha256 ${found}`)
  const dir = join(CACHE, "zugferd-config", SHA256)
  unpack(archive, dir, [SCENARIOS])
  const resource = (name: string, location: string) => {
    if (!existsSync(join(dir, location))) throw new Error(`${TAG} has no ${location}`)
    return `<resource><name>${name}</name><location>${encodeURI(location)}</location></resource>`
  }
  const scenarios = PROFILES.map(
    (p) => `<scenario>
    <name>${p.id}</name>
    <namespace prefix="rsm">urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100</namespace>
    <namespace prefix="ram">urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100</namespace>
    <namespace prefix="rep">http://www.xoev.de/de/validator/varl/1</namespace>
    <match>/rsm:CrossIndustryInvoice/rsm:ExchangedDocumentContext/ram:GuidelineSpecifiedDocumentContextParameter/ram:ID = (${p.guidelines.map((g) => `'${g}'`).join(", ")})</match>
    <validateWithXmlSchema>${resource("XML Schema", p.schema)}</validateWithXmlSchema>
    <validateWithSchematron>${resource("Rules", p.rules)}</validateWithSchematron>
    <createReport>${resource("Report", "resources/default-report.xsl")}</createReport>
    <acceptMatch>/rep:report/rep:assessment[1]/rep:accept[1]</acceptMatch>
  </scenario>`,
  )
  const configuration = `<?xml version="1.0" encoding="UTF-8"?>
<scenarios xmlns="http://www.xoev.de/de/validator/framework/1/scenarios" frameworkVersion="1.0.0">
  <name>${ZUGFERD}, as published</name>
  <date>2026-12-14</date>
  <description><p>Written by packages/conformance/src/zugferd.ts</p></description>
  ${scenarios.join("\n  ")}
  <noScenarioReport>${resource("Report", "resources/default-report.xsl")}</noScenarioReport>
</scenarios>
`
  // Not written again while another run may be reading it.
  const file = join(dir, SCENARIOS)
  if (!existsSync(file) || readFileSync(file, "utf8") !== configuration) writeWhole(file, configuration)
  return dir
}

const text = (i: CorpusItem) => new TextDecoder().decode(i.bytes)
/** The profile that an invoice names. */
export const profileOf = (xml: string): string | undefined => PROFILES.find((p) => p.guidelines.some((id) => xml.includes(`>${id}<`)))?.id

/** The asserts of our rule sets that no invoice can fail, or hold, if it is valid against the schema. */
export const unreachableAsserts = (manifest: Manifest): Unreachable => {
  const found = PROFILES.map((p) => [p.id, impossibleIn(manifest.ruleSets.find((r) => r.id === p.id)!, p.guidelines)] as const)
  const keys = (of: "failing" | "holding") => new Set(found.flatMap(([id, i]) => [...i[of].keys()].map((rule) => `${id}:${rule}`)))
  return { failing: keys("failing"), holding: keys("holding") }
}

/** The smallest official invoice in the profile with this identifier. */
export const smallestSample = (id: string): string | undefined => {
  const profile = PROFILES.find((p) => p.guidelines.includes(id))
  return profile && zugferdSamples().map(text).filter((xml) => profileOf(xml) === profile.id).sort((a, b) => a.length - b.length)[0]
}

/**
 * Every invoice in the CII syntax with the identifiers of every profile: a full invoice as MINIMUM shows
 * that the schema rejects it, a small one as EXTENDED what is missing.
 */
export const zugferdCorpus = (upstream: ReadonlyArray<CorpusItem>, profiles: ReadonlyArray<Profile> = PROFILES): CorpusItem[] => {
  const samples = zugferdSamples()
  const targets = profiles.flatMap((p) => p.guidelines.map((id, i) => ({ id, label: i ? `${p.id}-2.0` : p.id })))
  return [
    ...samples,
    ...[...samples, ...upstream.filter((i) => syntaxOfText(text(i)) === "cii")].flatMap((item) =>
      targets.flatMap(({ id, label }): CorpusItem[] => {
        const bytes = text(item).includes(`>${id}<`) ? undefined : retarget(item.bytes, id)
        return bytes ? [{ name: `${item.name}#${label}`, origin: "retargeted", bytes }] : []
      }),
    ),
  ]
}

/**
 * Unusual values in every place that a profile has, taken from the samples and mutants of that profile.
 * There are so many places that each gets a third of the values that it gets in the others, unless all are asked for.
 */
export const zugferdUnusual = (items: ReadonlyArray<CorpusItem>, turns: number): CorpusItem[] =>
  PROFILES.flatMap((p) => {
    const own = items.filter((i) => p.guidelines.some((id) => text(i).includes(`>${id}<`)))
    return unusualVariants(own, new Map([["cii", new Set(p.guidelines)]]), Math.ceil(turns / 3), `unusual/${p.id}/`, false)
  })
