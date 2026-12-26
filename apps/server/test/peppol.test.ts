// Peppol invoices, with rules that are made up. The real ones are not in this repository; peppol.sh uses them.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest"
import { rules } from "../../../packages/core/test/helpers/peppol.ts"
import { ciiWith, enoughTime, invoice as created, launch, note, smallSizes, start, ubl, until, type Running } from "./helpers/server.ts"

const NAME = "PEPPOL-EN16931-UBL.sch"
const invoice = ubl.replace(/(<cbc:CustomizationID>)[^<]*/, "$1urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0")
const wrong = invoice.replace(/<cbc:ID>[^<]*/, "<cbc:ID>wrong")
const root = mkdtempSync(join(tmpdir(), "beleglint-server-peppol-"))
afterAll(() => rmSync(root, { recursive: true }))
const directory = (name: string, files: Record<string, string>) => {
  const path = join(root, name)
  mkdirSync(path)
  for (const [file, content] of Object.entries(files)) writeFileSync(join(path, file), content)
  return path
}

describe("with the rules of the operator", () => {
  let server: Running
  let path: string
  beforeAll(async () => {
    path = directory("both", { "PEPPOL-EN16931-UBL-3.0.22.sch": rules("3.0.22"), "PEPPOL-EN16931-UBL-3.1.0.sch": rules("3.1.0") })
    server = await start({ ...smallSizes, BELEGLINT_PEPPOL_RULES: path })
  })
  afterAll(() => server.stop())
  const check = async (xml: string, query = "") => (await server.validate(xml, query)).json()

  it("says at the start which versions it has", () => expect(server.printed()).toContain('"peppolRules":["3.0.22-modified","3.1.0-modified"]'))

  it("checks Peppol invoices, by the rules of their date", async () => {
    for (const [date, version] of [["2027-02-21", "3.0.22-modified"], ["2027-02-22", "3.1.0-modified"]] as const) {
      expect(await check(invoice, `?date=${date}`)).toMatchObject({ valid: true, complete: true, ruleSet: { id: "peppol-bis-billing-ubl-invoice", version, title: expect.stringContaining("modified, not the rules as OpenPeppol published them") } })
      const report = await check(wrong, `?date=${date}`)
      expect(report.valid).toBe(false)
      expect(report.findings.map((f: { ruleId: string }) => f.ruleId)).toEqual(["PEPPOL-EN16931-R004"])
    }
  })

  it("lets the client name them, and checks other invoices as before", async () => {
    expect((await check(invoice, "?ruleSet=peppol-bis-billing-ubl-invoice@3.1.0-modified")).ruleSet).toMatchObject({ version: "3.1.0-modified", selection: "manual" })
    expect((await check(ubl)).ruleSet.id).toBe("en16931-ubl-invoice")
    const { error } = await check(invoice, "?ruleSet=peppol")
    expect(error).toMatchObject({ code: "unknown-rule-set", message: expect.stringContaining("peppol-bis-billing-ubl-creditnote@3.1.0-modified") })
  })

  it("keeps the same rules in every worker until it is restarted, also in one that replaces another", async () => {
    writeFileSync(join(path, "PEPPOL-EN16931-UBL-3.0.22.sch"), "changed")
    rmSync(join(path, "PEPPOL-EN16931-UBL-3.1.0.sch"))
    // Needs more memory than the only worker may have, so that is replaced.
    const lines = Array(20_000).fill(created.lines[0])
    const { error } = await (await server.create({ syntax: "cii", zugferd: { language: "de" }, invoice: { ...created, lines } })).json()
    expect(error).toMatchObject({ code: "limit-exceeded", message: expect.stringContaining("memory") })
    await until("the new worker", async () => (await fetch(`${server.url}/health`)).ok)
    for (const version of ["3.0.22-modified", "3.1.0-modified"]) expect(await check(invoice, `?ruleSet=peppol-bis-billing-ubl-invoice@${version}`)).toMatchObject({ valid: true, ruleSet: { version } })
  })
})

it("takes a file that beleglint does not know, and says so", async () => {
  const server = await start({ ...smallSizes, BELEGLINT_PEPPOL_RULES: directory("unknown", { [NAME]: rules("9.1.0") }) })
  expect((await (await server.validate(invoice)).json()).ruleSet.version).toBe("9.1.0-unverified")
  await server.stop()
})

describe("without them", () => {
  let server: Running
  beforeAll(async () => {
    server = await start({ ...enoughTime, BELEGLINT_WORKERS: "1", BELEGLINT_PEPPOL_RULES: "" })
  })
  afterAll(() => server.stop())

  it("says in words of the server what is missing, not in those of the package", async () => {
    const response = await server.validate(invoice)
    expect(response.status).toBe(422)
    const { error } = await response.json()
    expect(error).toMatchObject({ code: "no-matching-rules", message: expect.stringMatching(/This is a Peppol BIS Billing 3 invoice\. This server has no rules for it\..*BELEGLINT_PEPPOL_RULES/) })
    const drawn = await server.post("/v1/create-pdf?language=de", ciiWith(note("中")))
    const { error: other } = await drawn.json()
    expect(other).toMatchObject({ code: "unusable-input", reason: "characters", message: expect.stringMatching(/U\+4E2D\)\. Use \/v1\/embed with a PDF of your own\.$/) })
    const large = await (await server.validate(`<a>${"<b/>".repeat(1_500_000)}</a>`)).json()
    expect(large.error).toEqual({ code: "not-an-invoice", message: "the invoice is too large: it has more than 1,500,000 tags and attributes." })
    for (const { message } of [error, other, large.error]) expect(message).not.toMatch(/--peppol|loadPeppolRules|embedInvoice|maxTags|fonts/)
  })
})

describe("does not start, and says why,", () => {
  it.each([
    ["without the directory", () => join(root, "nowhere"), /nowhere" does not exist\. How to get them/],
    ["with an empty one", () => directory("empty", {}), /no PEPPOL-EN16931-UBL\.sch in "[^"]*empty"\. How/],
    ["with another file", () => directory("other", { "PEPPOL-EN16931-UBL-3.0.22.sch": rules("3.0.22"), [NAME]: "<schema/>" }), /other\/PEPPOL-EN16931-UBL\.sch": this is not OpenPeppol's file/],
    ["with two different files for a version", () => directory("two", { [NAME]: rules("3.1.0"), "PEPPOL-EN16931-UBL-3.1.0.sch": rules("3.1.0", "<!-- -->") }), /two different files for the Peppol rules 3\.1\.0/],
    ["with rules that would not run", () => directory("broken", { [NAME]: rules("3.0.22").replaceAll("pattern>", "patterns>") }), /cannot be used \(BELEGLINT_PEPPOL_RULES\): .*3\.0\.22-modified/],
    [
      "with a file that is too large",
      () => {
        const path = directory("large", { [NAME]: "" })
        truncateSync(join(path, NAME), 8 * 1024 ** 3)
        return path
      },
      /UBL\.sch" is too large to be the Peppol rules/,
    ],
    ...(process.getuid?.() === 0
      ? []
      : [
          [
            "with a file it may not read",
            () => {
              const path = directory("locked", { [NAME]: rules("3.1.0") })
              chmodSync(join(path, NAME), 0)
              return path
            },
            /EACCES: permission denied.*UBL\.sch/,
          ] as const,
        ]),
  ] as const)("%s", async (_, path, reason) => {
    const running = launch({ BELEGLINT_PEPPOL_RULES: path() })
    onTestFinished(() => void running.child.kill())
    const exit = await running.exit
    const { output } = running
    expect(output).toMatch(reason)
    expect(output.trim().split("\n")).toHaveLength(1) // no stack, and it never listened
    expect(exit).toEqual([1, null])
  })
})
