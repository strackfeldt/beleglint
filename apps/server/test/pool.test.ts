// When the pool gives up, with a clock that only the tests move and workers that never finish.
import { EventEmitter } from "node:events"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createPool } from "../src/pool.ts"

/** What happens instead when the next workers are to start. */
const failures: Array<(child: EventEmitter) => void> = []
let forks = 0
vi.mock("node:child_process", () => ({
  fork: () => {
    forks++
    const fail = failures.shift()
    const child = Object.assign(new EventEmitter(), { send: () => true, kill: () => false })
    if (fail) fail(child)
    else queueMicrotask(() => child.emit("message", { ready: true }))
    return child
  },
}))
beforeEach(() => {
  vi.useFakeTimers()
  failures.length = forks = 0
})
afterEach(() => void vi.useRealTimers())

it("stops work, and turns away what waits, exactly when the time is up", async () => {
  const pool = createPool({ workers: 1, workerMemoryMb: 256, timeoutMs: 2000, maxAnswer: 1000, customRuleSets: [], maxWaiting: 250, onFault: expect.unreachable })
  await vi.advanceTimersByTimeAsync(0)
  expect(pool.healthy()).toBe(true)
  const ends: string[] = []
  const run = (name: string) => void pool.run({ path: "/v1/validate", query: "", body: new Uint8Array(1) }, new AbortController().signal).catch((e) => ends.push(`${name}: ${e.code}`))
  run("first")
  await vi.advanceTimersByTimeAsync(500)
  run("second") // gets the next worker after 1500 ms of waiting, and then has the whole time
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

const options = { workers: 1, workerMemoryMb: 256, timeoutMs: 2000, maxAnswer: 1000, customRuleSets: [], maxWaiting: 250 }

it("tries again later when the system cannot start a process", async () => {
  const faults: string[] = []
  const noMemory = () => {
    throw Object.assign(new Error("spawn ENOMEM"), { code: "ENOMEM" })
  }
  // What Node returns then
  const withoutSend = (child: EventEmitter) => {
    Object.assign(child, { send: undefined })
    queueMicrotask(() => child.emit("error", Object.assign(new Error("spawn EAGAIN"), { code: "EAGAIN" })))
  }
  failures.push(noMemory, withoutSend, noMemory)
  const pool = createPool({ ...options, onFault: (trace) => faults.push(trace) })
  await vi.advanceTimersByTimeAsync(2999)
  expect([forks, pool.healthy()]).toEqual([3, false])
  await vi.advanceTimersByTimeAsync(1)
  expect([forks, pool.healthy()]).toEqual([4, true])
  expect(faults).toEqual(["worker: ENOMEM", "worker: EAGAIN", "worker: ENOMEM"])
  await pool.close()
})

it("keeps count when the replacement of a worker cannot start", async () => {
  const faults: string[] = []
  const children: EventEmitter[] = []
  const starts = (child: EventEmitter) => {
    children.push(child)
    queueMicrotask(() => child.emit("message", { ready: true }))
  }
  failures.push(starts, () => {
    throw Object.assign(new Error("spawn ENOMEM"), { code: "ENOMEM" })
  })
  const pool = createPool({ ...options, onFault: (trace) => faults.push(trace) })
  await vi.advanceTimersByTimeAsync(0)
  const lost = pool.run({ path: "/v1/validate", query: "", body: new Uint8Array(1) }, new AbortController().signal).catch((e) => e.code)
  children[0]!.emit("exit", null, "SIGKILL")
  expect(await lost).toBe("limit-exceeded")
  expect([pool.healthy(), faults]).toEqual([false, ["worker: ENOMEM"]])
  await vi.advanceTimersByTimeAsync(1000)
  expect([pool.healthy(), forks]).toEqual([true, 3])
  await pool.close()
})

it("says so when a worker ends without a request, and does not start one after the other", async () => {
  const faults: string[] = []
  const children: EventEmitter[] = []
  const dies = (ms: number) => (child: EventEmitter) => {
    children.push(child)
    queueMicrotask(() => child.emit("message", { ready: true }))
    setTimeout(() => child.emit("exit", null, "SIGKILL"), ms)
  }
  failures.push(dies(5), dies(5), dies(5000))
  const pool = createPool({ ...options, onFault: (trace) => faults.push(trace) })
  await vi.advanceTimersByTimeAsync(1000)
  expect([forks, pool.healthy()]).toEqual([1, false])
  await vi.advanceTimersByTimeAsync(1010)
  expect([forks, pool.healthy()]).toEqual([3, true])
  // One that has worked for a while is replaced at once.
  await vi.advanceTimersByTimeAsync(5000)
  expect([forks, pool.healthy()]).toEqual([4, true])
  expect(faults).toEqual(Array(3).fill("worker: SIGKILL without a request"))
  await pool.close()
})
