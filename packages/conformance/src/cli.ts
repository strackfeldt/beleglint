// Conformance harness, with gates: beleglint vs. the KoSIT validator on the whole corpus, and for the
// ZUGFeRD profiles, which KoSIT does not cover, vs. the publisher's own compiled rules (zugferd.ts).
//
//   node --conditions=source src/cli.ts [--no-calibration] [--no-shrink] [--limit N] [--filter substr] [--part 1/4] [--unusual N|all]
//
// --unusual: how many unusual values each place of an invoice gets by turns (gen/unusual.ts), or all there are.
// --part: only a quarter of the documents, chosen by their names. Parts can run side by side, each with a KOSIT_BASE_PORT and --results of its own.
//
// Gates (exit code 1 if any fails):
//   parity       0 differences (scenario, XSD validity, findings per step, rule and level, accept/reject)
//   reach        every assert of every KoSIT-comparable rule set both held and failed at least once
//                (minus documented exceptions in reach-exceptions.json and known gaps in
//                reach-baseline.json; the baseline is a ratchet: new gaps fail, closed gaps are
//                reported so the baseline can shrink, and asserts that are gone fail. --update-reach-baseline rewrites it.)
//   coverage     what the invoices with odd XML are made from is accepted, each group of gates.ts is there and
//                reaches the rules in the reference, which accepts official samples of each kind
//   selection    with all rule sets together, beleglint chooses the one of KoSIT, or else that of the publisher,
//                if the whole identifier of the document names it (selection.ts)
//   created      KoSIT accepts every invoice written by createInvoice
//   calibration  each deliberately broken engine variant produces at least one difference
//   zugferd      parity, reach and calibration for the ZUGFeRD profiles, with a corpus and a
//                reach-baseline-zugferd.json of their own
//
// Writes results/conformance.json and results/conformance.md (PR comment).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import { parseXmlDocument, serializeToWellFormedString, type Element } from "slimdom"
import type { RunHooks } from "beleglint/effect"
import type { Manifest } from "beleglint"
import { CORPUS_DIR, createdInvoices, manyOfAKind, manyRates, retargetedVariants, scenarioIdsByRoot, syntaxOfText, upstreamInvoices, type CorpusItem } from "./corpus.ts"
import { cdataVariants, malformedVariants, nationalVariants } from "./gen/malformed.ts"
import { unusualVariants } from "./gen/unusual.ts"
import { assertUnique, isEqual, isReached, KOSIT_GROUPS, missingGroups, partOf, reachOf, ZUGFERD_GROUPS, type Baseline, type Coverage, type Group, type Unreachable } from "./gates.ts"
import { zugferdCases } from "./gen/zugferd-cases.ts"
import { identifierVariants } from "./gen/identifiers.ts"
import { identifiersWithRules, selectionDifferences } from "./selection.ts"
import { assertKeys, compiled, describe, kositConfigs, diff, isEmpty, loadManifest, runOurs, type Diff } from "./compare.ts"
import { KOSIT_VALIDATOR, kositConfigDir, startDaemon, type Daemon, type KositResult } from "./kosit.ts"
import { profileOf, SCENARIOS, smallestSample, unreachableAsserts, ZUGFERD, zugferdConfigDir, zugferdCorpus, zugferdUnusual } from "./zugferd.ts"

const HERE = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const flag = (name: string) => args.includes(name)
const opt = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const RESULTS = resolve(HERE, "..", opt("--results") ?? "results")
/** Whether only some documents are compared, so that some groups are missing on purpose. */
const isPartial = ["--filter", "--limit", "--part"].some(flag)

type Fault = NonNullable<RunHooks["fault"]>
const FAULTS: Fault[] = ["every-rule-matches", "first-node-only", "float-decimals", "warnings-as-errors"]

const textOf = (bytes: Uint8Array) => new TextDecoder(bytes[0] === 0xff || bytes[1] === 0 ? "utf-16le" : bytes[0] === 0xfe || bytes[0] === 0 ? "utf-16be" : "utf-8").decode(bytes)

const extraCorpus = (dir: string, origin: CorpusItem["origin"]): CorpusItem[] => {
  const p = join(CORPUS_DIR, "..", dir)
  if (!existsSync(p)) return []
  const index = JSON.parse(readFileSync(join(p, "index.json"), "utf8")) as string[]
  return index.map((f) => ({ name: `${dir}/${f}`, origin, bytes: readFileSync(join(p, f)) }))
}

interface Pair {
  readonly item: CorpusItem
  readonly cfg: string
  readonly key: string
}

/** Every document with every configuration: what the reference reports, and where beleglint differs. */
const compareAll = (pairs: ReadonlyArray<Pair>, daemons: ReadonlyMap<string, Daemon>, manifest: Manifest, reference: string, expectedGroups: ReadonlyArray<string>, kindOf: (text: string) => string | undefined = syntaxOfText) =>
  Effect.gen(function* () {
    // Reference results are kept for the calibration.
    assertUnique(pairs.map(({ key }) => key))
    const t0 = Date.now()
    const expected = new Map<string, KositResult>()
    yield* Effect.forEach(pairs, ({ item, cfg, key }) => Effect.promise(() => daemons.get(cfg)!.validate(item.bytes)).pipe(Effect.map((r) => expected.set(key, r))), { concurrency: 8, discard: true })
    yield* Effect.log(`${reference}: ${pairs.length} validations in ${((Date.now() - t0) / 1000).toFixed(0)} s`)

    // How far each group gets. That both sides agree says nothing about steps that neither of them ran.
    const groups: Record<string, Group> = {}
    for (const { item, key } of pairs) {
      const r = expected.get(key)!
      const g = (groups[`${item.origin} ${kindOf(textOf(item.bytes)) ?? "other"}`] ??= { documents: 0, schema: 0, rules: 0, accepted: 0 })
      g.documents++
      if (r.steps.has("val-xsd")) g.schema++
      if (r.steps.has("val-sch.1")) g.rules++
      if (r.accept) g.accepted++
    }
    for (const [name, g] of Object.entries(groups)) yield* Effect.log(`${reference}, ${name}: ${g.documents} documents, ${g.schema} reached the schema, ${g.rules} the rules, ${g.accepted} accepted`)
    const badSeeds = pairs.filter(({ item, key }) => /\/as-it-is/.test(item.name) && !(expected.get(key)!.accept && expected.get(key)!.steps.has("val-sch.1"))).map(({ key }) => key)
    const missing = isPartial ? [] : missingGroups(groups, expectedGroups)
    const isCovered = badSeeds.length + missing.length === 0
    if (!isCovered) yield* Effect.log(`coverage: not accepted: ${badSeeds.join(", ") || "none"}; groups: ${missing.join("; ") || "as expected"}`)

    // beleglint, with coverage.
    const coverage = new Map<string, { pass: number; fail: number }>()
    const t1 = Date.now()
    const diffs: Array<{ name: string; config: string; origin: string; diff: Diff }> = []
    for (const { item, cfg, key } of pairs) {
      const d = diff(expected.get(key)!, runOurs(item.bytes, cfg, manifest, { coverage }))
      if (!isEmpty(d)) diffs.push({ name: item.name, config: cfg, origin: item.origin, diff: d })
    }
    const oursMs = Date.now() - t1
    const comparisons = pairs.length
    const matchRate = comparisons ? (comparisons - diffs.length) / comparisons : 0
    yield* Effect.log(comparisons ? `parity with ${reference}: ${comparisons - diffs.length}/${comparisons} (${(matchRate * 100).toFixed(2)} %), beleglint ${oursMs} ms total` : `parity with ${reference}: nothing was compared`)

    // Calibration: deliberately broken engines must be caught.
    const calibration: Array<{ fault: string; detectedIn: number }> = []
    if (!flag("--no-calibration")) {
      // Only documents that match with the real engine count as detections.
      const differs = new Set(diffs.map((d) => `${d.config}|${d.name}`))
      for (const fault of FAULTS) {
        let detectedIn = 0
        for (const { item, cfg, key } of pairs) if (!differs.has(key) && !isEmpty(diff(expected.get(key)!, runOurs(item.bytes, cfg, manifest, { fault })))) detectedIn++
        calibration.push({ fault, detectedIn })
        yield* Effect.log(`calibration ${fault}: detected in ${detectedIn} documents`)
      }
    }
    return { expected, coverage, diffs, comparisons, matchRate, calibration, groups, isCovered }
  })

/** Compares with the baseline of an earlier run, or writes it. */
const reach = (asserts: ReadonlySet<string>, coverage: Coverage, exceptions: Readonly<Record<string, string>>, file: string, unreachable?: Unreachable) =>
  Effect.gen(function* () {
    const path = join(HERE, "..", file)
    const none = { asserts: 0, neverFailed: [], neverHeld: [] }
    if (flag("--update-reach-baseline")) {
      const { neverFailed, neverHeld } = reachOf(asserts, coverage, exceptions, none, unreachable)
      writeFileSync(path, JSON.stringify({ asserts: asserts.size, neverFailed, neverHeld }, null, 2) + "\n")
    }
    const r = reachOf(asserts, coverage, exceptions, existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Baseline) : none, unreachable)
    const impossible = unreachable ? ` (${r.cannotFail} cannot fail and ${r.cannotHold} cannot hold, because of the schema)` : ""
    yield* Effect.log(`reach: ${r.reached}/${asserts.size} asserts both held and failed, ${r.failed} failed${impossible}; of the others, never failed: ${r.neverFailed.length}, never held: ${r.neverHeld.length}`)
    if (r.happened.length) yield* Effect.log(`reach: impossible according to impossible.ts, and yet: ${r.happened.join(", ")}`)
    if (r.newGaps.length) yield* Effect.log(`reach: ${r.newGaps.length} new gaps not in ${file}: ${r.newGaps.join(", ")}`)
    if (r.gone.length + r.fewer) yield* Effect.log(`reach: there are ${r.fewer} asserts fewer than before; gone from ${file}: ${r.gone.join(", ") || "none"}`)
    if (r.closedGaps.length) yield* Effect.log(`reach: ${r.closedGaps.length} baseline gaps are now covered; run with --update-reach-baseline to shrink the baseline`)
    return r
  })

const program = Effect.gen(function* () {
  const manifest = loadManifest()
  const configs = kositConfigs(manifest)
  const tagOf = (cfg: string) => manifest.sources.find((s) => s.repo === "itplr-kosit/validator-configuration-xrechnung" && s.version === cfg)!.tag

  const base = upstreamInvoices()
  // Accepted by KoSIT, so that what is made of them gets as far as the rules. The gate "coverage" checks that.
  const seed = (name: string) => new TextDecoder().decode(base.find((i) => i.name === name)!.bytes)
  const [ubl, cii] = [seed("en16931/test/testfiles/ubl-tc434-test-1.xml"), seed("xrechnung-testsuite/standard/01.01a-INVOICE_uncefact.xml")]
  const creditNote = seed("en16931/ubl/examples/ubl-tc434-creditnote1.xml")
  const turns = opt("--unusual") === "all" ? Infinity : Number(opt("--unusual") ?? 3)
  if (!(turns >= 1)) return yield* Effect.die("--unusual expects a number or \"all\"")
  const seeds: Readonly<Record<string, string>> = { "ubl-invoice": ubl, "ubl-creditnote": creditNote, cii }
  const identifiers = identifierVariants(identifiersWithRules(manifest), (root, id) => smallestSample(id) ?? seeds[root]!)
  const many = yield* Effect.promise(manyRates)
  let corpus: CorpusItem[] = [...base, ...retargetedVariants(base, manifest.ruleSets), ...extraCorpus("generated", "generated"), ...extraCorpus("mutated", "mutated"), ...extraCorpus("targeted", "targeted"), ...malformedVariants(ubl), ...cdataVariants(ubl, cii), ...nationalVariants(ubl, cii), ...identifiers, ...unusualVariants(base, scenarioIdsByRoot(manifest.ruleSets), turns), ...many, ...(yield* Effect.promise(manyOfAKind)), ...(yield* Effect.promise(() => createdInvoices(75)))]
  const filter = opt("--filter")
  if (filter) corpus = corpus.filter((c) => c.name.includes(filter))
  const limit = opt("--limit")
  if (limit) corpus = corpus.slice(0, Number(limit))
  corpus = partOf(corpus, opt("--part"))
  yield* Effect.log(`corpus: ${corpus.length} documents (${base.length} upstream); configs: ${configs.join(", ")}`)

  // One KoSIT daemon per configuration, stopped when the program ends.
  const daemons = new Map<string, Daemon>()
  for (const [i, cfg] of configs.entries()) {
    const dir = yield* Effect.promise(() => kositConfigDir(tagOf(cfg)))
    const d = yield* Effect.acquireRelease(
      Effect.promise(() => startDaemon(dir, Number(process.env.KOSIT_BASE_PORT ?? 8100) + i)),
      (d) => Effect.sync(() => d.stop()),
    )
    daemons.set(cfg, d)
  }

  // The ZUGFeRD profiles, with the publisher's rules in the place of a KoSIT configuration.
  const zfConfig = ZUGFERD
  let zfCorpus = [...zugferdCorpus([...base, ...many]), ...extraCorpus("mutated-zugferd", "mutated")]
  const zfCases = zugferdCases(zfCorpus)
  const zfIdentifiers = identifiers.filter((i) => i.name.startsWith("identifiers/cii/"))
  zfCorpus.push(...zugferdUnusual(zfCorpus.filter((i) => i.origin !== "retargeted"), turns), ...zfIdentifiers, ...zfCases)
  if (filter) zfCorpus = zfCorpus.filter((c) => c.name.includes(filter))
  if (limit) zfCorpus = zfCorpus.slice(0, Number(limit))
  zfCorpus = partOf(zfCorpus, opt("--part"))
  const zfDir = yield* Effect.promise(() => zugferdConfigDir())
  const zfDaemon = yield* Effect.acquireRelease(
    Effect.promise(() => startDaemon(zfDir, Number(process.env.KOSIT_BASE_PORT ?? 8100) + configs.length, SCENARIOS)),
    (d) => Effect.sync(() => d.stop()),
  )
  daemons.set(zfConfig, zfDaemon)

  const pairs: Pair[] = corpus.flatMap((item) => configs.map((cfg) => ({ item, cfg, key: `${cfg}|${item.name}` })))
  const { expected: kosit, coverage, diffs, comparisons, matchRate, calibration, groups, isCovered } = yield* compareAll(pairs, daemons, manifest, "KoSIT", KOSIT_GROUPS)
  const zf = yield* compareAll(zfCorpus.map((item) => ({ item, cfg: zfConfig, key: `${zfConfig}|${item.name}` })), daemons, manifest, "ZUGFeRD as published", ZUGFERD_GROUPS, profileOf)

  // Which rule set beleglint chooses from all of them, which neither comparison above looks at.
  const selection = yield* Effect.promise(() => selectionDifferences(manifest, pairs.filter(({ cfg }) => cfg === configs[0]).map(({ item, key }) => ({ item, kosit: kosit.get(key)! })), zfCorpus.map((item) => ({ item, published: zf.expected.get(`${zfConfig}|${item.name}`)! }))))
  yield* Effect.log(`selection: ${selection.compared - selection.differences.length}/${selection.compared} as expected; ${selection.stricter} that KoSIT takes for another specification are left to the publisher's rules or to none; ${selection.skipped} left out, because only one of the references was asked${selection.differences.length ? `; differences: ${selection.differences.slice(0, 20).join("; ")}` : ""}`)

  // Parity only says that both agree. Invoices from createInvoice must also be accepted.
  const created = pairs.filter(({ item }) => item.origin === "created")
  const createdRejected = created.filter(({ key }) => !kosit.get(key)!.accept).map(({ key }) => key)
  yield* Effect.log(`created: KoSIT accepts ${created.length - createdRejected.length}/${created.length}${createdRejected.length ? `; rejected: ${createdRejected.slice(0, 20).join(", ")}` : ""}`)

  // Reach: every assert of every comparable rule set held and failed at least once.
  const exceptions = existsSync(join(HERE, "../reach-exceptions.json"))
    ? (JSON.parse(readFileSync(join(HERE, "../reach-exceptions.json"), "utf8")) as Record<string, string>)
    : {}
  const allAsserts = assertKeys(manifest, configs[0]!)
  const kositReach = yield* reach(allAsserts, coverage, exceptions, "reach-baseline.json")
  const { neverFailed, neverHeld, reached } = kositReach
  const zfAsserts = assertKeys(manifest, zfConfig)
  const zfReach = yield* reach(zfAsserts, zf.coverage, {}, "reach-baseline-zugferd.json", unreachableAsserts(manifest))

  // Shrink a few mismatches to minimal failing invoices (greedy element removal, KoSIT as oracle).
  const shrunk: Array<{ name: string; config: string; xml: string; diff: string }> = []
  if (!flag("--no-shrink"))
    for (const m of [...diffs.slice(0, 5), ...zf.diffs.slice(0, 5)]) {
      const item = [...corpus, ...zfCorpus].find((c) => c.name === m.name)!
      const xml = yield* Effect.promise(() => shrink(item.bytes, m.config, daemons.get(m.config)!, manifest))
      shrunk.push({ name: m.name, config: m.config, xml, diff: describe(m.diff) })
    }

  const gates = {
    compared: comparisons + zf.comparisons > 0,
    parity: isEqual(comparisons, diffs.length, isPartial),
    created: createdRejected.length === 0,
    coverage: isCovered && zf.isCovered,
    selection: isEqual(selection.compared, selection.differences.length, isPartial),
    reach: isReached(kositReach, allAsserts.size),
    calibration: calibration.every((c) => c.detectedIn > 0),
    zugferdParity: isEqual(zf.comparisons, zf.diffs.length, isPartial),
    zugferdReach: isReached(zfReach, zfAsserts.size),
    zugferdCalibration: zf.calibration.every((c) => c.detectedIn > 0),
  }
  const generatedAt = new Date().toISOString()
  mkdirSync(RESULTS, { recursive: true })
  const result = {
    generatedAt,
    kositValidator: KOSIT_VALIDATOR.tag,
    configs,
    corpus: { documents: corpus.length, upstream: base.length, byOrigin: countBy(corpus, (c) => c.origin) },
    comparisons,
    groups,
    matchRate,
    diffs: diffs.map((d) => ({ ...d, text: describe(d.diff) })),
    reach: { asserts: allAsserts.size, reached, neverFailed, neverHeld, exceptions: Object.keys(exceptions).length },
    created: { documents: created.length, rejected: createdRejected },
    calibration,
    selection,
    zugferd: {
      config: zfConfig,
      corpus: { documents: zfCorpus.length, byOrigin: countBy(zfCorpus, (c) => c.origin) },
      comparisons: zf.comparisons,
      groups: zf.groups,
      accepted: [...zf.expected.values()].filter((r) => r.accept).length,
      schematronRan: [...zf.expected.values()].filter((r) => r.steps.has("val-sch.1")).length,
      diffs: zf.diffs.map((d) => ({ ...d, text: describe(d.diff) })),
      reach: { asserts: zfAsserts.size, reached: zfReach.reached, failed: zfReach.failed, cannotFail: zfReach.cannotFail, cannotHold: zfReach.cannotHold, neverFailed: zfReach.neverFailed, neverHeld: zfReach.neverHeld },
      calibration: zf.calibration,
    },
    gates,
    shrunk,
  }
  writeFileSync(join(RESULTS, "conformance.json"), JSON.stringify(result, null, 2))
  writeFileSync(join(RESULTS, "conformance.md"), markdown(result))
  yield* Effect.log(`gates: ${JSON.stringify(gates)}`)
  return gates
})

const countBy = <T>(xs: T[], f: (x: T) => string) => xs.reduce<Record<string, number>>((m, x) => ((m[f(x)] = (m[f(x)] ?? 0) + 1), m), {})

/** Greedy: remove elements (deepest first) while KoSIT and beleglint still disagree. Bounded. */
const shrink = async (bytes: Uint8Array, cfg: string, daemon: Daemon, manifest: ReturnType<typeof loadManifest>): Promise<string> => {
  const enc = new TextEncoder()
  const differs = async (xml: string) => {
    const b = enc.encode(xml)
    return !isEmpty(diff(await daemon.validate(b), runOurs(b, cfg, manifest)))
  }
  let doc = parseXmlDocument(new TextDecoder().decode(bytes))
  let calls = 0
  let changed = true
  while (changed && calls < 400) {
    changed = false
    const elements: Element[] = []
    const walk = (e: Element) => {
      for (const c of e.children) walk(c)
      if (e !== doc.documentElement) elements.push(e)
    }
    walk(doc.documentElement!)
    for (const el of elements) {
      if (calls >= 400) break
      const parent = el.parentNode!
      const next = el.nextSibling
      parent.removeChild(el)
      calls++
      if (await differs(serializeToWellFormedString(doc))) {
        changed = true
        break
      }
      parent.insertBefore(el, next)
    }
    doc = parseXmlDocument(serializeToWellFormedString(doc))
  }
  return serializeToWellFormedString(doc)
}

const markdown = (r: {
  generatedAt: string
  configs: string[]
  corpus: { documents: number; upstream: number }
  comparisons: number
  groups: Record<string, Group>
  matchRate: number
  diffs: Array<{ name: string; config: string; text: string }>
  reach: { asserts: number; reached: number; neverFailed: string[]; neverHeld: string[] }
  created: { documents: number; rejected: string[] }
  calibration: Array<{ fault: string; detectedIn: number }>
  selection: { compared: number; differences: string[] }
  zugferd: {
    config: string
    comparisons: number
    groups: Record<string, Group>
    diffs: Array<{ name: string; config: string; text: string }>
    reach: { asserts: number; failed: number; cannotFail: number; neverFailed: string[]; neverHeld: string[] }
    calibration: Array<{ fault: string; detectedIn: number }>
  }
  gates: Record<string, boolean>
  shrunk: Array<{ name: string; config: string; xml: string; diff: string }>
}) => {
  const ok = (b: boolean) => (b ? "✅" : "❌")
  return [
    `## Conformance vs. KoSIT validator`,
    ``,
    `| Gate | Result |`,
    `|---|---|`,
    `| Parity | ${ok(r.gates.parity!)} ${r.comparisons - r.diffs.length}/${r.comparisons} comparisons match (${(r.matchRate * 100).toFixed(2)} %) |`,
    `| Created | ${ok(r.gates.created!)} KoSIT accepts ${r.created.documents - r.created.rejected.length}/${r.created.documents} invoices written by createInvoice${r.created.rejected.length ? `; rejected: ${r.created.rejected.slice(0, 20).join(", ")}` : ""} |`,
    `| Reach | ${ok(r.gates.reach!)} ${r.reach.reached}/${r.reach.asserts} asserts held and failed; never failed: ${r.reach.neverFailed.length}, never held: ${r.reach.neverHeld.length} |`,
    `| Selection from all rule sets | ${ok(r.gates.selection!)} ${r.selection.compared - r.selection.differences.length}/${r.selection.compared} documents as expected${r.selection.differences.length ? `; not: ${r.selection.differences.slice(0, 20).join("; ")}` : ""} |`,
    `| Calibration | ${ok(r.gates.calibration!)} ${r.calibration.map((c) => `${c.fault}: ${c.detectedIn}`).join(", ") || "skipped"} |`,
    ``,
    `KoSIT configurations: ${r.configs.join(", ")}. Corpus: ${r.corpus.documents} documents (${r.corpus.upstream} upstream, rest retargeted/generated/mutated/unusual values/created).`,
    ``,
    `<details><summary>How far each group gets in the reference ${ok(r.gates.coverage!)}</summary>`,
    ``,
    `| Group | Documents | Reached the schema | Reached the rules | Accepted |`,
    `|---|---|---|---|---|`,
    ...[...Object.entries(r.groups), ...Object.entries(r.zugferd.groups).map(([name, g]) => [`ZUGFeRD, ${name}`, g] as const)].map(([name, g]) => `| ${name} | ${g.documents} | ${g.schema} | ${g.rules} | ${g.accepted} |`),
    `</details>`,
    ``,
    `### ZUGFeRD profiles vs. the publisher's compiled rules (${r.zugferd.config}, Saxon)`,
    ``,
    `KoSIT has no rules for these profiles.`,
    ``,
    `| Gate | Result |`,
    `|---|---|`,
    `| Parity | ${ok(r.gates.zugferdParity!)} ${r.zugferd.comparisons - r.zugferd.diffs.length}/${r.zugferd.comparisons} documents match |`,
    `| Reach | ${ok(r.gates.zugferdReach!)} ${r.zugferd.reach.failed} of ${r.zugferd.reach.asserts} asserts failed at least once, ${r.zugferd.reach.cannotFail} cannot in an invoice that is valid against the schema; not tested: ${r.zugferd.reach.neverFailed.length} never failed, ${r.zugferd.reach.neverHeld.length} never held |`,
    `| Calibration | ${ok(r.gates.zugferdCalibration!)} ${r.zugferd.calibration.map((c) => `${c.fault}: ${c.detectedIn}`).join(", ") || "skipped"} |`,
    ``,
    ...(r.diffs.length + r.zugferd.diffs.length
      ? [`### Differences (first 50)`, ``, ...[...r.diffs, ...r.zugferd.diffs].slice(0, 50).map((d) => `- \`${d.name}\` (config ${d.config}): ${d.text}`), ``]
      : []),
    ...(r.shrunk.length
      ? [`### Minimal failing invoices`, ``, ...r.shrunk.flatMap((s) => [`<details><summary>${s.name} — ${s.diff}</summary>`, ``, "```xml", s.xml, "```", `</details>`, ``])]
      : []),
    ...(r.reach.neverFailed.length ? [`<details><summary>Asserts never failed (${r.reach.neverFailed.length})</summary>`, ``, r.reach.neverFailed.join(", "), `</details>`, ``] : []),
    ...(r.reach.neverHeld.length ? [`<details><summary>Asserts never held (${r.reach.neverHeld.length})</summary>`, ``, r.reach.neverHeld.join(", "), `</details>`, ``] : []),
    `_Generated ${r.generatedAt}_`,
  ].join("\n")
}

const gates = await Effect.runPromise(Effect.scoped(program))
process.exit(Object.values(gates).every(Boolean) || flag("--report-only") ? 0 : 1)
