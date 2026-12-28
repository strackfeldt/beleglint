import { expect, it } from "vitest"
import { calculateTotals, createInvoice, InvoiceInputError, type InvoiceInput } from "../src/create.ts"
import { minimal } from "./helpers/invoices.ts"

const fail = (invoice: object): InvoiceInputError => {
  try {
    calculateTotals(invoice as InvoiceInput)
  } catch (e) {
    if (e instanceof InvoiceInputError) return e
    throw e
  }
  return expect.unreachable("it did not fail")
}
const lines = (count: number, change: object) => ({ ...minimal, lines: Array.from({ length: count }, () => ({ ...minimal.lines[0], ...change })) })

it("lists 10,000 problems of the input and counts the others", () => {
  const all = fail(lines(10_000, { unit: 1 }))
  expect([all.issues.length, "omittedIssues" in all]).toEqual([10_000, false])
  expect(all.message.split("\n").at(-1)).toContain("lines[9999].unit")
  const more = fail(lines(11_234, { unit: 1 }))
  expect([more.issues.length, more.omittedIssues, more.issues.at(-1)!.path]).toEqual([10_000, 1234, ["lines", 9999, "unit"]])
  expect(more.message.endsWith("\n  … and 1,234 more")).toBe(true)
  expect(more.message.split("\n")).toHaveLength(10_002)
})

// Checks that build on each other must still see that the first one failed.
it("goes on correctly after the last one that it lists", () => {
  const wrong = { unitPrice: "x", allowances: [{ amount: "1.005", reason: "a" }, { amount: null, reason: "a" }], period: { start: "x", end: "2026-01-01" } }
  const each = fail(lines(1, wrong)).issues.length
  const error = fail(lines(5000, wrong))
  expect(error.issues.length + error.omittedIssues!).toBe(5000 * each)
})

it("creates an invoice with more lines than that", async () => {
  const { totals } = await createInvoice(lines(10_500, { quantity: 1, unitPrice: "1.00" }) as InvoiceInput, { syntax: "ubl", validate: false })
  expect(totals.net).toBe("10500.00")
})
