// How the pages of the user's own invoices look: the preview of a draft, the settings, and where they apply.
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readInvoice } from "beleglint/read"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { LOGO } from "../../../packages/core/test/helpers/images.ts"
import { minimal } from "../../../packages/core/test/helpers/invoices.ts"
import { shownText } from "../../../packages/core/test/helpers/pdf.ts"
import { createDesignStore } from "../src/main/design.ts"
import { readLogo } from "../src/main/files.ts"
import { work } from "../src/main/work.ts"
import { newDraft } from "../src/shared/draft.ts"
import type { Design, Draft, PagesPreview } from "../src/shared/types.ts"

const letter: Design = { version: 1, layout: "letter" }
const draft = minimal as unknown as Draft
const fresh = newDraft("2026-12-27")
const logo = `data:image/png;base64,${Buffer.from(LOGO).toString("base64")}`

const drawn = (preview: PagesPreview) => {
  if (preview.status !== "drawn") throw new Error(JSON.stringify(preview))
  return preview
}
const textOf = async (pdf: Uint8Array) => (await shownText(pdf)).flat().map((p) => p.text)

let dir: string
beforeAll(async () => void (dir = await mkdtemp(join(tmpdir(), "beleglint-design-"))))
afterAll(() => rm(dir, { recursive: true }))

describe("the preview", () => {
  it("has the pages that are saved", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-27T12:00:00Z"), toFake: ["Date"] })
    const design = { ...letter, logo, accentColor: "#1f5c46", footerText: "Example" }
    const preview = drawn(await work.previewPages(draft, "de", design))
    const saved = await work.createPdf(draft, { language: "de", design })
    vi.useRealTimers()
    expect(preview.hasGaps).toBe(false)
    if (saved.status !== "written") throw new Error(saved.status)
    expect(await textOf(preview.pdf)).toEqual(await textOf(saved.pdf))
  })

  it("shows gaps in a new invoice, and leaves out lines without an amount", async () => {
    const preview = drawn(await work.previewPages(fresh, "en", letter))
    expect(preview.hasGaps).toBe(true)
    expect((await textOf(preview.pdf)).join(" ")).toContain("Invoice …")

    const lines = [...(draft.lines as unknown[]), { name: "Unfinished", unit: "C62", vat: { category: "S", rate: "19" } }]
    const partly = drawn(await work.previewPages({ ...draft, lines }, "en", letter))
    expect(partly.hasGaps).toBe(true)
    const texts = (await textOf(partly.pdf)).join(" ")
    expect(texts).toContain(minimal.lines[0]!.name)
    expect(texts).not.toContain("Unfinished")
  })

  it("keeps the amount of a line whose description or unit cannot be used", async () => {
    const lines = [{ ...minimal.lines[0], description: " ", unit: undefined }]
    const texts = async (d: Draft) => textOf(drawn(await work.previewPages(d, "en", letter)).pdf)
    expect(await texts({ ...draft, lines })).toEqual(await texts({ ...draft, lines: [{ ...minimal.lines[0], unit: "C62" }] }))
  })

  // Every detail that the form can leave empty, and what is typed on the way to a correct one.
  it.each<[string, Draft]>([
    ["without a customer", { ...draft, buyer: undefined }],
    ["with half a date", { ...draft, dueDate: "2026-1" }],
    ["with half an IBAN", { ...draft, payment: { method: "transfer", iban: "DE" } }],
    ["with a direct debit just chosen", { ...draft, payment: { method: "sepa-direct-debit" } }],
    ["with another method just chosen", { ...draft, payment: { method: "other" } }],
    ["with words as an amount", { ...draft, prepaidAmount: "abc" }],
    ["with a correction just chosen", { ...draft, typeCode: "384" }],
    ...["Z", "E", "AE", "K", "G", "O"].map((category): [string, Draft] => [`with the VAT category ${category} just chosen`, { ...draft, lines: [{ ...minimal.lines[0], vat: { category } }] }]),
    ...["S", "Z", "E", "AE", "K", "G", "O"].map((category): [string, Draft] => [`that is new, with the VAT category ${category}`, { ...fresh, lines: [{ name: "Example", quantity: "1", unit: "C62", unitPrice: "10", vat: category === "S" ? { category, rate: "19" } : { category } }] }]),
    ["with a delivery without a date", { ...draft, delivery: { address: { country: "FR" } }, lines: [{ ...minimal.lines[0], vat: { category: "K" } }] }],
    ["with no lines", { ...draft, lines: [] }],
    ["with nothing", {}],
  ])("draws an invoice %s", async (_, unfinished) => {
    drawn(await work.previewPages(unfinished, "de", letter))
  })

  it("names the setting that cannot be used", async () => {
    expect(await work.previewPages(draft, "de", { ...letter, footerText: "🙂" })).toMatchObject({ status: "design", setting: "footerText" })
    expect(await work.createPdf(draft, { language: "de", design: { ...letter, footerText: "1\n2\n3\n4\n5\n6" } })).toMatchObject({ status: "design", setting: "footerText" })
  })

  it("says which characters of the invoice cannot be drawn", async () => {
    expect(await work.previewPages({ ...draft, notes: ["発票"] }, "de", letter)).toEqual({ status: "refused", refusal: { reason: "characters", characters: ["発", "票"] } })
  })
})

describe("a logo", () => {
  it("is taken as PNG or JPEG", async () => {
    expect(await work.checkLogo(logo)).toBeUndefined()
    expect(await work.checkLogo(await readLogo(join(import.meta.dirname, "../../../packages/core/test/fixtures/logo/cmyk.jpg")))).toBeUndefined()
  })

  it("is refused if it is something else or damaged", async () => {
    const path = join(dir, "logo.png")
    await writeFile(path, "no picture")
    expect(await work.checkLogo(await readLogo(path))).toMatchObject({ status: "design", setting: "logo" })
    await writeFile(path, LOGO.slice(0, -30))
    expect(await work.checkLogo(await readLogo(path))).toMatchObject({ status: "design", setting: "logo" })
    await expect(readLogo(join(dir, "logo.svg"))).rejects.toThrow(".png or .jpg")
  })
})

describe("the settings", () => {
  it("are a letter without logo and colour until they are changed, and survive a restart", async () => {
    const file = join(dir, "kept", "design.json")
    const store = createDesignStore(file)
    expect(store.get()).toEqual(letter)
    const design: Design = { version: 1, layout: "banner", logo, accentColor: "#1f5c46", footerText: "Example" }
    store.set(letter)
    store.set(design)
    store.flush()
    expect(createDesignStore(file).get()).toEqual(design)
    expect(await readdir(join(dir, "kept"))).toEqual(["design.json"])
  })

  it("start afresh if the file is damaged or from a newer version", async () => {
    const file = join(dir, "damaged.json")
    for (const content of ["{", '{"version":2,"layout":"letter"}', '{"version":1,"layout":"other"}', '{"version":1,"layout":"letter","accentColor":"red"}', '{"version":1,"layout":"letter","extra":true}', "null"]) {
      await writeFile(file, content)
      expect(createDesignStore(file).get()).toEqual(letter)
      expect(await readFile(file, "utf8")).toBe(content)
    }
  })

  it("refuse what is not a design", () => {
    expect(() => createDesignStore(join(dir, "never.json")).set({ layout: "letter" })).toThrow()
  })
})

it("the PDF of somebody else's invoice does not get the user's design", async () => {
  const created = await work.create(draft, "cii")
  if (created.status !== "created") throw new Error(created.status)
  const prepared = await work.preparePdf(new TextEncoder().encode(created.xml), { language: "de" })
  if (prepared.status !== "ready") throw new Error(prepared.status)
  expect((await readInvoice(prepared.pdf)).invoice.number).toBe(minimal.number)
  expect(Buffer.from(prepared.pdf).includes("/Logo")).toBe(false)
})
