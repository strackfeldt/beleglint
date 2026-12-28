// Reading an invoice for the Check tab, with the real engine, and the names of the files in the CSV.
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { minimal } from "../../../packages/core/test/helpers/invoices.ts"
import { work } from "../src/main/work.ts"
import { fromCommonFolder } from "../src/renderer/lib/paths.ts"
import type { Draft } from "../src/shared/types.ts"

const bytesOf = (text: string) => new TextEncoder().encode(text)
const xmlOf = async (more: object = {}) => {
  const created = await work.create({ ...minimal, ...more } as unknown as Draft, "ubl")
  if (created.status !== "created") throw new Error(JSON.stringify(created))
  return created.xml
}

describe("read", () => {
  it("reads an invoice with its attached files", async () => {
    const content = bytesOf("a,b\r\n")
    const opened = await work.read(bytesOf(await xmlOf({ attachments: [{ id: "1", filename: "times.csv", mimeType: "text/csv", content }] })))
    if (!opened.ok) throw new Error(opened.message)
    expect(opened.result.invoice.number).toBe(minimal.number)
    expect(opened.result.invoice.attachments?.[0]).toMatchObject({ filename: "times.csv" })
    expect([...opened.result.invoice.attachments![0]!.content!]).toEqual([...content])
  })

  it("reads an invoice that breaks the rules", async () => {
    const bytes = bytesOf((await xmlOf()).replace(/(<cbc:TaxInclusiveAmount[^>]*>)[^<]*/, "$1999999.00"))
    expect(await work.validate(bytes, {})).toMatchObject({ ok: true, report: { valid: false } })
    expect(await work.read(bytes)).toMatchObject({ ok: true })
  })

  it("removes characters that turn text around", async () => {
    const opened = await work.read(bytesOf((await xmlOf()).replace(String(minimal.number), "1\u202E2")))
    expect(opened).toMatchObject({ ok: true, result: { invoice: { number: "12" } } })
  })

  it("says when a file has no invoice", async () => {
    expect(await work.read(bytesOf("no invoice"))).toMatchObject({ ok: false, kind: "input" })
    const pdf = await readFile(join(import.meta.dirname, "../package.json"))
    expect(await work.read(pdf)).toMatchObject({ ok: false, kind: "input" })
  })
})

describe("fromCommonFolder", () => {
  it.each([
    [[], []],
    [["/home/name/a.xml"], ["a.xml"]],
    [["/home/name/in/a.xml", "/home/name/in/ab.xml"], ["a.xml", "ab.xml"]],
    [["/home/name/2025/a.xml", "/home/name/2026/a.xml"], ["2025/a.xml", "2026/a.xml"]],
    [["C:\\in\\a.xml", "C:\\in\\b\\a.xml"], ["a.xml", "b\\a.xml"]],
    [["C:\\a.xml", "D:\\a.xml"], ["C:\\a.xml", "D:\\a.xml"]],
  ])("%j", (paths, expected) => expect(fromCommonFolder(paths)).toEqual(expected))
})
