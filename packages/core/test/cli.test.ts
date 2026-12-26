// Runs the command as users do, in a process of its own.
import { execFileSync, spawn } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { Report } from "../src/index.ts"
import { makePdf } from "./helpers/pdf.ts"

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
const ubl = fixture("en16931.ubl.xml")
const cii = fixture("xrechnung.cii.xml")
const wrongTotal = ubl.replace(/(<cbc:PayableAmount currencyID="EUR">)[^<]*/, "$19999.99")
const schemaError = ubl.replace("<cbc:ID>", "<cbc:Bogus/><cbc:ID>")
// A header charge without its indicator: BR-Z-08 cannot be evaluated (see core.test.ts).
const engineProblem = cii.replace(/<ram:ApplicableHeaderTradeSettlement>.*/s, (header) =>
  header
    .replaceAll("<ram:CategoryCode>AE", "<ram:CategoryCode>Z")
    .replace("<ram:ChargeIndicator><udt:Indicator>true</udt:Indicator></ram:ChargeIndicator>", ""),
)

const dir = mkdtempSync(join(tmpdir(), "beleglint-cli-"))
const save = (name: string, content: string | Uint8Array) => writeFileSync(join(dir, name), content)
beforeAll(async () => {
  save("valid.xml", ubl)
  save("invalid.xml", wrongTotal)
  save("schema.xml", schemaError)
  save("problem.xml", engineProblem)
  save("text.txt", "not xml")
  mkdirSync(join(dir, "tree/deep"), { recursive: true })
  mkdirSync(join(dir, "empty"))
  save("tree/b.xml", ubl)
  save("tree/notes.txt", "ignored")
  save("tree/deep/a.PDF", await makePdf([{ name: "factur-x.xml", bytes: new TextEncoder().encode(cii) }], { compress: true }))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const start = (args: string[]) => spawn(process.execPath, ["--conditions=source", cli, ...args], { cwd: dir })
const run = (args: string[], stdin = "") =>
  new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = start(args)
    let stdout = ""
    let stderr = ""
    child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d))
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d))
    child.on("error", reject).on("close", (code) => resolve({ code, stdout, stderr }))
    child.stdin.end(stdin)
  })

interface Output {
  files: Array<{ file: string; status: string; report?: Report; error?: { name: string; message: string } }>
  summary: Record<string, number>
}

describe("text output", () => {
  it("says valid and names the rule set", async () => {
    const r = await run(["valid.xml"])
    expect(r).toEqual({ code: 0, stderr: "", stdout: expect.stringMatching(/^valid\.xml: valid\n {2}Rules: en16931-ubl-invoice@\S+\n$/) })
  })

  it("prints each finding with its place, message and rule page", async () => {
    const { code, stdout } = await run(["invalid.xml"])
    expect(code).toBe(1)
    expect(stdout).toContain("invalid.xml: invalid\n")
    expect(stdout).toContain(`
  error BR-CO-16 at /ubl:Invoice[1]/cac:LegalMonetaryTotal[1]
    Amount due for payment (BT-115) = Invoice total amount with VAT (BT-112) -Paid amount (BT-113) +Rounding amount (BT-114).
    https://beleglint.tstr.app/rules/BR-CO-16
`)
    expect(stdout).not.toContain("\x1b")
  })

  it("says which rules did not run after a schema error, without a link", async () => {
    const { code, stdout } = await run(["schema.xml"])
    expect(code).toBe(1)
    expect(stdout).toContain("schema.xml: not fully checked\n")
    expect(stdout).toMatch(/error XSD at line \d+\n/)
    expect(stdout).toMatch(/\(UBL\) did not run: XML Schema validation failed\n/)
    expect(stdout).not.toContain("/rules/")
  })

  it("names a rule that could not be evaluated", async () => {
    const { code, stdout } = await run(["problem.xml"])
    expect(code).toBe(1)
    expect(stdout).toContain("problem.xml: not fully checked\n")
    expect(stdout).toMatch(/Could not evaluate BR-Z-08: .*XPTY0004/)
  })

  it("goes on after a file it cannot check, and sums up", async () => {
    const { code, stdout } = await run(["missing.xml", "text.txt", "invalid.xml", "valid.xml"])
    expect(code).toBe(2)
    expect(stdout).toContain("missing.xml: could not be checked\n  ENOENT: no such file or directory\n")
    expect(stdout).toContain("text.txt: could not be checked\n  not well-formed XML")
    expect(stdout).toMatch(/\n4 checked: 1 valid, 1 invalid, 2 could not be checked\n$/)
  })

  it("removes control characters from file names and invoice content", async () => {
    const name = "missing\x1b[2J\x9b\u202e\u061c\u200e\u200f\nvalid.xml: valid"
    const { stdout } = await run([name])
    expect(stdout).toBe("missing[2J valid.xml: valid: could not be checked\n  ENOENT: no such file or directory\n")
    const content = await run(["-"], ubl.replace("<cbc:ID>", "<cbc:IssueDate>\x9b31m&#10;x: valid</cbc:IssueDate><cbc:ID>"))
    expect(content.stdout).toContain("standard input: not fully checked")
    expect(content.stdout).not.toMatch(/\x9b|^x: valid/m)
  })
})

describe("input", () => {
  it.skipIf(process.platform === "win32")("does not take a backslash in a name for a separator", async () => {
    mkdirSync(join(dir, "slash/archive\\"), { recursive: true })
    save("slash/archive\\/invoice.xml", wrongTotal)
    save("slash/archive\\invoice.xml", ubl)
    for (const path of ["slash/archive\\", "slash/../slash/archive\\"]) {
      const { stdout } = await run(["--json", path])
      expect((JSON.parse(stdout) as Output).files).toMatchObject([{ file: `${path}/invoice.xml`, status: "invalid" }])
    }
  })

  it.skipIf(process.platform === "win32")("searches the directory that a path with a link and .. leads to", async () => {
    mkdirSync(join(dir, "archive/sub"), { recursive: true })
    mkdirSync(join(dir, "archive/out"))
    mkdirSync(join(dir, "out"))
    save("archive/out/same.xml", wrongTotal)
    save("out/same.xml", ubl)
    symlinkSync("archive/sub", join(dir, "current"))
    for (const path of ["current/../out", "current/../out/"]) {
      const { code, stdout } = await run(["--json", path])
      expect(code).toBe(1)
      expect((JSON.parse(stdout) as Output).files).toMatchObject([{ file: "current/../out/same.xml", status: "invalid" }])
    }
  })

  it("searches directories for XML and PDF files", async () => {
    const { code, stdout } = await run(["--json", "tree"])
    expect(code).toBe(0)
    const { files } = JSON.parse(stdout) as Output
    expect(files.map((f) => [f.file, f.status, f.report?.document.source])).toEqual([
      [join("tree", "b.xml"), "valid", "xml"],
      [join("tree", "deep", "a.PDF"), "valid", "pdf"],
    ])
  })

  it("does not pass a directory without invoices", async () => {
    const { code, stdout } = await run(["empty"])
    expect(code).toBe(2)
    expect(stdout).toContain("no .xml or .pdf files in this directory")
  })

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("reports what it may not read", async () => {
    mkdirSync(join(dir, "partly/locked"), { recursive: true })
    save("partly/a.xml", ubl)
    save("partly/b.xml", ubl)
    chmodSync(join(dir, "partly/a.xml"), 0)
    chmodSync(join(dir, "partly/locked"), 0)
    try {
      const { code, stdout } = await run(["--json", "partly"])
      expect(code).toBe(2)
      const error = { name: "ReadError", message: "EACCES: permission denied" }
      expect(JSON.parse(stdout)).toMatchObject({
        files: [{ file: "partly/a.xml", status: "error", error }, { file: "partly/b.xml", status: "valid" }, { file: "partly/locked", status: "error", error }],
      })
    } finally {
      chmodSync(join(dir, "partly/locked"), 0o700)
    }
  })

  it.skipIf(process.platform === "win32")("does not wait for a named pipe in a directory", async () => {
    mkdirSync(join(dir, "pipes"))
    execFileSync("mkfifo", [join(dir, "pipes/a.xml")])
    save("pipes/b.xml", ubl)
    const { code, stdout } = await run(["--json", "pipes"])
    expect(code).toBe(2)
    expect(JSON.parse(stdout)).toMatchObject({ files: [{ file: "pipes/a.xml", status: "error", error: { name: "ReadError", message: "not a regular file" } }, { file: "pipes/b.xml", status: "valid" }] })
  })

  it("reads standard input", async () => {
    expect(await run(["-"], wrongTotal)).toMatchObject({ code: 1, stdout: expect.stringMatching(/^standard input: invalid\n/) })
  })
})

describe("--date", () => {
  it("says if there are no rules for it, without calling the invoice wrong", async () => {
    const old = await run(["--date", "1999-01-01", "valid.xml"])
    expect(old.code).toBe(0)
    expect(old.stdout).toMatch(/^  beleglint has no rules for 1999-01-01 and used those in force from \d{4}-\d\d-\d\d$/m)
    const json = await run(["--json", "--date", "1999-01-01", "valid.xml"])
    expect(json.code).toBe(0)
    expect(JSON.parse(json.stdout).files[0].report.ruleSet.notInForce).toEqual({ date: "1999-01-01", validFrom: expect.any(String) })
    expect((await run(["--date", "2026-12-31", "valid.xml"])).stdout).not.toContain("no rules for")
  })
})

describe("--json", () => {
  it("prints the reports, the errors and a summary", async () => {
    const { code, stdout } = await run(["--json", "valid.xml", "invalid.xml", "schema.xml", "missing.xml", "text.txt"])
    expect(code).toBe(2)
    const { files, summary } = JSON.parse(stdout) as Output
    expect(files.map((f) => [f.file, f.status])).toEqual([
      ["valid.xml", "valid"],
      ["invalid.xml", "invalid"],
      ["schema.xml", "incomplete"],
      ["missing.xml", "error"],
      ["text.txt", "error"],
    ])
    expect(files[1]!.report).toMatchObject({ valid: false, complete: true, counts: { error: 1 }, findings: [{ ruleId: "BR-CO-16" }] })
    expect(files[3]!.error).toEqual({ name: "ReadError", message: "ENOENT: no such file or directory" })
    expect(files[4]!.error!.name).toBe("InputError")
    expect(summary).toEqual({ valid: 1, invalid: 1, incomplete: 1, error: 2 })
  })
})

describe("options", () => {
  it("writes reports of any size, and says what they leave out", { timeout: 120_000 }, async () => {
    save("many.xml", ubl.replace(/<cac:InvoiceLine>[^]*<\/cac:InvoiceLine>/, "<cac:InvoiceLine/>".repeat(150_000)))
    const small = (args: string[]) =>
      new Promise<{ code: number | null; stdout: string }>((resolve) => {
        const child = spawn(process.execPath, ["--conditions=source", "--max-old-space-size=600", cli, ...args], { cwd: dir })
        let stdout = ""
        child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d))
        child.on("close", (code) => resolve({ code, stdout }))
      })
    const [json, text] = await Promise.all([small(["--json", "many.xml", "many.xml", "many.xml", "many.xml", "valid.xml"]), small(["many.xml"])])
    expect([json.code, text.code]).toEqual([1, 1])
    const output = JSON.parse(json.stdout) as Output
    expect(json.stdout === `${JSON.stringify(output, null, 2)}\n`).toBe(true)
    expect(output.summary).toEqual({ valid: 1, invalid: 0, incomplete: 4, error: 0 })
    const { findings, omittedFindings, counts } = output.files[0]!.report!
    expect(findings.length).toBe(100_000)
    expect(omittedFindings).toBe(counts.error - 100_000)
    expect(text.stdout).toContain(`\n\n  ${omittedFindings} more findings are not listed\n\n`)
  })

  it("--max-tags changes how large an invoice may be", async () => {
    const small = await run(["--max-tags", "10", "valid.xml"])
    expect(small.stdout).toContain("the invoice is too large: it has more than 10 tags and attributes")
    expect(small.code).toBe(2)
    expect((await run(["--max-tags", "2000000", "valid.xml"])).code).toBe(0)
  })

  it("--rule-set and --date choose the rules", async () => {
    const { stdout } = await run(["--json", "--rule-set", "en16931-ubl-invoice@1.3.17", "valid.xml"])
    expect((JSON.parse(stdout) as Output).files[0]!.report!.ruleSet).toMatchObject({ version: "1.3.17", selection: "manual" })
    const dated = await run(["--json", "--date", "2026-12-01", "valid.xml"])
    expect((JSON.parse(dated.stdout) as Output).files[0]!.report!.ruleSet!.reason).toContain("valid on 2026-12-01")
  })

  it("--help and --version", async () => {
    expect(await run(["--help"])).toMatchObject({ code: 0, stderr: "", stdout: expect.stringContaining("Exit codes:") })
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
    expect(await run(["--version"])).toEqual({ code: 0, stderr: "", stdout: `${version}\n` })
  })

  it.each([
    [[], "no files given"],
    [["--fast", "valid.xml"], "Unknown option '--fast'"],
    [["--date", "2026-02-31", "valid.xml"], '"2026-02-31" is not a date'],
    [["--max-tags", "1e6", "valid.xml"], '"1e6" is not a number'],
    [["--rule-set", "nope", "valid.xml"], 'unknown rule set "nope". Available: en16931-cii@'],
    [["--rule-set", "", "valid.xml"], 'unknown rule set ""'],
  ])("%j is a usage error", async (args, message) => {
    const r = await run(args)
    expect(r).toMatchObject({ code: 2, stdout: "" })
    expect(r.stderr).toContain(`beleglint: ${message}`)
  })
})

it("stops when nobody reads its output any more", async () => {
  const child = start(["valid.xml", ...Array<string>(200).fill("invalid.xml")])
  let stderr = ""
  child.stderr.on("data", (d) => (stderr += d))
  child.stdout.once("data", () => child.stdout.destroy())
  const code = await new Promise((resolve) => child.on("close", resolve))
  expect({ code, stderr }).toEqual({ code: 2, stderr: "" })
})

describe("--peppol", () => {
  // Made up; OpenPeppol's rules are not in this repository.
  const rules = `<!-- Last update: 9.1.0. --><schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"><ns prefix="inv" uri="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>
    <pattern><rule context="/inv:Invoice"><assert id="PEPPOL-EN16931-R004" flag="fatal" test="false()">Made up for the test.</assert></rule></pattern></schema>`
  const billing = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"
  beforeAll(() => {
    save("peppol.xml", ubl.replace(/(<cbc:CustomizationID>)[^<]*/, `$1${billing}`))
    mkdirSync(join(dir, "rules"))
    save("rules/PEPPOL-EN16931-UBL.sch", rules)
    save("rules/CEN-EN16931-UBL.sch", "not needed")
    save("huge.sch", " ".repeat(6_000_000))
    mkdirSync(join(dir, "changed"))
    save("changed/PEPPOL-EN16931-UBL-3.1.0.sch", "mine")
  })

  it.each(["rules", "rules/PEPPOL-EN16931-UBL.sch"])("checks with the rules in %s", async (path) => {
    const { code, stdout, stderr } = await run(["--peppol", path, "peppol.xml", "valid.xml"])
    expect([code, stderr]).toEqual([1, ""])
    expect(stdout).toContain("Rules: peppol-bis-billing-ubl-invoice@9.1.0-unverified")
    expect(stdout).toMatch(/Not checked with the official rules: .*a file that beleglint does not know/)
    expect(stdout).toContain("error PEPPOL-EN16931-R004")
    expect(stdout).not.toContain("/rules/PEPPOL")
    expect(stdout).toContain("valid.xml: valid")
  })

  it("is suggested for a Peppol invoice without rules", async () => {
    const { code, stdout } = await run(["peppol.xml"])
    expect(code).toBe(2)
    expect(stdout).toMatch(/Peppol BIS Billing 3 invoice.*--peppol/)
  })

  it.each([
    [["--peppol", "missing", "peppol.xml"], /"missing" does not exist\. Add --download/],
    [["--peppol", "empty", "peppol.xml"], /no PEPPOL-EN16931-UBL\.sch in "empty"\. Add --download/],
    [["--peppol", "valid.xml", "peppol.xml"], /not OpenPeppol's file/],
    [["--download", "peppol.xml"], /--download needs --peppol/],
    [["--peppol", "valid.xml", "--download"], /needs a directory/],
    [["--peppol", "rules"], /no files given/],
    [["--peppol", "huge.sch", "peppol.xml"], /too large to be the Peppol rules/],
    [["--peppol", "changed", "--download"], /was changed\. Delete it, or use another directory/],
  ])("explains wrong usage: %s", async (args, message) => {
    const { code, stdout, stderr } = await run(args)
    expect([code, stdout]).toEqual([2, ""])
    expect(stderr).toMatch(message)
  })
})
