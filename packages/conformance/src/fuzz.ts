// Property: for every generated (optionally mutated) invoice, beleglint and KoSIT agree.
//
// The input is (InvoiceSpec, syntax, specification id, mutation seeds). Each mutation seed drives
// one mutateOnce call, so shrinking the seed list removes mutations and shrinking the spec
// simplifies the invoice. On a counterexample, results/fuzz-issue.md holds the shrunk invoice, the
// difference and a replay token; the process exits 1.
//
//   node --conditions=source src/fuzz.ts [--seed 202650] [--iterations 2000] [--port 8200]
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Effect, Schema } from "effect"
import * as Arbitrary from "effect/Arbitrary"
import { describe, diff, kositConfigs, isEmpty, loadManifest, runOurs, type Diff } from "./compare.ts"
import { scenarioIds, upstreamInvoices } from "./corpus.ts"
import { kositConfigDir, startDaemon, KOSIT_VALIDATOR, CACHE } from "./kosit.ts"
import { build, InvoiceSpec } from "./gen/model.ts"
import { mutateOnce, parse, seeded, serialize } from "./gen/mutate.ts"
import { toCii } from "./gen/cii.ts"
import { toUbl } from "./gen/ubl.ts"

const args = process.argv.slice(2)
const opt = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const SEED = opt("--seed") ?? "1"
const RUNS = Number(opt("--iterations") ?? 2000)
const PORT = Number(opt("--port") ?? 8200)
const RESULTS = join(CACHE, "../results")

const manifest = loadManifest()
const config = kositConfigs(manifest)[0]!
const tag = manifest.sources.find((s) => s.repo === "itplr-kosit/validator-configuration-xrechnung" && s.version === config)!.tag
const ids = scenarioIds(manifest.ruleSets)
const enc = new TextEncoder()
const dec = new TextDecoder()

// Donor documents for grafting, by root element name.
const donors = new Map<string, ReturnType<typeof parse>[]>()
for (const u of upstreamInvoices()) {
  const xml = dec.decode(u.bytes)
  if (xml.length > 48_000) continue
  const root = /<(?:\w+:)?(Invoice|CreditNote|CrossIndustryInvoice)\b/.exec(xml)?.[1]
  if (root) donors.set(root, [...(donors.get(root) ?? []), parse(xml)])
}

const Input = Schema.Struct({
  spec: InvoiceSpec,
  syntax: Schema.Literals(["ubl", "cii"]),
  specIdPick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
  mutations: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 ** 31 - 1 }))).check(Schema.isMaxLength(4)),
})
type Input = typeof Input.Type

export const render = (input: Input): string => {
  const choices = [...(ids.get(input.syntax) ?? [])].sort()
  const inv = build(input.spec, choices[input.specIdPick % choices.length]!)
  const xml = input.syntax === "ubl" ? toUbl(inv) : toCii(inv)
  if (!input.mutations.length) return xml
  const doc = parse(xml)
  const pool = donors.get(doc.documentElement!.localName) ?? []
  for (const m of input.mutations) mutateOnce(doc, seeded(m), pool)
  return serialize(doc)
}

const program = Effect.gen(function* () {
  const daemon = yield* Effect.acquireRelease(
    Effect.promise(async () => startDaemon(await kositConfigDir(tag), PORT)),
    (d) => Effect.sync(() => d.stop()),
  )
  let lastDiff: Diff | undefined
  const property = (input: Input) =>
    Effect.promise(async () => {
      const xml = enc.encode(render(input))
      const d = diff(await daemon.validate(xml), runOurs(xml, config, manifest))
      if (!isEmpty(d)) lastDiff = d
      return isEmpty(d)
    })
  const result = yield* Arbitrary.checkEffect(Arbitrary.schema(Input), property, { runs: RUNS, seed: SEED, concurrency: 8, maxShrinks: 500 })
  yield* Effect.log(`fuzz: ${result._tag} (seed ${SEED}, ${RUNS} runs, KoSIT ${KOSIT_VALIDATOR.tag}, config ${config})`)
  if (result._tag !== "Falsified") return result._tag === "Passed"
  // Re-run the shrunk input to report its own difference.
  const xml = render(result.shrunkInput)
  yield* property(result.shrunkInput)
  mkdirSync(RESULTS, { recursive: true })
  writeFileSync(join(RESULTS, "fuzz-counterexample.xml"), xml)
  writeFileSync(
    join(RESULTS, "fuzz-issue.md"),
    [
      `beleglint and KoSIT ${KOSIT_VALIDATOR.tag} (config ${config}) disagree on a generated invoice.`,
      ``,
      `- seed: \`${SEED}\`, runs until failure: ${result.runs}, shrinks: ${result.shrinks}`,
      `- replay: \`${result.replay}\``,
      `- difference: ${lastDiff ? describe(lastDiff) : "(not reproduced on re-run — flaky?)"}`,
      ``,
      `Reproduce: \`node --conditions=source src/fuzz.ts --seed ${SEED} --iterations ${RUNS}\` in packages/conformance.`,
      ``,
      `<details><summary>Shrunk invoice</summary>`,
      ``,
      "```xml",
      xml.length > 60_000 ? xml.slice(0, 60_000) + "\n<!-- truncated -->" : xml,
      "```",
      `</details>`,
    ].join("\n"),
  )
  return false
})

const ok = await Effect.runPromise(Effect.scoped(program))
process.exit(ok ? 0 : 1)
