import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { decide, median, rangeOfMedian, settling } from "../src/decide.ts"

/** Random numbers that are the same each time. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
}
/** Two programs in turns on a busy machine: noise only adds time, sometimes a lot, and has slow phases. */
const rounds = (n: number, slower: number, seed: number) => {
  const random = seeded(seed)
  let phase = 1
  return Array.from({ length: n }, () => {
    if (random() < 0.2) phase = 1 + random()
    const noise = () => phase * (1 + 0.08 * random() + (random() < 0.1 ? random() : 0))
    return (slower * noise()) / noise()
  })
}
const LOOKS = [9, 21, 45]
/** As cli.ts does it: more rounds as long as it is unclear. */
const verdict = (slower: number, seed: number) => {
  const all = rounds(LOOKS.at(-1)!, slower, seed)
  return LOOKS.map((n) => decide(all.slice(0, n))).find((v) => v !== "unclear") ?? "unclear"
}
const share = (slower: number, wanted: string) => Array.from({ length: 2000 }, (_, i) => verdict(slower, i)).filter((v) => v === wanted).length / 2000

describe("a check", () => {
  it("hardly ever fails by chance, even if both take the same time", () => {
    assert.ok(share(1, "fails") < 0.01, `${share(1, "fails")}`)
    assert.equal(share(0.95, "fails"), 0)
  })
  it("fails if it is really slower", () => {
    assert.ok(share(1.1, "fails") > 0.99, `${share(1.1, "fails")}`)
    assert.ok(share(1.05, "fails") > 0.8, `${share(1.05, "fails")}`)
    assert.equal(share(1.2, "passes"), 0)
  })
  it("stays failed while others are measured again", () => {
    const slower = [...Array(29).fill(1.15), ...Array(16).fill(0.95)]
    const level = Array.from({ length: 45 }, (_, i) => (i % 2 ? 0.9 : 1.1))
    const look = settling()
    assert.deepEqual(LOOKS.map((n) => look([slower.slice(0, n), level.slice(0, n)])), LOOKS.map(() => ["fails", "unclear"]))
    assert.equal(decide(slower), "unclear")
  })
  it("needs one look only if the difference is large", () => {
    assert.equal(decide([6]), "fails")
    assert.equal(decide([0.1]), "passes")
    assert.equal(decide([1.5]), "unclear")
    assert.equal(decide([]), "unclear")
  })
  it("knows the median better, the more values there are", () => {
    assert.equal(median([3, 1, 2, 10]), 2.5)
    assert.equal(rangeOfMedian([1, 2, 3, 4, 5, 6, 7, 8]), undefined)
    assert.deepEqual(rangeOfMedian([9, 1, 2, 3, 4, 5, 6, 7, 8]), [1, 9])
    const [low, high] = rangeOfMedian(Array.from({ length: 45 }, (_, i) => i))!
    assert.ok(low > 10 && low < 22 && high === 44 - low)
  })
})
