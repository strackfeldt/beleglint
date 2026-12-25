// The reference for the ZUGFeRD / Factur-X profiles, which KoSIT has no rules for.
//
// The publishers (FeRD and FNFE-MPE) deliver every profile twice: as Schematron, which beleglint runs,
// and compiled to XSLT. The reference is that XSLT, run with Saxon, and the XML Schema, run with
// Xerces. The KoSIT validator is only the program that starts the two and writes the report. It is
// not KoSIT that says what the rules are, and agreement here is no statement by KoSIT.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { unzipSync } from "fflate"
import type { Manifest, RuleSet } from "beleglint"
import { retarget, syntaxOfText, zugferdSamples, type CorpusItem } from "./corpus.ts"
import { CACHE, fetchAsset } from "./kosit.ts"

const REPO = "LandrixSoftware/validator-configuration-zugferd"

export const zugferdRuleSets = (manifest: Manifest): RuleSet[] => manifest.ruleSets.filter((r) => r.origin.kind === "publisher" && r.spec.startsWith("zugferd-"))
/** The configuration name of the newest ZUGFeRD version, like "zugferd-2.6". */
export const zugferdConfig = (manifest: Manifest): string => zugferdRuleSets(manifest).map((r) => r.spec).sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0]!

/** The guideline identifiers that a rule set is for. */
export const idsOf = (rs: RuleSet): string[] => [...rs.match.xpath.matchAll(/'(urn:[^']+)'/g)].map((m) => m[1]!)

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;")

/** Unpacks the published files and writes a configuration that runs them. */
export const zugferdConfigDir = async (manifest: Manifest): Promise<string> => {
  const config = zugferdConfig(manifest)
  const source = manifest.sources.find((s) => s.repo === REPO && `zugferd-${s.version}` === config)!
  const dir = join(CACHE, "zugferd-config", source.tag)
  const files = Object.entries(unzipSync(readFileSync(await fetchAsset(REPO, source.tag, /^validation-configuration-zugferd-.*\.zip$/)))).filter(([path]) => !path.endsWith("/"))
  if (!existsSync(join(dir, "scenarios.xml")))
    for (const [path, bytes] of files) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), bytes)
    }
  const resource = (name: string, location: string) => `<resource><name>${escape(name)}</name><location>${escape(encodeURI(location))}</location></resource>`
  const scenarios = zugferdRuleSets(manifest)
    .filter((r) => r.spec === config)
    .map((rs) => {
      const base = (path: string) => path.slice(path.lastIndexOf("/") + 1)
      const find = (name: string) => files.map(([p]) => p).find((p) => p.endsWith(`/${name}`)) ?? raise(`${source.tag} has no ${name}`)
      const xsd = rs.steps.find((s) => s.kind === "xsd")!
      const sch = rs.steps.find((s) => s.kind === "schematron")!
      return `<scenario>
    <name>${escape(rs.title)}</name>
    ${Object.entries(rs.match.namespaces).map(([p, uri]) => `<namespace prefix="${p}">${uri}</namespace>`).join("\n    ")}
    <namespace prefix="rep">http://www.xoev.de/de/validator/varl/1</namespace>
    <match>${escape(rs.match.xpath)}</match>
    <validateWithXmlSchema>${resource(xsd.name, find(base(xsd.schema)))}</validateWithXmlSchema>
    <validateWithSchematron>${resource(sch.name, find(base(sch.file).replace(/\.sch$/, ".xslt")))}</validateWithSchematron>
    <createReport>${resource("Report", "resources/default-report.xsl")}</createReport>
    <acceptMatch>/rep:report/rep:assessment[1]/rep:accept[1]</acceptMatch>
  </scenario>`
    })
  writeFileSync(
    join(dir, "scenarios.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<scenarios xmlns="http://www.xoev.de/de/validator/framework/1/scenarios" frameworkVersion="1.0.0">
  <name>${config}, as published</name>
  <date>${source.publishedAt.slice(0, 10)}</date>
  <description><p>Written by packages/conformance/src/zugferd.ts</p></description>
  ${scenarios.join("\n  ")}
  <noScenarioReport>${resource("Report", "resources/default-report.xsl")}</noScenarioReport>
</scenarios>
`,
  )
  return dir
}
const raise = (message: string): never => {
  throw new Error(message)
}

/**
 * Every invoice in the CII syntax with the identifiers of every profile: a full invoice as MINIMUM shows
 * that the schema rejects it, a small one as EXTENDED what is missing.
 */
export const zugferdCorpus = (upstream: ReadonlyArray<CorpusItem>, ruleSets: ReadonlyArray<RuleSet>): CorpusItem[] => {
  const samples = zugferdSamples()
  const targets = ruleSets.flatMap((rs) => idsOf(rs).map((id) => ({ id, label: id.includes("zugferd.de") ? `${rs.id}-2.0` : rs.id })))
  const text = (i: CorpusItem) => new TextDecoder().decode(i.bytes)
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
