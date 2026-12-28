// When the preview shows what, while someone changes the settings.
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createLatest } from "../src/renderer/lib/latest.ts"

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
/** Every `ms`, a job with the next number; drawing and loading take as long as given. */
const watch = (drawing: number, loading: number) => {
  const start = Date.now()
  const shown: Array<readonly [job: number, at: number]> = []
  let atOnce = 0
  let most = 0
  const latest = createLatest<number, number>({
    draw: async (job) => {
      most = Math.max(most, ++atOnce)
      await wait(drawing)
      atOnce--
      return job
    },
    load: () => wait(loading),
    show: (job) => void shown.push([job, Date.now() - start]),
  })
  return { latest, shown, most: () => most }
}

it("shows what was typed last, and nothing that it has replaced", async () => {
  for (const [drawing, loading] of [[20, 270], [100, 270], [400, 270], [900, 270], [3000, 270]] as const) {
    const { latest, shown } = watch(drawing, loading)
    latest.want(1)
    await vi.advanceTimersByTimeAsync(245)
    latest.want(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(shown.map(([job]) => job)).toEqual([2])
  }
})

it("shows a change within a second if it is the only one", async () => {
  const { latest, shown } = watch(100, 270)
  latest.want(1)
  await vi.advanceTimersByTimeAsync(5000)
  expect(shown).toEqual([[1, 520]])
  latest.want(2)
  await vi.advanceTimersByTimeAsync(5000)
  expect(shown.at(-1)).toEqual([2, 5520])
})

it.each([40, 100, 200, 300])("does not stand still while someone types every %i ms", async (every) => {
  for (const [drawing, loading] of [[20, 270], [100, 270], [900, 270]] as const) {
    const { latest, shown, most } = watch(drawing, loading)
    let job = 0
    for (let at = 0; at < 10_000; at += every) {
      latest.want(++job)
      await vi.advanceTimersByTimeAsync(every)
    }
    const times = [0, ...shown.map(([, at]) => at)]
    // Drawing twice in a row is the longest that may go by.
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeLessThanOrEqual(1000 + 2 * (drawing + loading))
    expect(times.length).toBeGreaterThan(3)
    expect(most()).toBe(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(shown.at(-1)![0]).toBe(job)
  }
})

it("shows nothing any more once it is closed", async () => {
  const { latest, shown } = watch(100, 270)
  latest.want(1)
  await vi.advanceTimersByTimeAsync(300)
  latest.close()
  await vi.advanceTimersByTimeAsync(5000)
  expect(shown).toEqual([])
})
