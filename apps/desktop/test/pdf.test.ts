// ZUGFeRD PDFs, with the real engine: from the form, from an existing invoice, and through the MCP server.
import { link, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import type { InvoiceInput } from "beleglint/create"
import { readInvoice } from "beleglint/read"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { listAttachments } from "../../../packages/core/src/pdf/extract.ts"
import { minimal } from "../../../packages/core/test/helpers/invoices.ts"
import { startMcp } from "../src/main/mcp-http.ts"
import type { PageSource } from "../src/main/pdf.ts"
import { saveAs } from "../src/main/save.ts"
import { work } from "../src/main/work.ts"
import type { Draft, PreparedPdf, ReadyPdf } from "../src/shared/types.ts"

const fixture = (name: string) => readFile(join(import.meta.dirname, "../../../packages/core/test/fixtures/pdf", name))

const { dialog } = vi.hoisted(() => ({ dialog: { showSaveDialog: vi.fn(), showMessageBox: vi.fn() } }))
vi.mock("electron", () => ({ dialog }))

const bytesOf = (text: string) => new TextEncoder().encode(text)
const xmlOf = async (syntax: "ubl" | "cii", more: Partial<InvoiceInput> = {}) => {
  const created = await work.create({ ...minimal, ...more } as unknown as Draft, syntax)
  if (created.status !== "created") throw new Error(JSON.stringify(created))
  return created.xml
}
const ready = (prepared: PreparedPdf): ReadyPdf => {
  if (prepared.status !== "ready") throw new Error(JSON.stringify(prepared).slice(0, 2000))
  return prepared
}
/** BR-CO-15: the total is not the sum. */
const broken = (xml: string) => xml.replace(/(<(?:ram:GrandTotalAmount|cbc:TaxInclusiveAmount)[^>]*>)[^<]*/, "$1999999.00")
const drawn = async (): Promise<Uint8Array> => {
  const own = await work.createPdf(minimal as unknown as Draft, { language: "en" })
  if (own.status !== "written") throw new Error(own.status)
  return own.pdf
}

let dir: string
beforeAll(async () => void (dir = await mkdtemp(join(tmpdir(), "beleglint-pdf-"))))
afterAll(() => rm(dir, { recursive: true }))

describe("a new invoice", () => {
  it.each<PageSource>([{ language: "de" }, { language: "en" }])("is drawn, and the PDF passes the rules (%o)", async (pages) => {
    const created = await work.createPdf(minimal as unknown as Draft, pages)
    expect(created).toMatchObject({ status: "written", changes: [], warnings: [] })
    const result = await work.validate((created as { pdf: Uint8Array }).pdf, {})
    expect(result).toMatchObject({ ok: true, report: { valid: true, complete: true, document: { source: "pdf", syntax: "cii" } } })
  })

  it("goes into a PDF of the user, in place of the invoice there", async () => {
    const created = await work.createPdf({ ...minimal, number: "NEW-1" } as unknown as Draft, { pdf: await drawn() })
    expect(created).toMatchObject({ status: "written", changes: [expect.stringContaining("Replaced the invoice")] })
    expect((await readInvoice((created as { pdf: Uint8Array }).pdf)).invoice.number).toBe("NEW-1")
  })

  it("goes into a PDF of LibreOffice", async () => {
    const created = await work.createPdf(minimal as unknown as Draft, { pdf: await fixture("libreoffice.pdf") })
    expect(created.status).toBe("written")
    expect(await work.validate((created as { pdf: Uint8Array }).pdf, {})).toMatchObject({ ok: true, report: { valid: true } })
  })

  it("is not drawn if the rules reject it", async () => {
    const { buyerReference: _, ...rest } = minimal as unknown as Record<string, unknown>
    expect(await work.createPdf(rest, { language: "de" })).toMatchObject({ status: "rejected" })
  })

  it("says why the user's PDF does not work", async () => {
    expect(await work.createPdf(minimal as unknown as Draft, { pdf: await fixture("reportlab-helvetica.pdf") })).toMatchObject({ status: "unsuitable", reason: "conformance", problems: expect.arrayContaining([expect.objectContaining({ code: "font-not-embedded" })]) })
    expect(await work.createPdf(minimal as unknown as Draft, { pdf: bytesOf("no PDF") })).toMatchObject({ status: "unsuitable", reason: "pdf" })
  })

  it("names the characters that cannot be drawn", async () => {
    const result = await work.createPdf({ ...minimal, notes: ["発票"] } as unknown as Draft, { language: "de" })
    expect(result).toEqual({ status: "refused", refusal: { reason: "characters", characters: ["発", "票"] } })
  })
})

describe("an existing invoice", () => {
  it("goes into the PDF byte for byte if it is CII", async () => {
    const xml = bytesOf(await xmlOf("cii"))
    const prepared = ready(await work.preparePdf(xml, { language: "de" }))
    expect(prepared.converted).toBeUndefined()
    const [file] = await listAttachments(prepared.pdf)
    expect(Buffer.from(file!.bytes).equals(xml)).toBe(true)
  })

  it("is converted from UBL, and says so if nothing is lost", async () => {
    const { converted, pdf } = ready(await work.preparePdf(bytesOf(await xmlOf("ubl")), { language: "de" }))
    expect(converted).toMatchObject({ differences: [], questions: [], changed: [], report: { valid: true, complete: true } })
    expect(await work.validate(pdf, {})).toMatchObject({ ok: true, report: { valid: true } })
  })

  it("reports what UBL says and CII cannot", async () => {
    const { converted } = ready(await work.preparePdf(bytesOf(await lossy()), { language: "de" }))
    expect(converted!.differences.length).toBeGreaterThan(0)
    expect(converted).toMatchObject({ questions: [], changed: ["due"] })
  })

  it("reports what the original leaves open", async () => {
    // Two due dates; the other one is in the payment terms.
    const xml = (await lossy()).replace(/(?=<cbc:InvoiceTypeCode>)/, "<cbc:DueDate>2026-12-30</cbc:DueDate>")
    const { converted } = ready(await work.preparePdf(bytesOf(xml), { language: "de" }))
    expect(converted).toMatchObject({ questions: [{ topic: "due", kind: "conflict" }] })
  })

  it.each(["ubl", "cii"] as const)("gives no PDF if %s breaks the rules", async (syntax) => {
    const xml = broken(await xmlOf(syntax))
    expect(await work.preparePdf(bytesOf(xml), { language: "de" })).toMatchObject({ status: "invalid", isConverted: false, report: { valid: false } })
  })

  it("gives no PDF without rules, of a PDF, or of something else", async () => {
    const unknown = (await xmlOf("cii")).replace(/urn:cen\.eu:en16931:2017[^<]*/, "urn:example:other")
    expect(await work.preparePdf(bytesOf(unknown), { language: "de" })).toMatchObject({ status: "unchecked", error: { kind: "NoMatchingRuleSet" } })
    expect(await work.preparePdf(await drawn(), { language: "de" })).toMatchObject({ status: "failed" })
    expect(await work.preparePdf(bytesOf("no XML"), { language: "de" })).toMatchObject({ status: "unchecked" })
  })
})

/** A valid UBL invoice whose due date stands where EN 16931 has no field for it. */
const lossy = async () =>
  (await xmlOf("ubl")).replace(/<cbc:DueDate>[^<]*<\/cbc:DueDate>/, "").replace(/<cac:PaymentTerms>[^]*?<\/cac:PaymentTerms>|(?=<cac:TaxTotal>)/, "<cac:PaymentTerms><cbc:Note>Soon</cbc:Note><cbc:PaymentDueDate>2026-12-31</cbc:PaymentDueDate></cac:PaymentTerms>")

describe("saving", () => {
  const window = {} as never
  const save = (name: string, sources: ReadonlyArray<string> = []) => {
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: join(dir, name) })
    return saveAs(window, join(dir, name), "new", "en", sources)
  }
  const { platform } = process
  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform })
    vi.clearAllMocks()
  })
  const on = (value: string) => Object.defineProperty(process, "platform", { value })

  it("writes a new file without another question", async () => {
    expect(await save("a.pdf")).toEqual({ status: "saved", path: join(dir, "a.pdf") })
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
  })
  it("asks on Linux before it replaces a file", async () => {
    on("linux")
    await writeFile(join(dir, "b.pdf"), "old")
    dialog.showMessageBox.mockResolvedValueOnce({ response: 0 })
    expect(await save("b.pdf")).toEqual({ status: "cancelled" })
    expect(await readFile(join(dir, "b.pdf"), "utf8")).toBe("old")
    dialog.showMessageBox.mockResolvedValueOnce({ response: 1 })
    expect((await save("b.pdf")).status).toBe("saved")
    expect(await readFile(join(dir, "b.pdf"), "utf8")).toBe("new")
  })
  it("leaves the question to the dialog elsewhere, which has asked it", async () => {
    on("win32")
    await writeFile(join(dir, "c.pdf"), "old")
    expect((await save("c.pdf")).status).toBe("saved")
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
  })
  it("never replaces the file it was made from, also through a link", async () => {
    on("darwin")
    const source = join(dir, "source.pdf")
    await writeFile(source, "old")
    await symlink(source, join(dir, "symbolic.pdf"))
    await link(source, join(dir, "hard.pdf"))
    for (const name of ["source.pdf", "symbolic.pdf", "hard.pdf"]) expect((await save(name, [source])).status).toBe("failed")
    expect(await readFile(source, "utf8")).toBe("old")
  })
})

describe("create_pdf", () => {
  let http: Server
  let client: Client
  beforeAll(async () => {
    http = await startMcp({ version: "0", engine: work, openDraft: () => {}, onCall: () => {} }, 0, "test-token")
    client = new Client({ name: "test", version: "0" })
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { Authorization: "Bearer test-token" } } }))
  })
  afterAll(async () => {
    await client.close()
    http.closeAllConnections()
    http.close()
  })
  const call = async (args: Record<string, unknown>) => {
    const result = await client.callTool({ name: "create_pdf", arguments: args })
    const [content] = result.content as Array<{ text: string }>
    return { isError: result.isError === true, text: content!.text }
  }
  const file = async (name: string, content: string | Uint8Array) => {
    await writeFile(join(dir, name), content)
    return join(dir, name)
  }

  it("saves a PDF as a new file, and never replaces one", async () => {
    const path = await file("cii.xml", await xmlOf("cii"))
    const saveTo = join(dir, "cii.pdf")
    const created = await call({ path, language: "de", saveTo })
    expect(created.isError, created.text).toBe(false)
    expect(JSON.parse(created.text)).toMatchObject({ savedTo: saveTo, pdfa: "PDF/A-3b" })
    const before = await readFile(saveTo)
    expect(await work.validate(before, {})).toMatchObject({ ok: true, report: { valid: true } })
    expect((await call({ path, language: "en", saveTo })).isError).toBe(true)
    // Nor the PDF with the pages.
    expect((await call({ path, pages: saveTo, saveTo })).isError).toBe(true)
    expect((await readFile(saveTo)).equals(before)).toBe(true)
  })

  it("saves nothing before the user agrees to the differences", async () => {
    const path = await file("lossy.xml", await lossy())
    const saveTo = join(dir, "lossy.pdf")
    const refused = await call({ path, language: "de", saveTo })
    expect(refused.isError).toBe(true)
    expect(JSON.parse(refused.text).differences.length).toBeGreaterThan(0)
    expect(JSON.parse(refused.text).paymentWarnings).toEqual([expect.stringContaining("due date")])
    await expect(readFile(saveTo)).rejects.toThrow()
    const agreed = await call({ path, language: "de", saveTo, acceptDifferences: JSON.parse(refused.text).approval })
    expect(agreed.isError, agreed.text).toBe(false)
    expect(JSON.parse(agreed.text).differences).toEqual(JSON.parse(refused.text).differences)
  })

  it("asks again if the invoice has changed since", async () => {
    const path = await file("changing.xml", await lossy())
    const saveTo = join(dir, "changing.pdf")
    const { approval } = JSON.parse((await call({ path, language: "de", saveTo })).text)
    await writeFile(path, (await lossy()).replace("2026-12-31", "2027-02-27"))
    const again = await call({ path, language: "de", saveTo, acceptDifferences: approval })
    expect(again.isError).toBe(true)
    expect(JSON.stringify(JSON.parse(again.text).differences)).toContain("2027-02-27")
    expect(JSON.parse(again.text).approval).not.toBe(approval)
    await expect(readFile(saveTo)).rejects.toThrow()
  })

  it("leaves more differences than it lists to the app", async () => {
    const reference = "<cac:AdditionalDocumentReference><cbc:ID>1</cbc:ID><cbc:IssueDate>2026-01-01</cbc:IssueDate></cac:AdditionalDocumentReference>"
    const path = await file("many.xml", (await lossy()).replace("<cac:AccountingSupplierParty>", `${reference.repeat(201)}$&`))
    const result = await call({ path, language: "de", saveTo: join(dir, "many.pdf") })
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.text)).toMatchObject({ error: expect.stringContaining("Check tab"), omittedDifferences: expect.any(Number) })
    expect(JSON.parse(result.text).approval).toBeUndefined()
  })

  it("refuses invalid invoices, unsuitable PDFs and other paths", async () => {
    const path = await file("good.xml", await xmlOf("cii"))
    const bad = await file("bad.xml", broken(await xmlOf("cii")))
    const pages = await file("font.pdf", await fixture("reportlab-helvetica.pdf"))
    const saveTo = join(dir, "none.pdf")
    expect(JSON.parse((await call({ path: bad, language: "de", saveTo, acceptDifferences: "x" })).text)).toMatchObject({ valid: false, error: expect.stringContaining("no PDF") })
    expect(JSON.parse((await call({ path, pages, saveTo })).text).problems[0]).toMatchObject({ code: "font-not-embedded" })
    for (const args of [
      { path, saveTo },
      { path: await file("xml-as.pdf", await xmlOf("cii")), language: "de", saveTo },
      { path, language: "de", pages, saveTo },
      { path, pages: path, saveTo },
      { path, language: "de", saveTo: join(dir, "none.xml") },
      { path, language: "de", saveTo: "none.pdf" },
      { path: "good.xml", language: "de", saveTo },
    ])
      expect((await call(args)).isError, JSON.stringify(args)).toBe(true)
    await expect(readFile(saveTo)).rejects.toThrow()
  })
})
