// Builds the generated and mutated conformance corpora.
//
//   generated/  valid-by-construction invoices (effect/Arbitrary over the EN 16931 model),
//               serialised to UBL and CII, one per KoSIT specification identifier.
//   mutated/    coverage-guided mutants: a mutant is kept only if it makes some Schematron
//               assert hold or fail that no earlier document did (our engine as the guide).
//
// KoSIT is the oracle later (cli.ts); this step only decides which documents are worth asking.
// Deterministic for given --seed and --iterations. Mutants over MAX_BYTES are discarded (upstream
// samples with embedded attachments would otherwise dominate the corpus size). Usage:
//   node --conditions=source src/gen/build-corpus.ts [--count 60] [--iterations 20000] [--seed 1]
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import * as Arbitrary from "effect/Arbitrary"
import type { Document } from "slimdom"
import { assertKeys, kositConfigs, loadManifest, runOurs } from "../compare.ts"
import { retargetedVariants, scenarioIds, syntaxOfText, upstreamInvoices, variantLabel } from "../corpus.ts"
import { build, InvoiceSpec } from "./model.ts"
import { mutateOnce, parse, seeded, serialize, type Mutation } from "./mutate.ts"
import { toCii } from "./cii.ts"
import { toUbl } from "./ubl.ts"

const args = process.argv.slice(2)
const opt = (name: string, def: number) => {
  const i = args.indexOf(name)
  return i >= 0 ? Number(args[i + 1]) : def
}
const COUNT = opt("--count", 60)
const ITERATIONS = opt("--iterations", 20_000)
const MAX_BYTES = 48_000
const SEED = opt("--seed", 1)

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..")
const manifest = loadManifest()
const config = kositConfigs(manifest)[0]!
const enc = new TextEncoder()
const dec = new TextDecoder()

// --- generated ---------------------------------------------------------------------------------
const specs = await Effect.runPromise(Arbitrary.sampleEffect(Arbitrary.schema(InvoiceSpec), { count: COUNT, seed: SEED }))
const ids = scenarioIds(manifest.ruleSets)
const generated: Array<{ name: string; xml: string }> = []
specs.forEach((spec, i) => {
  for (const [syn, to] of [["ubl", toUbl], ["cii", toCii]] as const) {
    const choices = [...(ids.get(syn) ?? [])].sort()
    const specId = choices[i % choices.length]!
    const inv = build(spec, specId)
    generated.push({ name: `g${String(i).padStart(4, "0")}-${variantLabel(specId)}.${syn}.xml`, xml: to(inv) })
  }
})
const genDir = join(ROOT, "generated")
rmSync(genDir, { recursive: true, force: true })
mkdirSync(genDir, { recursive: true })
for (const g of generated) writeFileSync(join(genDir, g.name), g.xml)
writeFileSync(join(genDir, "index.json"), JSON.stringify(generated.map((g) => g.name), null, 1) + "\n")
console.log(`generated: ${generated.length} documents`)

// --- coverage-guided mutation ------------------------------------------------------------------
const allAsserts = assertKeys(manifest, config)

const seen = new Set<string>() // "<key>|pass" / "<key>|fail"
const novelty = (xml: string) => {
  const coverage = new Map<string, { pass: number; fail: number }>()
  const r = runOurs(enc.encode(xml), config, manifest, { coverage })
  const fresh: string[] = []
  for (const [k, c] of coverage) {
    if (c.pass && !seen.has(`${k}|pass`)) fresh.push(`${k}|pass`)
    if (c.fail && !seen.has(`${k}|fail`)) fresh.push(`${k}|fail`)
  }
  return { fresh, schematronRan: r.schematron.some(Boolean) }
}

interface PoolItem {
  readonly name: string
  readonly xml: string
  readonly syntax: "ubl" | "cii"
}
const upstreamItems = upstreamInvoices()
const upstream: PoolItem[] = [...upstreamItems, ...retargetedVariants(upstreamItems, manifest.ruleSets)].flatMap((u) => {
  const xml = dec.decode(u.bytes)
  const syntax = syntaxOfText(xml)
  return syntax ? [{ name: u.name, xml, syntax }] : []
})
const pool: PoolItem[] = [...generated.map((g) => ({ name: `generated/${g.name}`, xml: g.xml, syntax: syntaxOfText(g.xml)! })), ...upstream]
for (const p of pool) for (const f of novelty(p.xml).fresh) seen.add(f)
const reachOf = () => [...allAsserts].filter((k) => seen.has(`${k}|pass`) && seen.has(`${k}|fail`)).length
console.log(`baseline (generated + upstream): ${reachOf()}/${allAsserts.size} asserts held and failed`)

const donors = new Map<string, Document[]>()
for (const p of pool) {
  const root = /<(?:\w+:)?(Invoice|CreditNote|CrossIndustryInvoice)\b/.exec(p.xml)?.[1] ?? "?"
  donors.set(root, [...(donors.get(root) ?? []), parse(p.xml)])
}

const rnd = seeded(SEED)
const kept: Array<{ name: string; parent: string; mutations: Mutation[]; fresh: string[] }> = []
const mutDir = join(ROOT, "mutated")
rmSync(mutDir, { recursive: true, force: true })
mkdirSync(mutDir, { recursive: true })
const parents = () => pool.filter((p) => p.xml.length <= MAX_BYTES)
let small = parents()
let iterations = 0
while (iterations < ITERATIONS) {
  iterations++
  // Prefer recent finds: they sit closest to unexplored rules.
  const parent = rnd() < 0.5 && kept.length ? pool[pool.length - 1 - Math.floor(rnd() * Math.min(kept.length, 50))]! : small[Math.floor(rnd() * small.length)]!
  const doc = parse(parent.xml)
  const root = doc.documentElement!.localName
  const mutations: Mutation[] = []
  const n = 1 + Math.floor(rnd() * 3)
  for (let i = 0; i < n; i++) {
    const m = mutateOnce(doc, rnd, donors.get(root) ?? [])
    if (m) mutations.push(m)
  }
  if (!mutations.length) continue
  const xml = serialize(doc)
  if (xml.length > MAX_BYTES) continue
  let res
  try {
    res = novelty(xml)
  } catch {
    continue
  }
  if (!res.schematronRan || !res.fresh.length) continue
  for (const f of res.fresh) seen.add(f)
  const name = `m${String(kept.length).padStart(5, "0")}.${parent.syntax}.xml`
  writeFileSync(join(mutDir, name), xml)
  kept.push({ name, parent: parent.name, mutations, fresh: res.fresh })
  pool.push({ name: `mutated/${name}`, xml, syntax: parent.syntax })
  small = parents()
  if (kept.length % 25 === 0) console.log(`  ${iterations} iterations, ${kept.length} kept, reach ${reachOf()}/${allAsserts.size}`)
}
writeFileSync(join(mutDir, "index.json"), JSON.stringify(kept.map((k) => k.name), null, 1) + "\n")
writeFileSync(join(mutDir, "lineage.json"), JSON.stringify(kept, null, 1) + "\n")
const neverFailed = [...allAsserts].filter((k) => !seen.has(`${k}|fail`)).sort()
const neverHeld = [...allAsserts].filter((k) => !seen.has(`${k}|pass`)).sort()
console.log(`mutated: ${kept.length} kept of ${iterations} iterations`)
console.log(`reach (our engine): ${reachOf()}/${allAsserts.size}; never failed ${neverFailed.length}, never held ${neverHeld.length}`)
writeFileSync(join(mutDir, "unreached.json"), JSON.stringify({ neverFailed, neverHeld }, null, 1) + "\n")
