// Comparing many documents with a reference, for cli.ts (KoSIT, ZUGFeRD) and peppol.ts.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import type { RunHooks } from "beleglint/effect"
import type { Manifest } from "beleglint"
import type { CorpusItem } from "./corpus.ts"
import { diff, isEmpty, runOurs, type Diff } from "./compare.ts"
import type { Daemon, KositResult } from "./kosit.ts"

const HERE = dirname(fileURLToPath(import.meta.url))
export const flag = (name: string) => process.argv.slice(2).includes(name)

type Fault = NonNullable<RunHooks["fault"]>
const FAULTS: Fault[] = ["every-rule-matches", "first-node-only", "float-decimals", "warnings-as-errors"]

export interface Pair {
  readonly item: CorpusItem
  readonly cfg: string
  readonly key: string
}

/** Every document with every configuration: what the reference reports, and where beleglint differs. */
export const compareAll = (pairs: ReadonlyArray<Pair>, daemons: ReadonlyMap<string, Daemon>, manifest: Manifest, reference: string) =>
  Effect.gen(function* () {
    // Reference results are kept for the calibration.
    const t0 = Date.now()
    const expected = new Map<string, KositResult>()
    yield* Effect.forEach(pairs, ({ item, cfg, key }) => Effect.promise(() => daemons.get(cfg)!.validate(item.bytes)).pipe(Effect.map((r) => expected.set(key, r))), { concurrency: 8, discard: true })
    yield* Effect.log(`${reference}: ${pairs.length} validations in ${((Date.now() - t0) / 1000).toFixed(0)} s`)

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
    const matchRate = (comparisons - diffs.length) / comparisons
    yield* Effect.log(`parity with ${reference}: ${comparisons - diffs.length}/${comparisons} (${(matchRate * 100).toFixed(2)} %), beleglint ${oursMs} ms total`)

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
    return { expected, coverage, diffs, comparisons, matchRate, calibration }
  })

/** Whether every assert held and failed at least once, except what the baseline lists. */
export const reachOf = (allAsserts: ReadonlySet<string>, coverage: ReadonlyMap<string, { pass: number; fail: number }>, exceptions: Readonly<Record<string, string>>, file: string) =>
  Effect.gen(function* () {
    const neverFailed = [...allAsserts].filter((id) => !(coverage.get(id)?.fail ?? 0) && !exceptions[id]).sort()
    const neverHeld = [...allAsserts].filter((id) => !(coverage.get(id)?.pass ?? 0) && !exceptions[id]).sort()
    const reached = [...allAsserts].filter((id) => (coverage.get(id)?.fail ?? 0) > 0 && (coverage.get(id)?.pass ?? 0) > 0).length
    yield* Effect.log(`reach: ${reached}/${allAsserts.size} asserts both held and failed; never failed: ${neverFailed.length}, never held: ${neverHeld.length}`)
    const path = join(HERE, "..", file)
    if (flag("--update-reach-baseline")) writeFileSync(path, JSON.stringify({ neverFailed, neverHeld }, null, 2) + "\n")
    const baseline = existsSync(path)
      ? (JSON.parse(readFileSync(path, "utf8")) as { neverFailed: string[]; neverHeld: string[] })
      : { neverFailed: [], neverHeld: [] }
    const newGaps = [
      ...neverFailed.filter((id) => !baseline.neverFailed.includes(id)).map((id) => `${id} (never failed)`),
      ...neverHeld.filter((id) => !baseline.neverHeld.includes(id)).map((id) => `${id} (never held)`),
    ]
    const closedGaps = baseline.neverFailed.filter((id) => !neverFailed.includes(id)).length + baseline.neverHeld.filter((id) => !neverHeld.includes(id)).length
    if (newGaps.length) yield* Effect.log(`reach: ${newGaps.length} new gaps not in ${file}: ${newGaps.join(", ")}`)
    if (closedGaps) yield* Effect.log(`reach: ${closedGaps} baseline gaps are now covered; run with --update-reach-baseline to shrink the baseline`)
    return { neverFailed, neverHeld, reached, newGaps }
  })
