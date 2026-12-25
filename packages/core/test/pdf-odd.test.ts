// Reads odd PDFs as an attacker would write them. None may take long, use much memory or throw.
// FUZZ_SECONDS is how long random files are tried, FUZZ_SEED the first of them.
import { describe, expect, it } from "vitest"
import { known, oddPdf } from "./helpers/odd-pdfs.ts"
import { problem, RANDOM_TIMEOUT, reader, SECONDS, tryRandom } from "./helpers/reader.ts"

describe("odd PDFs", () => {
  it.concurrent.each(Object.keys(known))("%s", { timeout: 90_000 }, async (name) => {
    const r = reader("pdf")
    const outcome = await r.read(known[name]!())
    r.stop()
    expect(problem("pdf", outcome)).toBeUndefined()
    expect(outcome.result).not.toBe("ok")
  })

  it(`random ones, for ${SECONDS} seconds`, { timeout: RANDOM_TIMEOUT }, async () => {
    expect(await tryRandom("pdf", oddPdf)).toEqual([])
  })
})
