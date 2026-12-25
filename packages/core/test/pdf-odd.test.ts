// Reads odd PDFs as an attacker would write them, and adds invoices to them. None may take long, use much memory or throw.
// FUZZ_SECONDS is how long random files are tried, FUZZ_SEED the first of them.
import { describe, expect, it } from "vitest"
import { known, oddPdf } from "./helpers/odd-pdfs.ts"
import { problem, RANDOM_TIMEOUT, reader, SECONDS, tryRandom } from "./helpers/reader.ts"

describe("odd PDFs", () => {
  const names = Object.keys(known)
  it.concurrent.each([...names.map((name) => ["read", name] as const), ...names.map((name) => ["write", name] as const)])("%s: %s", { timeout: 90_000 }, async (mode, name) => {
    const r = reader(mode)
    const outcome = await r.read(known[name]!())
    r.stop()
    expect(problem(mode, outcome)).toBeUndefined()
    expect(outcome.result).not.toBe("ok")
  })

  it.each(["read", "write"] as const)(`%s: random ones, for ${SECONDS} seconds`, { timeout: RANDOM_TIMEOUT }, async (mode) => {
    expect(await tryRandom(mode, (seed) => oddPdf(seed, mode === "write"))).toEqual([])
  })
})
