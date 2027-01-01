// Comparing many documents with a reference, for cli.ts (KoSIT, ZUGFeRD) and peppol.ts.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import type { RunHooks } from "../../core/src/internals.ts"
import type { Manifest } from "beleglint"
import { diff, isEmpty, runOurs, type Diff } from "./compare.ts"
import { syntaxOfText, type CorpusItem } from "./corpus.ts"
import { assertUnique, missingGroups, reachOf, type Baseline, type Coverage, type Group, type Unreachable } from "./gates.ts"
import type { Daemon, KositResult } from "./kosit.ts"

const HERE = dirname(fileURLToPath(import.meta.url))
export const flag = (name: string) => process.argv.slice(2).includes(name)
/** Whether only some documents are compared, so that some groups are missing on purpose. */
export const isPartial = ["--filter", "--limit", "--part"].some(flag)

type Fault = NonNullable<RunHooks["fault"]>
const FAULTS: Fault[] = ["every-rule-matches", "first-node-only", "float-decimals", "warnings-as-errors"]

const textOf = (bytes: Uint8Array) => new TextDecoder(bytes[0] === 0xff || bytes[1] === 0 ? "utf-16le" : bytes[0] === 0xfe || bytes[0] === 0 ? "utf-16be" : "utf-8").decode(bytes)

export interface Pair {
  readonly item: CorpusItem
  readonly cfg: string
  readonly key: string
}

/** Every document with every configuration: what the reference reports, and where beleglint differs. */
export const compareAll = (pairs: ReadonlyArray<Pair>, daemons: ReadonlyMap<string, Daemon>, manifest: Manifest, reference: string, expectedGroups: ReadonlyArray<string>, kindOf: (text: string) => string | undefined = syntaxOfText) =>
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
export const reach = (asserts: ReadonlySet<string>, coverage: Coverage, exceptions: Readonly<Record<string, string>>, file: string, unreachable?: Unreachable) =>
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
