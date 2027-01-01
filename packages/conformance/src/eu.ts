// beleglint vs. the European Commission's eInvoicing Conformance Testing Service, which runs the EN 16931 rules
// in the Interoperability Test Bed: https://www.itb.ec.europa.eu/invoice/upload
//
//   node --conditions=source src/eu.ts [--limit N] [--filter substr] [--update-fixtures]
//
// Compared per document: whether the XML Schema accepts it, how often each rule fires with which level, and
// accept/reject. The service also has to accept every invoice written by createInvoice. The documents go through its
// REST API for many documents at once, and one of each kind also through the SOAP service that the Commission
// documents. All of them are public samples or made up: never send a real invoice there.
//
// The broken invoices are listed in eu-fixtures.json. beleglint must not choose them during a comparison: if it missed a
// rule, it would leave out the invoice that shows this. --update-fixtures writes the list anew, for new rules or invoices.
//
// This needs the network and a server of others, so it runs weekly (eu.yml) and not on pull requests.
// Not covered: sending and receiving over AS4, which beleglint does not do.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseXmlDocument } from "slimdom"
import { parseInput, runRuleSet } from "../../core/src/internals.ts"
import type { RuleSet } from "beleglint"
import { compiled, loadManifest } from "./compare.ts"
import { CORPUS_DIR, createdInvoices, upstreamInvoices } from "./corpus.ts"

const REST = "https://www.itb.ec.europa.eu/vitb/rest/invoice/api"
const SOAP = "https://www.itb.ec.europa.eu/invoice/api/validation"
const RESULTS = join(CORPUS_DIR, "../results")
const args = process.argv.slice(2)
const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

const RULE_SETS = { ubl: "en16931-ubl-invoice", credit: "en16931-ubl-creditnote", cii: "en16931-cii" } as const
type Type = keyof typeof RULE_SETS
interface Document {
  readonly name: string
  readonly type: Type
  readonly bytes: Uint8Array
  readonly created: boolean
}
interface Result {
  readonly accept: boolean
  /** "BR-01|error" or, for whatever is not a rule, "schema|error", sorted. */
  readonly findings: ReadonlyArray<string>
}

const typeOf = (xml: string): Type => (/<(\w+:)?CrossIndustryInvoice\b/.test(xml) ? "cii" : /<(\w+:)?CreditNote\b/.test(xml) ? "credit" : "ubl")
const document = (name: string, bytes: Uint8Array, created = false): Document => ({ name, bytes, created, type: typeOf(new TextDecoder().decode(bytes)) })

/** The schema error counts once: Xerces and beleglint do not split one mistake into the same number of messages. */
const result = (findings: ReadonlyArray<string>, accept: boolean): Result => ({ accept, findings: findings.some((f) => f === "schema|error") ? ["schema|error"] : [...findings].sort() })

class Incomplete extends Error {}
const ours = (doc: Document, ruleSet: RuleSet): Result => {
  const parsed = parseInput(doc.bytes)
  if (!parsed.ok) return result(["schema|error"], false)
  const run = runRuleSet(compiled(ruleSet), parsed.value.bytes, parsed.value.doc)
  if (run.omittedFindings || run.omittedProblems || run.problems.length) throw new Incomplete(`${doc.name}: the report is incomplete, so it cannot be compared`)
  const schema = run.steps.some((s) => s.kind === "xsd" && s.status !== "passed")
  const level = (declared: string) => (declared === "fatal" || declared === "error" ? "error" : declared)
  return result(schema ? ["schema|error"] : run.findings.map((f) => `${f.ruleId}|${level(f.declared)}`), !run.findings.some((f) => f.severity === "error"))
}

const FIXTURES = join(CORPUS_DIR, "../eu-fixtures.json")
const fixture = (name: string): Document => document(name, readFileSync(join(CORPUS_DIR, "..", name)))
const broken = (): Document[] => (JSON.parse(readFileSync(FIXTURES, "utf8")) as string[]).map(fixture)

/**
 * About the fewest invoices of the comparison with KoSIT that break every rule that any of them breaks. Those with values
 * that no rule can calculate with are left out: the service answers them with an error instead of a report. The unit
 * tests of EN 16931 do not help here: they are fragments, which the service rejects for their schema before it gets to
 * the rules. `unit-tests.ts` runs those.
 */
const chooseFixtures = (ruleSets: Record<Type, RuleSet>): string[] => {
  const seen = new Set<string>()
  return ["targeted", "mutated", "generated"]
    .flatMap((dir) => (JSON.parse(readFileSync(join(CORPUS_DIR, "..", dir, "index.json"), "utf8")) as string[]).map((f) => `${dir}/${f}`))
    .filter((name) => {
      const doc = fixture(name)
      let own: Result
      try {
        own = ours(doc, ruleSets[doc.type])
      } catch (e) {
        if (e instanceof Incomplete) return false
        throw e
      }
      const fresh = own.findings.map((x) => `${doc.type}:${x}`).filter((x) => !x.includes(":schema|") && !seen.has(x))
      for (const x of fresh) seen.add(x)
      return fresh.length > 0
    })
}

const wait = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000))
const request = async (url: string, init?: RequestInit): Promise<string> => {
  let failures = 0
  let waited = 0
  for (;;) {
    let limited: number | undefined
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(120_000) })
      const text = await r.text()
      if (r.ok) return text
      if (r.status !== 429) throw new Error(`${url} answers ${r.status}: ${text.slice(0, 300)}`)
      limited = (Number(r.headers.get("retry-after")) || 60) + 1
    } catch (e) {
      if (++failures === 4) throw e
      await wait(5 * failures)
    }
    if (limited === undefined) continue
    // The service says when it takes requests again.
    if ((waited += limited) > 600) throw new Error(`${url} still refuses requests after ${waited} seconds`)
    await wait(limited)
  }
}

const theirs = async (batch: ReadonlyArray<Document>): Promise<Result[]> => {
  const body = JSON.stringify(batch.map((doc) => ({ contentToValidate: Buffer.from(doc.bytes).toString("base64"), embeddingMethod: "BASE64", validationType: doc.type })))
  const reports = JSON.parse(await request(`${REST}/validateMultiple`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body })) as Array<{ report: string }>
  if (reports.length !== batch.length) throw new Error(`${reports.length} reports for ${batch.length} documents`)
  return reports.map(({ report }, i) => {
    const root = parseXmlDocument(Buffer.from(report, "base64").toString("utf8")).documentElement!
    const texts = (name: string) => root.getElementsByTagNameNS("*", name).map((e) => e.textContent!.trim())
    const items = ["error", "warning"].map((name) => root.getElementsByTagNameNS("*", name).map((e) => `${e.getElementsByTagNameNS("*", "assertionID")[0]?.textContent?.trim() || "schema"}|${name}`))
    if (["nrOfErrors", "nrOfWarnings"].some((name, k) => Number(texts(name)[0]) !== items[k]!.length)) throw new Error(`${batch[i]!.name}: the service's report is shortened, so it cannot be compared`)
    const verdict = texts("result")[0]
    if (!["SUCCESS", "WARNING", "FAILURE"].includes(verdict!)) throw new Error(`${batch[i]!.name}: the service has no result: ${verdict}`)
    return result(items.flat(), verdict !== "FAILURE")
  })
}

/** Accept or reject, from the SOAP service. */
const soap = async (doc: Document): Promise<boolean> => {
  const input = (name: string, value: string, method = "STRING") => `<input name="${name}" embeddingMethod="${method}"><c:value xmlns:c="http://www.gitb.com/core/v1/">${value}</c:value></input>`
  const body = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><v:ValidateRequest xmlns:v="http://www.gitb.com/vs/v1/"><sessionId>1</sessionId>${input("type", doc.type)}${input("xml", Buffer.from(doc.bytes).toString("base64"), "BASE64")}</v:ValidateRequest></s:Body></s:Envelope>`
  const answer = await request(SOAP, { method: "POST", headers: { "content-type": "text/xml", SOAPAction: "http://gitb.com/ValidationService/validate" }, body })
  const verdict = /<(?:\w+:)?result>(\w+)</.exec(answer)?.[1]
  if (!verdict || verdict === "UNDEFINED") throw new Error(`${doc.name}: no result in the SOAP answer: ${answer.slice(0, 600)}`)
  return verdict !== "FAILURE"
}

const manifest = loadManifest()
const info = JSON.parse(await request(`${REST}/info`)) as { validationTypes: Array<{ type: string; description: string }> }
const ruleSets = Object.fromEntries(
  Object.entries(RULE_SETS).map(([type, id]) => {
    const version = /release (\S+)/.exec(info.validationTypes.find((t) => t.type === type)?.description ?? "")?.[1]
    const found = manifest.ruleSets.find((r) => r.id === id && r.version === version)
    if (!found) throw new Error(`The service checks ${type} with the rules ${version ?? "of an unknown version"}, which beleglint does not have`)
    return [type, found]
  }),
) as Record<Type, RuleSet>

if (args.includes("--update-fixtures")) writeFileSync(FIXTURES, `${JSON.stringify(chooseFixtures(ruleSets), null, 2)}\n`)

let documents = [...upstreamInvoices().map((i) => document(i.name, i.bytes)), ...broken(), ...(await createdInvoices(25)).map((i) => document(i.name, i.bytes, true))]
const filter = opt("--filter")
if (filter) documents = documents.filter((d) => d.name.includes(filter))
documents = documents.slice(0, Number(opt("--limit") ?? Infinity))
if (!documents.length) throw new Error("There is nothing to compare")

const differences: string[] = []
const rejected: string[] = []
const fired = new Set<string>()
let accepted = 0
let reachedRules = 0
const batches: Document[][] = []
for (let i = 0; i < documents.length; i += 25) batches.push(documents.slice(i, i + 25))
// Few at a time: the server is a free service for everyone.
await Promise.all(
  Array.from({ length: 5 }, async () => {
    for (let batch = batches.shift(); batch; batch = batches.shift())
      for (const [i, eu] of (await theirs(batch)).entries()) {
        const doc = batch[i]!
        const own = ours(doc, ruleSets[doc.type])
        if (eu.accept) accepted++
        else if (doc.created) rejected.push(`${doc.name}: ${eu.findings.join(", ")}`)
        if (!eu.findings.includes("schema|error")) reachedRules++
        for (const f of eu.findings) fired.add(`${doc.type}:${f}`)
        if (eu.accept !== own.accept || eu.findings.join() !== own.findings.join()) differences.push(`${doc.name}: EU ${eu.accept ? "accepts" : "rejects"} [${eu.findings.join(", ")}], beleglint ${own.accept ? "accepts" : "rejects"} [${own.findings.join(", ")}]`)
      }
  }),
)

let soapCalls = 0
for (const type of Object.keys(RULE_SETS) as Type[])
  for (const wanted of [true, false]) {
    const doc = documents.find((d) => d.type === type && ours(d, ruleSets[type]).accept === wanted)
    if (!doc) continue
    soapCalls++
    if ((await soap(doc)) !== wanted) differences.push(`${doc.name}: the SOAP service ${wanted ? "rejects" : "accepts"} it, beleglint does not`)
  }

const created = documents.filter((d) => d.created).length
const summary = [
  `EU conformance testing service, rules ${[...new Set(Object.values(ruleSets).map((r) => r.version))].join(", ")}`,
  `same result: ${documents.length + soapCalls - differences.length}/${documents.length + soapCalls} (${soapCalls} of them over SOAP)`,
  `accepted by the service: ${accepted}/${documents.length}; past the XML Schema: ${reachedRules}; different rules fired: ${[...fired].filter((f) => !f.includes(":schema|")).length}`,
  `written by createInvoice and accepted by the service: ${created - rejected.length}/${created}`,
  ...differences.sort().map((d) => `- different: ${d}`),
  ...rejected.sort().map((r) => `- rejected: ${r}`),
].join("\n")
console.log(summary)
mkdirSync(RESULTS, { recursive: true })
writeFileSync(join(RESULTS, "eu.md"), `${summary}\n`)
process.exit(differences.length || rejected.length ? 1 : 0)
