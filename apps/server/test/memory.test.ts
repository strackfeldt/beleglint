import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { watchMemory } from "../src/memory.ts"

const MB = 1024 * 1024
let root: string
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "beleglint-memory-"))))
afterEach(() => rmSync(root, { recursive: true }))

const write = (files: Record<string, string | number>) => {
  for (const [name, content] of Object.entries(files)) {
    const file = join(root, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${content}\n`)
  }
}

test("is short of memory just before the limit, not counting files that Linux has read", () => {
  write({ "proc/self/cgroup": "0::/", "sys/fs/cgroup/memory.max": 160 * MB, "sys/fs/cgroup/memory.current": 149 * MB })
  const isShort = watchMemory(root)!
  expect(isShort()).toBe(false)
  write({ "sys/fs/cgroup/memory.current": 151 * MB })
  expect(isShort()).toBe(true)
  write({ "sys/fs/cgroup/memory.stat": `anon 1\ninactive_file ${MB}\nactive_file ${MB}` })
  expect(isShort()).toBe(false)
})

test("does not take the threshold at which Linux only slows processes down for the limit", () => {
  write({
    "proc/self/cgroup": "0::/",
    "sys/fs/cgroup/memory.high": 50 * MB,
    "sys/fs/cgroup/memory.max": 160 * MB,
    "sys/fs/cgroup/memory.current": 60 * MB,
  })
  expect(watchMemory(root)!()).toBe(false)
})

test("notices when the limit is changed, set or removed while the server runs", () => {
  write({ "proc/self/cgroup": "0::/", "sys/fs/cgroup/memory.max": "max", "sys/fs/cgroup/memory.current": 155 * MB })
  const isShort = watchMemory(root)!
  expect(isShort()).toBe(false)
  write({ "sys/fs/cgroup/memory.max": 160 * MB })
  expect(isShort()).toBe(true)
  write({ "sys/fs/cgroup/memory.max": 320 * MB })
  expect(isShort()).toBe(false)
})

test("knows the limit of a group above its own, with what all in it use", () => {
  write({
    "proc/self/cgroup": "0::/system.slice/beleglint.service",
    "sys/fs/cgroup/system.slice/beleglint.service/memory.max": "max",
    "sys/fs/cgroup/system.slice/beleglint.service/memory.current": 20 * MB,
    "sys/fs/cgroup/system.slice/memory.max": 160 * MB,
    "sys/fs/cgroup/system.slice/memory.current": 155 * MB,
  })
  expect(watchMemory(root)!()).toBe(true)
})

test("knows the limit of cgroup v1, and not the reservation", () => {
  write({
    "proc/self/cgroup": "5:memory:/docker/1",
    "sys/fs/cgroup/memory/memory.soft_limit_in_bytes": 50 * MB,
    "sys/fs/cgroup/memory/memory.limit_in_bytes": 160 * MB,
    "sys/fs/cgroup/memory/memory.usage_in_bytes": 60 * MB,
  })
  const isShort = watchMemory(root)!
  expect(isShort()).toBe(false)
  write({ "sys/fs/cgroup/memory/memory.usage_in_bytes": 155 * MB })
  expect(isShort()).toBe(true)
})

test("knows the limit of a service with cgroup v1", () => {
  const group = "sys/fs/cgroup/memory/system.slice/beleglint.service"
  write({
    "proc/self/cgroup": "6:cpu,cpuacct:/other\n5:memory:/system.slice/beleglint.service\n0::/",
    "sys/fs/cgroup/memory/memory.limit_in_bytes": "9223372036854771712",
    "sys/fs/cgroup/memory/memory.usage_in_bytes": 900 * MB,
    [`${group}/memory.limit_in_bytes`]: 160 * MB,
    [`${group}/memory.usage_in_bytes`]: 155 * MB,
  })
  const isShort = watchMemory(root)!
  expect(isShort()).toBe(true)
  write({ [`${group}/memory.stat`]: `active_file 0\ntotal_inactive_file ${10 * MB}\ntotal_active_file 0` })
  expect(isShort()).toBe(false)
})

test("watches nothing where the system has no such limits", () => {
  expect(watchMemory(root)).toBeUndefined()
})
