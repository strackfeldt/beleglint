// Validates and reads odd XML as an attacker would write it. None may take long, use much memory or throw anything but
// an error of beleglint. FUZZ_SECONDS is how long random files are tried, FUZZ_SEED the first of them.
import { describe, expect, it } from "vitest"
import { crowded, known, monotonous, oddXml } from "./helpers/odd-xml.ts"
import { makePdf } from "./helpers/pdf.ts"
import { type Mode, problem, RANDOM_TIMEOUT, reader, SECONDS, tryRandom } from "./helpers/reader.ts"

const check = async (mode: Mode, file: Uint8Array | string, expected: string) => {
  const r = reader(mode)
  const outcome = await r.read(file)
  r.stop()
  expect(problem(mode, outcome)).toBeUndefined()
  expect(outcome.result).toMatch(new RegExp(expected))
}

describe("odd XML", () => {
  it.concurrent.each(Object.keys(known))("%s", { timeout: 90_000 }, async (name) => {
    const [make, expected] = known[name]!
    await check("xml", make(), expected)
  })

  it.concurrent.each(Object.keys(crowded))("%s, with little memory", { timeout: 180_000 }, async (name) => {
    const xml = crowded[name]!()
    await check("small", xml, "^ok$")
    await check("small", await makePdf([{ name: "factur-x.xml", bytes: new TextEncoder().encode(xml) }], { compress: true }), "^ok$")
    await check("read", xml, "^ok$")
  })

  it.concurrent.each(Object.keys(monotonous))("%s, 100 MB", { timeout: 240_000 }, async (name) => {
    const made = monotonous[name]!()
    const bytes = typeof made === "string" ? new TextEncoder().encode(made) : made
    const expected = name.includes("cut off") ? "not well-formed" : "^ok$"
    await check("full", bytes, expected)
    await check("fullRead", bytes, expected)
    await check("full", await makePdf([{ name: "factur-x.xml", bytes }], { compress: true }), expected)
  })

  it(`random ones, for ${SECONDS} seconds`, { timeout: RANDOM_TIMEOUT }, async () => {
    expect((await Promise.all([tryRandom("xml", oddXml), tryRandom("read", oddXml)])).flat()).toEqual([])
  })
})
