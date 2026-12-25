// Reads odd PDFs as an attacker would write them, and adds invoices to them. None may take long, use much memory or throw.
// FUZZ_SECONDS is how long random files are tried, FUZZ_SEED the first of them.
import { type ChildProcess, fork } from "node:child_process"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { known, oddPdf } from "./helpers/odd-pdfs.ts"

const SECONDS = Number(process.env["FUZZ_SECONDS"] ?? 15)
const SEED = Number(process.env["FUZZ_SEED"] ?? 1)
/** Time of the processor, so other tests that run meanwhile do not count. The worst files take up to 10 seconds here, and longer in CI. */
const MAX_MS = 25_000
/** For a file that waits instead of working. Other tests may take the processor meanwhile. */
const MAX_WAIT = 60_000
const MAX_MB = 700

interface Outcome {
  readonly result: string
  readonly ms: number
  readonly mb: number
}

/** A process that reads one file after the other, and is replaced if one of them stops it. */
const reader = (mode: "read" | "write") => {
  let child: ChildProcess | undefined
  const start = () =>
    new Promise<ChildProcess>((resolve) => {
      const c = fork(fileURLToPath(new URL("helpers/read-odd-pdfs.ts", import.meta.url)), [mode], { execArgv: ["--conditions=source", "--max-old-space-size=600", "--expose-gc"], stdio: "ignore", serialization: "advanced" })
      c.once("message", () => resolve(c))
    })
  return {
    read: async (file: Uint8Array): Promise<Outcome> => {
      const c = (child ??= await start())
      return new Promise((resolve) => {
        let timer: NodeJS.Timeout | undefined = undefined
        const done = (outcome: Outcome) => {
          clearTimeout(timer)
          c.removeAllListeners()
          if (outcome.mb === 0) {
            c.kill("SIGKILL")
            child = undefined
          }
          resolve(outcome)
        }
        c.once("exit", () => done({ result: "the process ended", ms: 0, mb: 0 }))
        c.once("message", done)
        c.send(file)
        timer = setTimeout(() => done({ result: "does not end", ms: MAX_WAIT, mb: 0 }), MAX_WAIT)
      })
    },
    stop: () => {
      child?.kill()
      child = undefined
    },
  }
}

const problem = ({ result, ms, mb }: Outcome) => (mb === 0 || mb > MAX_MB || ms > MAX_MS || result.length > 1500 ? `${result.slice(0, 200)} (${Math.round(ms)} ms, ${Math.round(mb)} MB)` : undefined)

describe("odd PDFs", () => {
  const names = Object.keys(known)
  it.concurrent.each([...names.map((name) => ["read", name] as const), ...names.map((name) => ["write", name] as const)])("%s: %s", { timeout: 90_000 }, async (mode, name) => {
    const r = reader(mode)
    const outcome = await r.read(known[name]!())
    r.stop()
    expect(problem(outcome)).toBeUndefined()
    expect(outcome.result).not.toBe("ok")
  })

  it.each(["read", "write"] as const)(`%s: random ones, for ${SECONDS} seconds`, { timeout: SECONDS * 1000 + 90_000 }, async (mode) => {
    const end = performance.now() + SECONDS * 1000
    const bad: string[] = []
    let seed = SEED
    await Promise.all(
      Array.from({ length: 2 }, async () => {
        const r = reader(mode)
        while (performance.now() < end) {
          const current = seed++
          const file = oddPdf(current, mode === "write")
          if (!problem(await r.read(file))) continue
          // Many files in one process add up, so a new one decides.
          r.stop()
          const found = problem(await r.read(file))
          if (found) bad.push(`seed ${current}: ${found}`)
        }
        r.stop()
      }),
    )
    expect(seed).toBeGreaterThan(SEED + 20)
    expect(bad).toEqual([])
  })
})
