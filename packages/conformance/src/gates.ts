// What the comparison must have done before its result counts. That nothing differs is also true if
// nothing was compared, so what is expected is written down here and not derived from what was there.
import { createHash } from "node:crypto"

/** How far the documents of a group get in the reference. */
export interface Group {
  documents: number
  schema: number
  rules: number
  accepted: number
}

const times = (origins: ReadonlyArray<string>, kinds: ReadonlyArray<string>) => origins.flatMap((o) => kinds.map((k) => `${o} ${k}`))

/** The groups of a complete run, by reference. */
export const KOSIT_GROUPS = [...times(["upstream", "retargeted", "generated", "mutated", "targeted", "names", "identifiers", "unusual", "created"], ["ubl", "cii"]), "malformed ubl", "malformed cii"]
export const ZUGFERD_GROUPS = [...times(["upstream", "retargeted", "mutated", "identifiers", "unusual"], ["zugferd-minimum", "zugferd-basic-wl", "zugferd-basic", "zugferd-extended"]), ...times(["targeted"], ["zugferd-minimum", "zugferd-basic-wl", "zugferd-basic", "zugferd-extended"]), "created zugferd-extended"]
export const PEPPOL_GROUPS = times(["upstream", "retargeted", "unusual", "created"], ["ubl"])

/**
 * What is wrong with the groups of a complete run: each must be there and reach the rules, and the
 * reference must accept some of the official samples of each kind. A wrong rejection only shows in those.
 */
export const missingGroups = (groups: Readonly<Record<string, Group>>, expected: ReadonlyArray<string>): string[] => [
  ...expected.flatMap((name) => {
    const g = groups[name]
    if (!g || g.documents === 0) return [`${name}: no documents`]
    if (g.rules === 0) return [`${name}: none reaches the rules`]
    return name.startsWith("upstream ") && g.accepted === 0 ? [`${name}: no sample is accepted`] : []
  }),
  // Those without a scenario are "other".
  ...Object.keys(groups).filter((name) => !expected.includes(name) && !name.endsWith(" other")).map((name) => `${name}: not expected; add it to gates.ts`),
]

/** @param comparisons how many there were @param isPartial whether only some documents were asked for */
export const isEqual = (comparisons: number, differences: number, isPartial: boolean): boolean => differences === 0 && (comparisons > 0 || isPartial)

export interface Baseline {
  /** How many asserts there were. */
  readonly asserts: number
  readonly neverFailed: ReadonlyArray<string>
  readonly neverHeld: ReadonlyArray<string>
}
export type Coverage = ReadonlyMap<string, { readonly pass: number; readonly fail: number }>

/** Asserts that cannot fail, and those that cannot hold (impossible.ts). */
export interface Unreachable {
  readonly failing: ReadonlySet<string>
  readonly holding: ReadonlySet<string>
}

/** Whether every assert held and failed at least once, except where that is impossible and what the baseline lists. */
export const reachOf = (asserts: ReadonlySet<string>, coverage: Coverage, exceptions: Readonly<Record<string, string>>, baseline: Baseline, unreachable: Unreachable = { failing: new Set(), holding: new Set() }) => {
  const cannot = { fail: unreachable.failing, pass: unreachable.holding }
  const never = (what: "pass" | "fail") => [...asserts].filter((id) => !coverage.get(id)?.[what] && !exceptions[id] && !cannot[what].has(id)).sort()
  const [neverFailed, neverHeld] = [never("fail"), never("pass")]
  const reached = [...asserts].filter((id) => coverage.get(id)?.fail && coverage.get(id)?.pass).length
  const gaps = (now: ReadonlyArray<string>, before: ReadonlyArray<string>, label: string) => now.filter((id) => !before.includes(id)).map((id) => `${id} (${label})`)
  const closed = (now: ReadonlyArray<string>, before: ReadonlyArray<string>, label: string) => before.filter((id) => asserts.has(id) && !now.includes(id)).map((id) => `${id} (${label})`)
  return {
    neverFailed,
    neverHeld,
    reached,
    failed: [...asserts].filter((id) => coverage.get(id)?.fail).length,
    cannotFail: [...asserts].filter((id) => cannot.fail.has(id)).length,
    cannotHold: [...asserts].filter((id) => cannot.pass.has(id)).length,
    /** Then what says that it is impossible is wrong. */
    happened: [...[...cannot.fail].filter((id) => coverage.get(id)?.fail).map((id) => `${id} (failed)`), ...[...cannot.pass].filter((id) => coverage.get(id)?.pass).map((id) => `${id} (held)`)],
    newGaps: [...gaps(neverFailed, baseline.neverFailed, "never failed"), ...gaps(neverHeld, baseline.neverHeld, "never held")],
    closedGaps: [...closed(neverFailed, baseline.neverFailed, "never failed"), ...closed(neverHeld, baseline.neverHeld, "never held")],
    /** An assert that is gone is not covered. Those that the baseline does not name only show in the number. */
    gone: [...new Set([...baseline.neverFailed, ...baseline.neverHeld])].filter((id) => !asserts.has(id)),
    fewer: Math.max(0, baseline.asserts - asserts.size),
  }
}
export const isReached = (r: ReturnType<typeof reachOf>, asserts: number): boolean => asserts > 0 && r.newGaps.length + r.gone.length + r.fewer + r.happened.length === 0

/** Expected results are kept by name, so two documents with the same one would be compared with one result. */
export const assertUnique = (names: ReadonlyArray<string>): void => {
  const seen = new Set<string>()
  const twice = names.filter((n) => seen.size === seen.add(n).size)
  if (twice.length) throw new Error(`${twice.length} names are used more than once: ${twice.slice(0, 5).join(", ")}`)
}

/**
 * `--part 2/4`: about a quarter of the documents. The name of a document decides, so that one that is compared
 * with both references is in the same part for both.
 */
export const partOf = <A extends { readonly name: string }>(items: ReadonlyArray<A>, part: string | undefined): A[] => {
  if (part === undefined) return [...items]
  const [, i, n] = /^(\d+)\/(\d+)$/.exec(part) ?? []
  if (!i || Number(i) < 1 || Number(i) > Number(n)) throw new Error(`--part ${part}: expected for example 2/4`)
  return items.filter(({ name }) => createHash("sha256").update(name).digest().readUInt32BE() % Number(n) === Number(i) - 1)
}
