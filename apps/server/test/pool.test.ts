// When the pool gives up, with a clock that only the tests move and threads that never finish.
import { EventEmitter } from "node:events"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createPool } from "../src/pool.ts"

vi.mock("node:worker_threads", () => ({
  Worker: class extends EventEmitter {
    readonly stdout = { resume: () => {} }
    readonly stderr = { resume: () => {} }
    constructor() {
      super()
      queueMicrotask(() => this.emit("message", { ready: true }))
    }
    postMessage() {}
    terminate() {}
  },
}))
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it("stops work, and turns away what waits, exactly when the time is up", async () => {
  const pool = createPool({ workers: 1, workerMemoryMb: 256, timeoutMs: 2000, maxAnswer: 1000, customRuleSets: [], maxWaiting: 250, onFault: expect.unreachable })
  await vi.advanceTimersByTimeAsync(0)
  expect(pool.healthy()).toBe(true)
  const ends: string[] = []
  const run = (name: string) => void pool.run({ path: "/v1/validate", query: "", body: new Uint8Array(1) }, new AbortController().signal).catch((e) => ends.push(`${name}: ${e.code}`))
  run("first")
  await vi.advanceTimersByTimeAsync(500)
  run("second") // gets the next thread after 1500 ms of waiting, and then has the whole time
  await vi.advanceTimersByTimeAsync(499)
  run("third") // waits from 999 to 2999
  await vi.advanceTimersByTimeAsync(1000)
  expect(ends).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(ends).toEqual(["first: limit-exceeded"])
  await vi.advanceTimersByTimeAsync(998)
  expect(ends).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(ends.slice(1)).toEqual(["third: busy"])
  await vi.advanceTimersByTimeAsync(1000)
  expect(ends).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(ends.slice(2)).toEqual(["second: limit-exceeded"])
  await pool.close()
})
