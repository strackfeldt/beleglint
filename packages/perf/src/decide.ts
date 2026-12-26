// Whether a check passes, from measurements that other work on the machine disturbs.
//
// A measurement counts as its factor: how many times the allowed time it took. For a comparison, that is the
// ratio of two times of the same round, so that a slow phase hits both. The median of all factors is what
// matters, and how well it is known follows from the order of the factors alone, whatever the noise looks like.

export type Verdict = "passes" | "fails" | "unclear"

/** No noise explains five times as long. */
const CLEAR = 5
/** How often a check that just passes may be found to fail, for each look at the measurements. */
const RISK = 0.002

export const median = (values: ReadonlyArray<number>): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const half = sorted.length >> 1
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2
}

/** The true median is below the first number, or above the second, with a probability of RISK each. Undefined: too few values. */
export const rangeOfMedian = (values: ReadonlyArray<number>): readonly [number, number] | undefined => {
  const n = values.length
  // Each value is above the true median with a probability of a half, like the toss of a coin.
  let probability = 0.5 ** n
  let sum = 0
  let k = 0
  while (sum + probability <= RISK) {
    sum += probability
    probability *= (n - k) / (k + 1)
    k++
  }
  if (k === 0) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  return [sorted[k - 1]!, sorted[n - k]!]
}

/**
 * Looks at several checks that are measured together, as long as one of them is unclear. What is clear about
 * one stays so: only then is RISK what it says, and no other check can make a failure disappear.
 */
export const settling = () => {
  const settled = new Map<number, Verdict>()
  return (checks: ReadonlyArray<ReadonlyArray<number>>): ReadonlyArray<Verdict> =>
    checks.map((factors, i) => {
      const verdict = settled.get(i) ?? decide(factors)
      if (verdict !== "unclear") settled.set(i, verdict)
      return verdict
    })
}

export const decide = (factors: ReadonlyArray<number>): Verdict => {
  if (factors.length === 0) return "unclear"
  const middle = median(factors)
  if (middle > CLEAR) return "fails"
  if (middle < 1 / CLEAR) return "passes"
  const range = rangeOfMedian(factors)
  if (range === undefined) return "unclear"
  return range[0] > 1 ? "fails" : range[1] <= 1 ? "passes" : "unclear"
}
