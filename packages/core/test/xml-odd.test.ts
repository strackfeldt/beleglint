// Validates odd XML as an attacker would write it. None may take long, use much memory or throw anything but
// an error of beleglint. FUZZ_SECONDS is how long random files are tried, FUZZ_SEED the first of them.
import { describe, expect, it } from "vitest"
import { known, oddXml } from "./helpers/odd-xml.ts"
import { problem, RANDOM_TIMEOUT, reader, SECONDS, tryRandom } from "./helpers/reader.ts"

describe("odd XML", () => {
  it.concurrent.each(Object.keys(known))("%s", { timeout: 90_000 }, async (name) => {
    const [make, expected] = known[name]!
    const r = reader("xml")
    const outcome = await r.read(make())
    r.stop()
    expect(problem("xml", outcome)).toBeUndefined()
    expect(outcome.result).toMatch(new RegExp(expected))
  })

  it(`random ones, for ${SECONDS} seconds`, { timeout: RANDOM_TIMEOUT }, async () => {
    expect(await tryRandom("xml", oddXml)).toEqual([])
  })
})
