// Runs files in a process of its own each, and says whether one took too long or too much memory.
import { type ChildProcess, fork } from "node:child_process"
import { fileURLToPath } from "node:url"

/** Time of the processor, so other tests that run meanwhile do not count. The worst files take up to 10 seconds here, and longer in CI. */
const MAX_MS = 25_000
/** For a file that waits instead of working. Other tests may take the processor meanwhile, in CI most of it. */
const MAX_WAIT = 150_000
/** For a test that reads one file, so that it can still say what went wrong. */
export const FILE_TIMEOUT = MAX_WAIT + 30_000
/**
 * `heap` is that of JavaScript, `mb` all memory of the process. An invoice within the limits needs more than reading
 * a PDF. "write" adds an invoice to a PDF, "small" validates and "read" reads with the heap of a small server, "full"
 * and "fullRead" XML of 100 MB, for which libxml2 needs several times as much outside of it.
 */
const LIMITS = { pdf: { heap: 600, mb: 700 }, write: { heap: 600, mb: 700 }, xml: { heap: 1600, mb: 1700 }, small: { heap: 600, mb: 900 }, read: { heap: 600, mb: 900 }, full: { heap: 600, mb: 1600 }, fullRead: { heap: 600, mb: 1600 } }
export type Mode = keyof typeof LIMITS

interface Outcome {
  readonly result: string
  readonly ms: number
  readonly mb: number
}

/** A process that reads one file after the other, and is replaced if one of them stops it. */
export const reader = (mode: Mode) => {
  let child: ChildProcess | undefined
  const start = () =>
    new Promise<ChildProcess>((resolve) => {
      const c = fork(fileURLToPath(new URL("read-odd.ts", import.meta.url)), [mode], { execArgv: ["--conditions=source", `--max-old-space-size=${LIMITS[mode].heap}`, "--expose-gc"], stdio: "ignore", serialization: "advanced" })
      c.once("message", () => resolve(c))
    })
  return {
    read: async (file: Uint8Array | string): Promise<Outcome> => {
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

export const problem = (mode: Mode, { result, ms, mb }: Outcome) => (mb === 0 || mb > LIMITS[mode].mb || ms > MAX_MS || result.length > 1500 ? `${result.slice(0, 200)} (${Math.round(ms)} ms, ${Math.round(mb)} MB)` : undefined)

export const SECONDS = Number(process.env["FUZZ_SECONDS"] ?? 15)
/** Enough for a last file that does not end, twice, so that the test can still name its seed. */
export const RANDOM_TIMEOUT = SECONDS * 1000 + 2 * MAX_WAIT + 30_000

/** Reads random files and returns what went wrong. */
export const tryRandom = async (mode: Mode, make: (seed: number) => Uint8Array | string): Promise<string[]> => {
  const first = Number(process.env["FUZZ_SEED"] ?? 1)
  const end = performance.now() + SECONDS * 1000
  const bad: string[] = []
  let seed = first
  await Promise.all(
    Array.from({ length: 2 }, async () => {
      const r = reader(mode)
      while (performance.now() < end) {
        const current = seed++
        const file = make(current)
        if (!problem(mode, await r.read(file))) continue
        // Many files in one process add up, so a new one decides.
        r.stop()
        const found = problem(mode, await r.read(file))
        if (found) bad.push(`seed ${current}: ${found}`)
      }
      r.stop()
    }),
  )
  if (seed <= first + 20) bad.push(`only ${seed - first} files were read`)
  return bad
}
