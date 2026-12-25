import { describe, expect, it } from "vitest"
import { parseDecimal, showDecimal } from "../src/shared/decimal.ts"
import { extras, newDraft, setAt, withGroups } from "../src/shared/draft.ts"

describe("decimals", () => {
  it.each([
    ["1234,5", "1234.5"],
    ["1.234,50", "1234.50"],
    ["1.234", "1234"],
    ["1.5", "1.5"],
    ["-2,25", "-2.25"],
    ["1 234,50", "1234.50"],
    ["12,3,4", "12,3,4"],
    ["zwei", "zwei"],
    ["", ""],
  ])("reads German %s as %s", (typed, expected) => expect(parseDecimal(typed, "de")).toBe(expected))
  it.each([
    ["1,234.50", "1234.50"],
    ["1.234", "1.234"],
    ["1,5", "1.5"],
  ])("reads English %s as %s", (typed, expected) => expect(parseDecimal(typed, "en")).toBe(expected))
  it("shows what parseDecimal can read again", () => {
    for (const locale of ["de", "en"] as const) for (const value of ["1234.5", "1.234", "-0.005", "19"]) expect(parseDecimal(showDecimal(value, locale), locale)).toBe(value)
  })
})

describe("setAt", () => {
  it("removes groups that become empty", () => {
    const draft = setAt({ number: "1" }, ["delivery", "address", "city"], "Berlin")
    expect(draft).toEqual({ number: "1", delivery: { address: { city: "Berlin" } } })
    expect(setAt(draft, ["delivery", "address", "city"], "")).toEqual({ number: "1" })
    expect(setAt(setAt({}, ["notes", 0], "x"), ["notes", 0], "")).toEqual({})
  })
  it("keeps a line whose last field is cleared", () => {
    expect(setAt({ lines: [{ name: "a" }, { name: "b" }] }, ["lines", 0, "name"], "")).toEqual({ lines: [{}, { name: "b" }] })
  })
})

describe("extras", () => {
  it("finds nothing in a new invoice", () => expect(extras(newDraft("2026-12-25"))).toEqual([]))
  it("finds what the form does not show", () => {
    const draft = {
      ...newDraft("2026-12-25"),
      currency: "CHF",
      notes: ["shown", "second"],
      allowances: [{ reason: "Rabatt", amount: "10.00" }],
      lines: [{ name: "a", period: { start: "2026-12-01" } }],
      seller: { name: "x", legalInfo: "HRB" },
    }
    expect(extras(draft).map((e) => e.path)).toEqual(expect.arrayContaining([["currency"], ["notes", 1], ["allowances"], ["lines", 0, "period"], ["seller", "legalInfo"]]))
    expect(extras(draft)).toHaveLength(5)
  })
})

it("withGroups accepts an empty draft", () => {
  expect(withGroups({})).toMatchObject({ seller: { address: {}, contact: {} }, payment: {}, lines: [] })
})
