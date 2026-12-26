// beleglint vs. two references for Peppol BIS Billing 3, which KoSIT's configuration for XRechnung does not cover:
//
//   1. OpenPeppol's unit tests, which say for small invoices which rules must fire
//   2. the same rule files, compiled to XSLT by SchXslt and run with Saxon, on whole invoices and on
//      those of the unit tests (the KoSIT validator is only the program that starts Saxon and Xerces)
//
// The invoices written by createInvoice are compared, too, and must be accepted. For broken input, the errors must
// name the field (peppol-fields.ts).
//
//   node --conditions=source src/peppol.ts [--no-calibration] [--update-reach-baseline] [--unusual N|all]
//   node --conditions=source src/peppol.ts --download
//
// --download only fills the cache, so that CI can tell a failed download from a difference.
// Writes results/peppol.md, and nothing if it does not get to the end.
//
// OpenPeppol's files are downloaded into .cache/, which is not in the repository, and stay there.
// Neither the results nor the baseline contain texts of its rules, only their IDs.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import { unzipSync } from "fflate"
import { createValidator, type Manifest, type RuleSet } from "beleglint"
import { PEPPOL_VERSIONS, peppolRules } from "../../core/src/peppol-rules.ts"
import { IS_PEPPOL_BILLING } from "../../core/src/unsupported.ts"
import { checksumAt, matchKey, stepKey, syntaxKey } from "../../core/src/checksum.ts"
import { isShippedFile, isShippedForSyntax, isShippedMatch, isShippedStep } from "../../core/src/shipped.ts"
import { assertKeys, compiled, describe, extraFiles, kositConfigs, loadManifest, RULES_DIR } from "./compare.ts"
import { createdPeppolInvoices, retarget, syntaxOfText, upstreamInvoices, type CorpusItem } from "./corpus.ts"
import { CACHE, KOSIT_VALIDATOR, kositConfigDir, startDaemon, validatorJar, type Daemon } from "./kosit.ts"
import { isEqual, isReached, PEPPOL_GROUPS } from "./gates.ts"
import { unusualVariants } from "./gen/unusual.ts"
import { wrongFields } from "./peppol-fields.ts"
import { compareAll, flag, reach, type Pair } from "./run.ts"
import { failuresOf, testCases } from "./test-sets.ts"

const REPOSITORY = "OpenPEPPOL/peppol-bis-invoice-3"
const BILLING = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"
const SCHXSLT = { url: "https://repo1.maven.org/maven2/name/dmaus/schxslt/schxslt/1.10.1/schxslt-1.10.1.jar", sha256: "4f4f21edab7b37f96ad59ae12a344d3510f1092ac46b6d81a4efa0120b73cb58" }
const HERE = dirname(fileURLToPath(import.meta.url))
const enc = new TextEncoder()
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex")

/** Unpacks the matching files of an archive into the cache, once. */
const unpacked = async (dir: string, url: string, wanted: (path: string) => string | undefined, expected?: string): Promise<string> => {
  if (existsSync(join(dir, ".done"))) return dir
  const res = await fetch(url)
  if (!res.ok) throw new Error(`download ${url}: ${res.status}`)
  const zip = new Uint8Array(await res.arrayBuffer())
  if (expected && sha256(zip) !== expected) throw new Error(`checksum mismatch for ${url}`)
  for (const [path, bytes] of Object.entries(unzipSync(zip))) {
    const to = path.endsWith("/") || path.split("/").includes("..") ? undefined : wanted(path)
    if (!to) continue
    mkdirSync(dirname(join(dir, to)), { recursive: true })
    writeFileSync(join(dir, to), bytes)
  }
  writeFileSync(join(dir, ".done"), "")
  return dir
}

/** The rules, examples and unit tests of a version. */
const release = (version: string) =>
  unpacked(join(CACHE, "peppol", version), `https://codeload.github.com/${REPOSITORY}/zip/refs/tags/${version}`, (path) => /^[^/]+\/rules\/(.+\.(?:sch|xml))$/.exec(path)?.[1])

const filesIn = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((f) => (f.isDirectory() ? filesIn(join(dir, f.name)).map((p) => `${f.name}/${p}`) : f.name.endsWith(".xml") ? [f.name] : []))
    .sort()

const schxsltDir = () => unpacked(join(CACHE, "schxslt"), SCHXSLT.url, (path) => /^.*(?:^|\/)(2\.0\/.+\.xsl)$/.exec(path)?.[1], SCHXSLT.sha256)
const kositTag = (manifest: Manifest) => {
  const config = kositConfigs(manifest)[0]!
  return manifest.sources.find((s) => s.repo === "itplr-kosit/validator-configuration-xrechnung" && s.version === config)!.tag
}

/** Everything that comes from the network. */
const downloadAll = async () => {
  for (const { version } of PEPPOL_VERSIONS) await release(version)
  await schxsltDir()
  await validatorJar()
  await kositConfigDir(kositTag(loadManifest()))
}

/** Compiled by SchXslt, once per file. */
const xsltOf = async (sch: Uint8Array): Promise<string> => {
  const out = join(CACHE, "peppol", "xslt", `${sha256(sch).slice(0, 16)}.xsl`)
  if (existsSync(out)) return out
  const schxslt = await schxsltDir()
  const jar = await validatorJar()
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(`${out}.sch`, sch)
  const java = process.env.JAVA ?? (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin/java") : "java")
  execFileSync(java, ["-cp", jar, "net.sf.saxon.Transform", `-s:${out}.sch`, `-xsl:${join(schxslt, "2.0/pipeline-for-svrl.xsl")}`, `-o:${out}`], { stdio: ["ignore", "ignore", "inherit"] })
  return out
}

const UBL = "urn:oasis:names:specification:ubl:schema:xsd:"
/** Lets every invoice through: those of the unit tests have only the elements that a rule is about. */
const anything = (root: string) => `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="${UBL}${root}-2" elementFormDefault="qualified">
  <xs:element name="${root}"><xs:complexType mixed="true">
    <xs:sequence><xs:any minOccurs="0" maxOccurs="unbounded" processContents="skip"/></xs:sequence><xs:anyAttribute processContents="skip"/>
  </xs:complexType></xs:element>
</xs:schema>
`

const checksums = (ruleSets: ReadonlyArray<RuleSet>, sch: Uint8Array) => {
  const step = ruleSets[0]!.steps.at(-1)!
  return [checksumAt(step.kind === "schematron" ? step.file : "", sch), checksumAt("step", enc.encode(stepKey(step))), ...ruleSets.flatMap((r) => [checksumAt("match", enc.encode(matchKey(r.match))), checksumAt("syntax", enc.encode(syntaxKey(r)))])]
}

const configOf = (version: string) => `peppol-bis-billing-${version}`

/** The rule sets of a version as a validator uses them, and for the unit tests only OpenPeppol's part of them. */
const ruleSetsFor = async (version: string, sch: Uint8Array): Promise<RuleSet[]> => {
  const custom = await peppolRules(sch)
  for (const { files } of custom) for (const [path, content] of Object.entries(files)) extraFiles.set(path, typeof content === "string" ? enc.encode(content) : content)
  const ids = new Set(custom.map((c) => c.ruleSet.id))
  const full = (await createValidator({ customRuleSets: custom }).ruleSets()).filter((r) => ids.has(r.id))
  // Users get the fast engine for these files, so that is what must be compared.
  if (!isShippedFile(`peppol/${version}/PEPPOL-EN16931-UBL.sch`, sch) || !full.every((r) => isShippedStep(r.steps.at(-1)!) && isShippedMatch(r.match) && isShippedForSyntax(r)))
    throw new Error(`packages/core/src/peppol-checksums.ts lacks version ${version}: ${checksums(full, sch).join(", ")}`)
  if (full.length !== 2 || full.some((r) => r.version !== version || r.steps.length !== 3)) throw new Error(`unexpected rule sets for ${version}`)
  return full.flatMap((rs) => {
    const root = rs.syntax === "ubl-invoice" ? "Invoice" : "CreditNote"
    const schema = `peppol/any-${root}.xsd`
    extraFiles.set(schema, enc.encode(anything(root)))
    return [
      rs,
      {
        ...rs,
        id: `${rs.id}-only`,
        title: `${rs.title}, OpenPeppol's rules only`,
        match: { ...rs.match, xpath: `/doc:${root}[not(cbc:CustomizationID[${IS_PEPPOL_BILLING}])]` },
        steps: [{ kind: "xsd" as const, name: "any", schema, files: [] }, rs.steps.at(-1)!],
      },
    ]
  })
}

/** A configuration that runs the same steps with Xerces and Saxon. */
const referenceDir = async (version: string, ruleSets: ReadonlyArray<RuleSet>, kositDir: string): Promise<string> => {
  const dir = join(CACHE, "peppol", "config", version)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  cpSync(join(kositDir, "resources/default-report.xsl"), join(dir, "default-report.xsl"))
  const put = (path: string, bytes: Uint8Array | string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), bytes)
  }
  const bytesOf = (path: string) => extraFiles.get(path) ?? new Uint8Array(readFileSync(join(RULES_DIR, "data", path)))
  const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  const resource = (name: string, location: string) => `<resource><name>${escape(name)}</name><location>${location}</location></resource>`
  const scenarios: string[] = []
  for (const rs of ruleSets) {
    const steps: string[] = []
    for (const step of rs.steps) {
      if (step.kind === "xsd") {
        for (const path of [step.schema, ...step.files]) put(path, bytesOf(path))
        steps.push(`<validateWithXmlSchema>${resource(step.name, step.schema)}</validateWithXmlSchema>`)
      } else {
        const xsl = await xsltOf(bytesOf(step.file))
        const name = `${sha256(step.file).slice(0, 12)}.xsl`
        cpSync(xsl, join(dir, name))
        steps.push(`<validateWithSchematron>${resource(step.name, name)}</validateWithSchematron>`)
      }
    }
    scenarios.push(`<scenario>
    <name>${rs.id}</name>
    ${Object.entries(rs.match.namespaces).map(([p, uri]) => `<namespace prefix="${p}">${uri}</namespace>`).join("")}
    <namespace prefix="rep">http://www.xoev.de/de/validator/varl/1</namespace>
    <match>${escape(rs.match.xpath)}</match>
    ${steps.join("\n    ")}
    <createReport>${resource("Report", "default-report.xsl")}</createReport>
    <acceptMatch>/rep:report/rep:assessment[1]/rep:accept[1]</acceptMatch>
  </scenario>`)
  }
  put(
    "scenarios.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<scenarios xmlns="http://www.xoev.de/de/validator/framework/1/scenarios" frameworkVersion="1.0.0">
  <name>${configOf(version)}</name>
  <date>2026-01-01</date>
  <description><p>Written by packages/conformance/src/peppol.ts</p></description>
  ${scenarios.join("\n  ")}
  <noScenarioReport>${resource("Report", "default-report.xsl")}</noScenarioReport>
</scenarios>
`,
  )
  return dir
}

const program = Effect.gen(function* () {
  const shipped = loadManifest()
  const kositDir = yield* Effect.promise(() => kositConfigDir(kositTag(shipped)))
  const turns = process.argv.includes("--unusual") ? Number(process.argv[process.argv.indexOf("--unusual") + 1]?.replace("all", "Infinity")) : 1
  if (!(turns >= 1)) return yield* Effect.die("--unusual expects a number or \"all\"")
  const dec = new TextDecoder()
  const upstream = upstreamInvoices().filter((i) => syntaxOfText(dec.decode(i.bytes)) !== "cii")

  const ruleSets: RuleSet[] = []
  const pairs: Pair[] = []
  const daemons = new Map<string, Daemon>()
  const unit = { total: 0, failures: [] as string[] }
  const created = yield* Effect.promise(() => createdPeppolInvoices(300))
  const fields = { total: 0, failures: [] as string[] }
  for (const [i, { version }] of PEPPOL_VERSIONS.entries()) {
    const dir = yield* Effect.promise(() => release(version))
    const own = yield* Effect.promise(() => ruleSetsFor(version, readFileSync(join(dir, "sch/PEPPOL-EN16931-UBL.sch"))))
    ruleSets.push(...own)
    const config = configOf(version)
    const schematron = compiled(own.find((r) => r.id.endsWith("-only"))!).steps.flatMap((s) => (s.kind === "schematron" ? [s.schema] : []))

    const corpus: CorpusItem[] = []
    const add = (name: string, origin: CorpusItem["origin"], bytes: Uint8Array | undefined) => bytes && corpus.push({ name, origin, bytes })
    for (const path of filesIn(dir)) {
      const text = readFileSync(join(dir, path), "utf8")
      if (/^unit-UBL-/.test(path))
        for (const [n, test] of testCases(text).entries()) {
          unit.total++
          const wrong = failuresOf(test, schematron)
          if (wrong.length) unit.failures.push(`${version}/${path}#${n + 1}: ${wrong.join("; ")}`)
          add(`${path}#${n + 1}`, "upstream", enc.encode(test.xml))
        }
      else if (/examples\//.test(path) && syntaxOfText(text) !== "cii") add(path, "upstream", enc.encode(text))
    }
    const examples = corpus.filter(({ name }) => /examples\//.test(name))
    for (const item of upstream) add(`${item.name}#peppol`, "retargeted", retarget(item.bytes, BILLING))
    const billing = new Set([BILLING])
    corpus.push(...unusualVariants([...examples, ...corpus.filter(({ origin }) => origin === "retargeted")], new Map([["ubl-invoice", billing], ["ubl-creditnote", billing]]), turns))
    corpus.push(...created)
    const named = yield* Effect.promise(() => wrongFields(version, readFileSync(join(dir, "sch/PEPPOL-EN16931-UBL.sch"))))
    fields.total += named.total
    fields.failures.push(...named.failures)
    pairs.push(...corpus.map((item) => ({ item, cfg: config, key: `${config}|${item.name}` })))

    const configDir = yield* Effect.promise(() => referenceDir(version, own, kositDir))
    daemons.set(
      config,
      yield* Effect.acquireRelease(
        Effect.promise(() => startDaemon(configDir, Number(process.env.KOSIT_BASE_PORT ?? 8100) + 10 + i)),
        (d) => Effect.sync(() => d.stop()),
      ),
    )
  }
  yield* Effect.log(`unit tests of OpenPeppol: ${unit.total - unit.failures.length}/${unit.total} as expected`)
  for (const f of unit.failures.slice(0, 50)) yield* Effect.log(f)

  const manifest: Manifest = { ...shipped, ruleSets }
  const { coverage, diffs, comparisons, calibration, expected, isCovered } = yield* compareAll(pairs, daemons, manifest, "SchXslt and Saxon", PEPPOL_GROUPS)
  for (const d of diffs.slice(0, 50)) yield* Effect.log(`${d.config} ${d.name}: ${describe(d.diff)}`)
  yield* Effect.log(`accepted: ${[...expected.values()].filter((r) => r.accept).length}; without scenario: ${[...expected.values()].filter((r) => !r.scenario).length}`)

  // The EN 16931 rules 1.3.17 do not know EL, the prefix of Greek VAT IDs, although the text of BR-CO-09 allows it. They reject every Greek seller.
  const isGreekError = ({ item, cfg, key }: Pair) => {
    const errors = expected.get(key)!.messages.filter((m) => m.level === "error")
    return cfg === configOf("3.1.0") && item.name.includes(".GR.") && errors.length > 0 && errors.every((m) => m.code === "BR-CO-09")
  }
  const own = pairs.filter(({ item }) => item.origin === "created")
  const rejected = own.filter((p) => !expected.get(p.key)!.accept && !isGreekError(p)).map(({ key }) => key)
  yield* Effect.log(`created: ${rejected.length} of ${own.length} wrongly rejected${rejected.length ? `: ${rejected.slice(0, 20).join(", ")}` : ""}; fields: ${fields.total - fields.failures.length}/${fields.total} named`)
  for (const f of fields.failures) yield* Effect.log(f)

  // Reach of OpenPeppol's own rules in both versions; the EN 16931 rules are compared with KoSIT.
  const only = (key: string) => /-only:/.test(key)
  const asserts = new Set(PEPPOL_VERSIONS.flatMap(({ version }) => [...assertKeys(manifest, configOf(version))].filter(only).map((k) => k.replace(/^.*-only:/, ""))))
  const merged = new Map<string, { pass: number; fail: number }>()
  for (const [key, c] of coverage) {
    const id = key.replace(/^.*?:/, "")
    const t = merged.get(id) ?? { pass: 0, fail: 0 }
    merged.set(id, { pass: t.pass + c.pass, fail: t.fail + c.fail })
  }
  const reached = yield* reach(asserts, merged, {}, "reach-baseline-peppol.json")

  const gates = {
    unitTests: unit.total > 0 && unit.failures.length === 0,
    parity: isEqual(comparisons, diffs.length, false),
    coverage: isCovered,
    reach: isReached(reached, asserts.size),
    created: own.length > 0 && rejected.length === 0,
    fields: fields.total > 0 && fields.failures.length === 0,
    calibration: (flag("--no-calibration") || calibration.length > 0) && calibration.every((c) => c.detectedIn > 0),
  }
  yield* Effect.log(`gates: ${JSON.stringify(gates)}`)
  const ok = (b: boolean) => (b ? "✅" : "❌")
  mkdirSync(join(HERE, "../results"), { recursive: true })
  writeFileSync(
    join(HERE, "../results/peppol.md"),
    `## Peppol BIS Billing 3 (${PEPPOL_VERSIONS.map((v) => v.version).join(", ")})

KoSIT's configuration for XRechnung does not cover Peppol. The references are OpenPeppol's unit tests, and its rules compiled by SchXslt and run with Saxon.

| Gate | Result |
|---|---|
| Unit tests | ${ok(gates.unitTests)} ${unit.total - unit.failures.length}/${unit.total} as OpenPeppol expects |
| Parity | ${ok(gates.parity)} ${comparisons - diffs.length}/${comparisons} documents match |
| Reach | ${ok(gates.reach)} ${reached.reached}/${asserts.size} asserts held and failed; never failed: ${reached.neverFailed.length} |
| Created | ${ok(gates.created)} ${own.length - rejected.length}/${own.length} invoices written by createInvoice are accepted, or rejected only for a Greek VAT ID by 3.1.0 |
| Fields | ${ok(gates.fields)} ${fields.total - fields.failures.length}/${fields.total} errors name the field of the input |
| Calibration | ${ok(gates.calibration)} ${calibration.map((c) => `${c.fault}: ${c.detectedIn}`).join(", ") || "skipped"} |
${diffs.length ? `\n${diffs.slice(0, 50).map((d) => `- \`${d.name}\` (${d.config}): ${describe(d.diff)}`).join("\n")}\n` : ""}`,
  )
  return gates
})

if (flag("--download")) {
  await downloadAll()
  process.exit(0)
}
const gates = await Effect.runPromise(Effect.scoped(program))
process.exit(Object.values(gates).every(Boolean) ? 0 : 1)
