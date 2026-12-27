// beleglint read, create and convert, run as users do.
import { execFileSync, spawn, spawnSync } from "node:child_process"
import { chmodSync, closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import * as nodeModule from "node:module"
import { tmpdir } from "node:os"
import { join, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, beforeEach, describe, expect, it } from "vitest"
import { DECIMALS } from "../src/cli/commands.ts"
import { validate } from "../src/index.ts"
import { extractInvoiceFromPdf } from "../src/pdf/extract.ts"
import { compareInvoices, readInvoice } from "../src/read.ts"
import { core, full, minimal, peppol } from "./helpers/invoices.ts"
import { makePdf } from "./helpers/pdf.ts"
import { rules } from "./helpers/peppol.ts"
import { fixture, write } from "./helpers/read.ts"

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
const root = mkdtempSync(join(tmpdir(), "beleglint commands ä-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let dir = root
let n = 0
beforeEach(() => mkdirSync((dir = join(root, String(n++)))))
const save = (name: string, content: string | Uint8Array) => writeFileSync(join(dir, name), content)
const load = (name: string) => readFileSync(join(dir, name), "utf8")

/** @param setup code that runs before the command, to stop it at a certain step */
const start = (args: string[], setup = "") => spawn(process.execPath, ["--conditions=source", `--import=data:text/javascript,${encodeURIComponent(setup)}`, cli, ...args], { cwd: dir })
const run = (args: string[], stdin: string | Uint8Array = "", setup = "") =>
  new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = start(args, setup)
    let [stdout, stderr] = ["", ""]
    child.stdout.setEncoding("utf8").on("data", (d) => (stdout += d))
    child.stderr.setEncoding("utf8").on("data", (d) => (stderr += d))
    child.stdin.on("error", () => {}) // it may end without reading
    child.on("error", reject).on("close", (code) => resolve({ code, stdout, stderr }))
    child.stdin.end(stdin)
  })
const json = (value: unknown) => JSON.stringify(value, (_, v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString("base64") : v))
const ubl = await write(minimal, "ubl")
const withUnmapped = ubl.replace("<cbc:BuyerReference>", "<cbc:UUID>MARK\x9b31m\u202e</cbc:UUID><cbc:BuyerReference>")

describe("read", () => {
  it("prints what readInvoice returns, with files as Base64", async () => {
    const xml = await write(full, "ubl")
    const { code, stdout, stderr } = await run(["read", "-"], xml)
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" })
    expect(JSON.parse(stdout)).toEqual(JSON.parse(json(await readInvoice(xml))))
    expect(JSON.parse(stdout).invoice.attachments[0].content).toBe("VGFnO1N0dW5kZW4KMTs4Cg==")
  })

  it("reads a PDF", async () => {
    save("a.pdf", await makePdf([{ name: "factur-x.xml", bytes: new TextEncoder().encode(await write(minimal, "cii")) }], { compress: true }))
    const { code, stdout } = await run(["read", "a.pdf"])
    expect(code).toBe(0)
    expect(JSON.parse(stdout)).toMatchObject({ document: { source: "pdf" }, invoice: { number: minimal.number } })
  })

  it("ends with 1 if something is in unmapped, and writes the result", async () => {
    save("a.xml", withUnmapped)
    const { code, stdout, stderr } = await run(["read", "a.xml"])
    expect(code).toBe(1)
    expect(JSON.parse(stdout).unmapped).toMatchObject([{ value: "MARK\x9b31m\u202e" }])
    expect(stdout).not.toMatch(/[\x9b\u202e]/)
    expect(stderr).toBe('a.xml: read, but not everything has a place in "invoice" (1 in "unmapped")\n  unmapped "MARK31m" at /ubl:Invoice[1]/cbc:UUID[1] (no-field)\n')
    const quiet = await run(["read", "--json", "a.xml", "-o", "a.json"])
    expect(quiet).toMatchObject({ code: 1, stdout: "" })
    expect(JSON.parse(quiet.stderr)).toEqual({ file: "a.xml", written: true, unmapped: 1 })
    expect(load("a.json")).toBe(stdout)
  })

  it("shows everything that is in unmapped, without invisible characters", async () => {
    const notes = Array.from({ length: 25 }, (_, i) => `<cbc:UUID>N${i}\u061c\u200e\u200f\u2066.</cbc:UUID>`).join("")
    const { code, stdout, stderr } = await run(["read", "-"], ubl.replace("<cbc:BuyerReference>", `${notes}<cbc:BuyerReference>`))
    expect(code).toBe(1)
    for (let i = 0; i < 25; i++) expect(stderr).toContain(`  unmapped "N${i}." at `)
    expect(stdout + stderr).not.toMatch(/\p{Bidi_Control}/u)
    expect(JSON.parse(stdout).unmapped[24].value).toBe("N24\u061c\u200e\u200f\u2066.")
  })

  it("ends with 2 if there is no invoice to read", async () => {
    save("text.txt", "not xml")
    expect(await run(["read", "missing\x1b[2J.xml"])).toEqual({ code: 2, stdout: "", stderr: "missing[2J.xml: could not be read\n  ENOENT: no such file or directory\n" })
    const { code, stdout, stderr } = await run(["read", "--json", "text.txt", "-o", "out.json"])
    expect({ code, stdout }).toEqual({ code: 2, stdout: "" })
    expect(JSON.parse(stderr)).toMatchObject({ file: "text.txt", written: false, error: { name: "InputError" } })
    expect(readdirSync(dir)).toEqual(["text.txt"])
  })

  it("--max-tags changes how large an invoice may be", async () => {
    save("a.xml", ubl)
    for (const command of [["read"], ["convert", "--to", "cii"]]) {
      const small = await run([...command, "--max-tags", "10", "a.xml"])
      expect(small).toMatchObject({ code: 2, stdout: "", stderr: expect.stringContaining("more than 10 tags and attributes") })
      expect((await run([...command, "--max-tags", "2000000", "a.xml"])).code).toBe(0)
      expect(await run([...command, "--max-tags", "1e6", "a.xml"])).toMatchObject({ code: 2, stderr: expect.stringContaining('"1e6" is not a number') })
    }
  })
})

describe("create", () => {
  it("writes the invoice that createInvoice writes", async () => {
    save("full.json", json(full))
    for (const syntax of ["ubl", "cii"] as const) expect(await run(["create", "--syntax", syntax, "full.json"])).toEqual({ code: 0, stdout: await write(full, syntax), stderr: "" })
    expect(await run(["create", "--syntax", "cii", "--profile", "en16931", "-"], json(core))).toEqual({ code: 0, stdout: await write(core, "cii", "en16931"), stderr: "" })
  })

  it("takes what read returns, and JSON from Windows PowerShell", async () => {
    const { stdout } = await run(["read", "-"], await write(full, "cii"))
    const input = JSON.stringify(JSON.parse(stdout).invoice)
    for (const bytes of [Buffer.from(`\ufeff${input}`), Buffer.from(`\ufeff${input}`, "utf16le")]) expect(await run(["create", "--syntax", "cii", "-"], bytes)).toEqual({ code: 0, stderr: "", stdout: await write(full, "cii") })
  })

  it("shows every problem with its path and writes nothing", async () => {
    save("a.json", json({ ...minimal, number: "", "ti\x1b[2Jtle": 1, attachments: [{ id: "A", filename: "a.csv", mimeType: "text/csv", content: "no base64" }], lines: [{ ...minimal.lines[0], unit: "XYZ", quantity: "1,5" }] }))
    const { code, stdout, stderr } = await run(["create", "--syntax", "ubl", "a.json", "-o", "a.xml"])
    expect({ code, stdout }).toEqual({ code: 1, stdout: "" })
    expect(stderr).toMatch(/^a\.json: not created\n {2}The invoice input has problems\.\n/)
    for (const path of ["attachments[0].content", "number", "ti[2Jtle", "lines[0].quantity"]) expect(stderr).toContain(`\n  error ${path}: `)
    const { stderr: problems } = await run(["create", "--syntax", "ubl", "--json", "a.json", "-o", "a.xml"])
    expect(JSON.parse(problems)).toMatchObject({ file: "a.json", written: false, error: { name: "InvoiceInputError" }, issues: expect.arrayContaining([expect.objectContaining({ path: ["lines", 0, "quantity"] })]) })
    // Only a file is wrong.
    expect(await run(["create", "--syntax", "ubl", "-"], json({ ...minimal, attachments: [{ id: "A", filename: "a.csv", mimeType: "text/csv", content: 5 }] }))).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("attachments[0].content") })
    expect(readdirSync(dir)).toEqual(["a.json"])
  })

  it("shows the rules that reject the invoice", async () => {
    const { code, stdout, stderr } = await run(["create", "--syntax", "ubl", "-"], json({ ...minimal, currency: "XXY" }))
    expect({ code, stdout }).toEqual({ code: 1, stdout: "" })
    expect(stderr).toMatch(/^standard input: not created\n {2}The invoice breaks official rules\.\n {2}error currency: .*\[BR-CL-04\]\n/)
    // A warning does not.
    const warned = await run(["create", "--syntax", "ubl", "-"], json({ ...minimal, lines: [{ ...minimal.lines[0], unit: "QQQ" }] }))
    expect(warned).toMatchObject({ code: 0, stdout: expect.stringContaining('unitCode="QQQ"'), stderr: expect.stringMatching(/^standard input: created, with remarks\n {2}warning lines\[0\]\.unit: .*\[BR-CL-23\]\n$/) })
  })

  it("does not round a number with many digits", async () => {
    const input = json({ ...minimal, lines: [{ ...minimal.lines[0], quantity: 1, unitPrice: "PRICE" }] })
    for (const price of ["12345678901234.5678", "0.00000012", "100.50"]) {
      const { code, stdout } = await run(["create", "--syntax", "ubl", "-"], input.replace('"PRICE"', price))
      expect(code).toBe(0)
      expect(Number((await readInvoice(stdout)).invoice.lines[0]!.unitPrice)).toBe(Number(price))
      if (price.length > 15) expect(stdout).toContain(`>${price}<`)
      const escaped = input.replace('"PRICE"', price).replace('"unitPrice"', '"\\u0075nit\\u0050rice"')
      expect((await run(["create", "--syntax", "ubl", "-"], escaped)).stdout).toBe(stdout)
    }
  })

  it("knows every decimal field", () => {
    const types = readFileSync(new URL("../src/create/types.ts", import.meta.url), "utf8")
    // The days of a discount are a whole number, for which JavaScript is exact enough.
    expect([...new Set([...types.matchAll(/(\w+)\??: Decimal\b/g)].map((m) => m[1]).filter((name) => name !== "days"))].sort()).toEqual([...DECIMALS].sort())
  })

  it("rejects a number that is too small, and one in place of a text or file", async () => {
    const input = json({ ...minimal, number: "NUMBER", note: '"quantity": 1234567890123456', buyerReference: ":1234567890123456", attachments: [{ id: "A", filename: "a.csv", mimeType: "text/csv", content: "NUMBER" }], lines: [{ ...minimal.lines[0], unitPrice: "PRICE" }] })
    const { code, stdout, stderr } = await run(["create", "--syntax", "ubl", "--json", "-"], input.replace('"PRICE"', "1e-400").replaceAll('"NUMBER"', "1234567890123456"))
    expect({ code, stdout }).toEqual({ code: 1, stdout: "" })
    const paths = (JSON.parse(stderr) as { issues: { path: unknown[] }[] }).issues.map((i) => i.path.join("."))
    for (const path of ["number", "attachments.0.content", "lines.0.unitPrice"]) expect(paths).toContain(path)
    // A text that looks like the end of a key, in JSON with line breaks.
    const text = { ...minimal, buyerReference: ":1234567890123456" }
    expect(await run(["create", "--syntax", "ubl", "-"], JSON.stringify(text, null, 2))).toEqual({ code: 0, stdout: await write(text, "ubl"), stderr: "" })
  })

  it("ends with 2 if the input is not JSON", async () => {
    for (const input of ["{", "", Buffer.from([0x22, 0xff, 0x22])]) expect(await run(["create", "--syntax", "ubl", "-"], input)).toMatchObject({ code: 2, stdout: "", stderr: expect.stringContaining("standard input: not created\n  not JSON in UTF-8: ") })
    expect(await run(["create", "--syntax", "ubl", "-"], "[]")).toMatchObject({ code: 1, stdout: "" })
  })
})

describe("convert", () => {
  it("converts in both directions without a difference", async () => {
    const { payee: _, ...input } = full
    for (const [from, to] of [["ubl", "cii"], ["cii", "ubl"]] as const) {
      const source = await write(input, from)
      const { code, stdout, stderr } = await run(["convert", "--to", to, "-"], source)
      expect({ code, stderr }).toEqual({ code: 0, stderr: "" })
      expect(compareInvoices(await readInvoice(source), await readInvoice(stdout))).toEqual([])
      expect((await validate(stdout)).valid).toBe(true)
    }
  })

  it("keeps the profile of the invoice", async () => {
    const plain = await write(core, "ubl", "en16931")
    expect(await run(["convert", "--to", "cii", "-"], plain)).toEqual({ code: 0, stderr: "", stdout: await write(core, "cii", "en16931") })
    const other = await run(["convert", "--to", "cii", "--profile", "en16931", "-"], ubl)
    expect(other).toMatchObject({ code: 0, stderr: expect.stringMatching(/^standard input: converted\n {2}specification ".*xrechnung_3\.0" → "urn:cen\.eu:en16931:2017"\n$/) })
  })

  it("writes nothing if anything would differ, unless that is allowed", async () => {
    save("a.xml", withUnmapped.replace(/(<cbc:LineExtensionAmount[^>]*>)1140.00(?=<\/cbc:LineExtensionAmount>\s*<cac:Item>)/, "$11141.00"))
    const refused = await run(["convert", "--to", "cii", "a.xml", "-o", "b.xml"])
    expect(refused).toMatchObject({ code: 1, stdout: "" })
    expect(refused.stderr).toMatch(/^a\.xml: not converted\n {2}The result would differ/)
    expect(refused.stderr).toContain('  difference totals.lines[0].net: "1141.00" → "1140.00"\n')
    expect(refused.stderr).toContain('  difference not in the result: "MARK31m" at /ubl:Invoice[1]/cbc:UUID[1] (no-field)\n')
    expect(readdirSync(dir)).toEqual(["a.xml"])
    const allowed = await run(["convert", "--to", "cii", "--allow-differences", "--json", "a.xml", "-o", "b.xml"])
    expect(allowed).toMatchObject({ code: 0, stdout: "" })
    expect(JSON.parse(allowed.stderr)).toMatchObject({ file: "a.xml", written: true, differences: [{ path: ["totals", "lines", 0, "net"], before: "1141.00", after: "1140.00" }, { path: ["unmapped", 0] }] })
    expect((await validate(load("b.xml"))).valid).toBe(true)
  })

  it("does not write an invalid invoice, even if differences are allowed", async () => {
    const invalid = withUnmapped.replaceAll("EUR", "XXY")
    const { code, stdout, stderr } = await run(["convert", "--to", "cii", "--allow-differences", "-"], invalid)
    expect({ code, stdout }).toEqual({ code: 1, stdout: "" })
    expect(stderr).toContain("[BR-CL-04]")
    expect(stderr).toContain("difference not in the result")
    const incomplete = await run(["convert", "--to", "cii", "--allow-differences", "-"], withUnmapped.replace(/<cbc:IssueDate>.*/, ""))
    expect(incomplete).toMatchObject({ code: 1, stdout: "" })
    expect(incomplete.stderr).toContain("error issueDate: ")
    expect(incomplete.stderr).toContain("difference not in the result")
  })

  it("names the other files of a PDF, which would be lost", async () => {
    save("a.pdf", await makePdf([{ name: "terms.txt", bytes: new Uint8Array([65]) }, { name: "factur-x.xml", bytes: new TextEncoder().encode(await write(minimal, "cii")) }], { compress: true }))
    expect(await run(["convert", "--to", "ubl", "a.pdf"])).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining('difference document.otherFiles: [ "terms.txt" ] → missing') })
  })
})

describe("output", () => {
  it("replaces a file only with --force", async () => {
    save("a.xml", ubl)
    save("out.json", "mine")
    const refused = await run(["read", "a.xml", "-o", "out.json"])
    expect(refused).toEqual({ code: 2, stdout: "", stderr: "out.json: could not be written\n  the file already exists; use --force to replace it\n" })
    expect(load("out.json")).toBe("mine")
    expect((await run(["read", "a.xml", "-o", "out.json", "--force"])).code).toBe(0)
    expect(JSON.parse(load("out.json")).invoice.number).toBe(minimal.number)
    // Also the file it was read from.
    expect((await run(["convert", "--to", "cii", "a.xml", "-o", "a.xml", "--force"])).code).toBe(0)
    expect(load("a.xml")).toContain("CrossIndustryInvoice")
    expect(readdirSync(dir).sort()).toEqual(["a.xml", "out.json"])
  })

  it("leaves the old file if there is no new one", async () => {
    save("out.xml", "mine")
    expect((await run(["create", "--syntax", "ubl", "-", "-o", "out.xml", "--force"], "{}")).code).toBe(1)
    expect((await run(["convert", "--to", "cii", "missing.xml", "-o", "out.xml", "--force"])).code).toBe(2)
    expect(load("out.xml")).toBe("mine")
    expect(readdirSync(dir)).toEqual(["out.xml"])
  })

  it.skipIf(!existsSync("/dev/full"))("does not say that it has written what standard output did not take", async () => {
    save("a.xml", ubl)
    const full = openSync("/dev/full", "w")
    const { status, stderr } = spawnSync(process.execPath, ["--conditions=source", cli, "read", "--json", "a.xml"], { cwd: dir, stdio: ["ignore", full, "pipe"], encoding: "utf8" })
    closeSync(full)
    expect(status).toBe(2)
    expect(JSON.parse(stderr)).toEqual({ file: "standard output", written: false, error: { name: "WriteError", message: "ENOSPC: no space left on device" } })
  })

  it.skipIf(process.platform === "win32")("finds the directory after a symbolic link and ..", async () => {
    mkdirSync(join(dir, "archive/sub"), { recursive: true })
    mkdirSync(join(dir, "archive/out"))
    symlinkSync("archive/sub", join(dir, "current"))
    expect(await run(["read", "-", "-o", "current/../out/a.json"], ubl)).toEqual({ code: 0, stdout: "", stderr: "" })
    expect(readdirSync(join(dir, "archive/out"))).toEqual(["a.json"])
  })

  it("does not write to a directory, or into one that is missing", async () => {
    mkdirSync(join(dir, "sub"))
    expect(await run(["read", "-", "-o", "sub", "--force"], ubl)).toMatchObject({ code: 2, stderr: "sub: could not be written\n  this is a directory\n" })
    const { code, stderr } = await run(["read", "-", "--json", "-o", join("no", "a.json")], ubl)
    expect(code).toBe(2)
    expect(JSON.parse(stderr)).toEqual({ file: join("no", "a.json"), written: false, error: { name: "WriteError", message: "ENOENT: no such file or directory" } })
  })

  it("takes absolute paths and those with the separator of the system", async () => {
    mkdirSync(join(dir, "in put"))
    save(join("in put", "ä.xml"), ubl)
    for (const [from, to] of [[join(dir, "in put", "ä.xml"), join(dir, "in put", "1.json")], [`.${sep}in put${sep}ä.xml`, `.${sep}in put${sep}..${sep}2.json`], ["in put/ä.xml", "in put/3.json"]] as const) expect(await run(["read", from, "-o", to])).toEqual({ code: 0, stdout: "", stderr: "" })
    expect([load(join("in put", "1.json")), load("2.json")]).toEqual([load(join("in put", "3.json")), load(join("in put", "3.json"))])
  })

  it.skipIf(process.platform === "win32")("keeps links and permissions, and writes to devices", async () => {
    save("real.json", "mine")
    chmodSync(join(dir, "real.json"), 0o640)
    symlinkSync("real.json", join(dir, "link.json"))
    expect((await run(["read", "-", "-o", "link.json"], ubl)).code).toBe(2)
    expect((await run(["read", "-", "-o", "link.json", "--force"], ubl)).code).toBe(0)
    expect(readdirSync(dir).sort()).toEqual(["link.json", "real.json"])
    expect(load("real.json")).toContain(minimal.number)
    expect(statSync(join(dir, "real.json")).mode & 0o777).toBe(0o640)
    expect((await run(["read", "-", "-o", "/dev/null"], ubl)).code).toBe(0)
  })

  const replace = (name: string, code: string) => `import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module"; fs.promises.${name} = async () => { ${code} }; syncBuiltinESMExports();`
  const kill = 'process.kill(process.pid, "SIGKILL"); await new Promise(() => {})'

  it.skipIf(process.platform === "win32")("lets nobody else read an unfinished file", async () => {
    save("keep", "mine")
    for (const [mode, args] of [[0o600, ["-o", "keep", "--force"]], [0o644, ["-o", "new"]]] as const) {
      chmodSync(join(dir, "keep"), mode)
      await run(["read", "-", ...args], ubl, replace("chmod", kill))
      const [temporary, ...others] = readdirSync(dir).filter((name) => name !== "keep")
      expect(others).toEqual([])
      expect(load(temporary!)).toContain(minimal.number)
      expect(statSync(join(dir, temporary!)).mode & 0o777).toBe(0o600)
      expect(load("keep")).toBe("mine")
      rmSync(join(dir, temporary!))
    }
    // A new file gets what the umask leaves.
    expect((await run(["read", "-", "-o", "new"], ubl, "process.umask(0o027)")).code).toBe(0)
    expect(statSync(join(dir, "new")).mode & 0o777).toBe(0o640)
  })

  it.skipIf(process.platform === "win32")("removes the unfinished file when it is interrupted", async () => {
    save("keep", "mine")
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      const child = start(["read", "-", "-o", "keep", "--force"], replace("rename", 'console.log("ready"); await new Promise((r) => setTimeout(r, 60_000))'))
      const ended = new Promise((resolve) => child.on("close", (_, by) => resolve(by)))
      child.stdin.end(ubl)
      await new Promise((resolve) => child.stdout.once("data", resolve))
      expect(readdirSync(dir)).toHaveLength(2)
      child.kill(signal)
      expect(await ended).toBe(signal)
      expect(readdirSync(dir)).toEqual(["keep"])
      expect(load("keep")).toBe("mine")
    }
  })

  it("writes completely or not at all where there are no hard links", async () => {
    const noLinks = replace("link", 'throw Object.assign(new Error("EPERM"), { code: "EPERM" })')
    await run(["read", "-", "-o", "a.json"], ubl, noLinks + replace("rename", kill).replace(/^.*?; .*?; /, ""))
    expect(existsSync(join(dir, "a.json"))).toBe(false)
    for (const name of readdirSync(dir)) rmSync(join(dir, name))
    expect(await run(["read", "-", "-o", "a.json"], ubl, noLinks)).toEqual({ code: 0, stdout: "", stderr: "" })
    expect(JSON.parse(load("a.json")).invoice.number).toBe(minimal.number)
    expect(readdirSync(dir)).toEqual(["a.json"])
    // Another program creates the file in the meantime.
    const late = replace("link", 'fs.writeFileSync("b.json", "theirs"); throw Object.assign(new Error("EPERM"), { code: "EPERM" })')
    expect(await run(["read", "-", "-o", "b.json"], ubl, late)).toMatchObject({ code: 2, stderr: expect.stringContaining("already exists") })
    expect(load("b.json")).toBe("theirs")
    expect(readdirSync(dir).sort()).toEqual(["a.json", "b.json"])
  })

  it.skipIf(process.platform !== "linux")("leaves nothing behind if the disk is full", async () => {
    save("out.json", "mine")
    // A limit for the size of files fails in the middle of writing, like a full disk.
    const limited = (...args: string[]) => {
      try {
        execFileSync("bash", ["-c", 'trap "" XFSZ; ulimit -f 1; exec "$@"', "_", process.execPath, "--conditions=source", cli, ...args], { cwd: dir, input: ubl, stdio: ["pipe", "pipe", "pipe"] })
        return 0
      } catch (e) {
        return (e as { status: number }).status
      }
    }
    expect(limited("read", "-", "-o", "new.json")).toBe(2)
    expect(limited("read", "-", "-o", "out.json", "--force")).toBe(2)
    expect(readdirSync(dir)).toEqual(["out.json"])
    expect(load("out.json")).toBe("mine")
  })
})

describe("PDF", () => {
  const bytesOf = (name: string) => new Uint8Array(readFileSync(join(dir, name)))
  const invoiceIn = async (name: string) => {
    const found = await extractInvoiceFromPdf(bytesOf(name))
    return found.ok ? new TextDecoder().decode(found.value.bytes) : found.error
  }
  const pdfFile = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/pdf/${name}`, import.meta.url)))
  const quiet = { code: 0, stdout: "", stderr: "" }

  it("creates one from the input of createInvoice", async () => {
    save("a.json", json(minimal))
    expect(await run(["create", "--syntax", "pdf", "--language", "de", "a.json", "-o", "a.pdf"])).toEqual(quiet)
    expect(await invoiceIn("a.pdf")).toBe(await write(minimal, "cii"))
    expect(await validate(bytesOf("a.pdf"))).toMatchObject({ valid: true, document: { source: "pdf" } })
    save("own.pdf", pdfFile("libreoffice.pdf"))
    expect(await run(["create", "--syntax", "pdf", "--pages", "own.pdf", "a.json", "-o", "b.pdf"])).toMatchObject({ code: 0, stdout: "" })
    expect(await invoiceIn("b.pdf")).toBe(await invoiceIn("a.pdf"))
    expect(bytesOf("own.pdf")).toEqual(pdfFile("libreoffice.pdf"))
  })

  it("puts a CII invoice into one as it is", async () => {
    const xml = `${fixture("xrechnung.cii.xml")}<!-- ä -->\n`
    save("own.pdf", pdfFile("libreoffice.pdf"))
    for (const args of [["--language", "en"], ["--pages", "own.pdf"]]) {
      const { code, stdout, stderr } = await run(["convert", "--to", "pdf", ...args, "-", "-o", "a.pdf", "--force"], xml)
      expect({ code, stdout }).toEqual({ code: 0, stdout: "" })
      expect(stderr).toMatch(/^standard input: converted, with remarks\n {2}information at \/rsm:CrossIndustryInvoice\[1\][^ ]+: Eine Rechnung .* \[BR-DE-TMP-32\]\n/)
      expect(await invoiceIn("a.pdf")).toBe(xml)
    }
    // Also from a PDF, whose invoice is replaced.
    const again = await run(["convert", "--to", "pdf", "--pages", "a.pdf", "--json", "a.pdf", "-o", "b.pdf"])
    expect(JSON.parse(again.stderr)).toMatchObject({ file: "a.pdf", written: true, changes: ["Replaced the invoice that was already embedded."], issues: [{ ruleId: "BR-DE-TMP-32", location: expect.stringContaining("/rsm:") }] })
    expect(await invoiceIn("b.pdf")).toBe(xml)
  })

  it("converts a UBL invoice first", async () => {
    expect(await run(["convert", "--to", "pdf", "--language", "de", "-", "-o", "a.pdf"], ubl)).toEqual(quiet)
    expect(await invoiceIn("a.pdf")).toBe(await write(minimal, "cii"))
    const r = await run(["convert", "--to", "pdf", "--language", "de", "-", "-o", "b.pdf"], withUnmapped)
    expect(r).toMatchObject({ code: 1, stderr: expect.stringContaining("Use --allow-differences") })
    expect(readdirSync(dir)).toEqual(["a.pdf"])
  })

  it("draws the pages in the language, and writes the PDF to a pipe unchanged", async () => {
    const pdfs = await Promise.all(
      ["de", "en"].map(
        (language) =>
          new Promise<Buffer>((resolve, reject) => {
            const child = start(["convert", "--to", "pdf", "--language", language, "-"])
            const parts: Buffer[] = []
            child.stdout.on("data", (d: Buffer) => parts.push(d))
            child.on("error", reject).on("close", () => resolve(Buffer.concat(parts)))
            child.stdin.end(ubl)
          }),
      ),
    )
    const texts = pdfs.map((pdf) => pdf.toString("latin1"))
    expect(texts.map((text) => /\/Lang ?\((\w+)/.exec(text)?.[1])).toEqual(["de", "en"])
    for (const pdf of pdfs) expect(await validate(new Uint8Array(pdf))).toMatchObject({ valid: true })
  })

  it("is not written if the invoice breaks the rules or files would be lost", async () => {
    const xml = await write(minimal, "cii")
    const wrong = xml.replace(/(<ram:DuePayableAmount>)[^<]+/, "$11.00")
    const args = ["convert", "--to", "pdf", "--language", "de", "-", "-o", "a.pdf"]
    expect(await run(args, wrong)).toMatchObject({ code: 1, stderr: expect.stringMatching(/not converted\n {2}The invoice breaks official rules\.\n {2}error at \/rsm:.* \[BR-CO-16\]/) })
    const files = await makePdf([{ name: "factur-x.xml", bytes: new TextEncoder().encode(xml) }, { name: "more.txt", bytes: new Uint8Array(3) }])
    expect(await run(args, files)).toMatchObject({ code: 1, stderr: expect.stringContaining("Use --allow-differences") })
    expect(readdirSync(dir)).toEqual([])
    expect(await run([...args, "--allow-differences"], files)).toMatchObject({ code: 0, stderr: expect.stringContaining("converted, with differences") })
    expect(await run([...args, "--force", "--profile", "en16931"], xml)).toMatchObject({ code: 2, stderr: expect.stringContaining('first use "beleglint convert --to cii --profile en16931".') })
  })

  it("says how to make one of a Peppol invoice in CII, which has no rules here", async () => {
    const peppol = "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0"
    save("a.xml", (await write(minimal, "cii")).replace(/(<ram:GuidelineSpecifiedDocumentContextParameter>\s*<ram:ID>)[^<]*/, `$1${peppol}`))
    const pdf = (from: string) => run(["convert", "--to", "pdf", "--language", "de", from, "-o", "a.pdf"])
    expect(await pdf("a.xml")).toMatchObject({ code: 2, stderr: expect.stringContaining('For a PDF, first use "beleglint convert --to cii --profile en16931".') })
    expect((await run(["convert", "--to", "cii", "--profile", "en16931", "a.xml", "-o", "b.xml"])).code).toBe(0)
    expect(await pdf("b.xml")).toEqual(quiet)
  })

  it("says what to do if the pages cannot be used", async () => {
    save("a.xml", await write(minimal, "cii"))
    save("own.pdf", pdfFile("reportlab-helvetica.pdf"))
    const args = ["convert", "--to", "pdf", "a.xml", "-o", "a.pdf"]
    const { code, stderr } = await run([...args, "--pages", "own.pdf"])
    expect(code).toBe(1)
    expect(stderr).toMatch(/^own\.pdf: not converted\n {2}The PDF cannot be made PDF\/A-3, which ZUGFeRD requires\. Set the program that writes the PDF to embed its fonts\.\n {2}error on page 1: The font Helvetica\S* is not embedded\. \[font-not-embedded\]\n/)
    const asJson = await run([...args, "--pages", "own.pdf", "--json"])
    expect(JSON.parse(asJson.stderr)).toMatchObject({ file: "own.pdf", written: false, error: { name: "PdfConformanceError" }, problems: expect.arrayContaining([{ code: "font-not-embedded", message: expect.any(String), page: 1 }]) })
    expect(await run([...args, "--pages", "a.xml"])).toEqual({ code: 2, stdout: "", stderr: "a.xml: not converted\n  The file is not a PDF.\n" })
    expect(await run([...args, "--pages", "no.pdf"])).toEqual({ code: 2, stdout: "", stderr: "no.pdf: could not be read\n  ENOENT: no such file or directory\n" })
    save("a.json", json({ ...minimal, notes: [{ text: "漢" }] }))
    const missing = await run(["create", "--syntax", "pdf", "--language", "de", "a.json", "-o", "a.pdf"])
    expect(missing).toMatchObject({ code: 1, stderr: expect.stringContaining("Create the PDF with another program and pass it with --pages.") })
    expect(existsSync(join(dir, "a.pdf"))).toBe(false)
  })

  it("never replaces what it is made from", async () => {
    save("a.xml", await write(minimal, "cii"))
    save("own.pdf", pdfFile("libreoffice.pdf"))
    linkSync(join(dir, "own.pdf"), join(dir, "hard.pdf"))
    if (process.platform !== "win32") symlinkSync("a.xml", join(dir, "link.xml"))
    for (const output of ["a.xml", "own.pdf", `.${sep}own.pdf`, "hard.pdf", ...(process.platform === "win32" ? [] : ["link.xml"])])
      expect(await run(["convert", "--to", "pdf", "--pages", "own.pdf", "a.xml", "-o", output, "--force"])).toMatchObject({ code: 2, stderr: expect.stringContaining(`${output} is what the PDF is made from and is never replaced`) })
    // `1<>a.xml` in a shell: standard output is the input, and was not emptied.
    const same = openSync(join(dir, "a.xml"), "r+")
    const { status, stderr } = spawnSync(process.execPath, ["--conditions=source", cli, "convert", "--to", "pdf", "--language", "de", "a.xml"], { cwd: dir, stdio: ["ignore", same, "pipe"], encoding: "utf8" })
    closeSync(same)
    expect([status, stderr]).toEqual([2, expect.stringContaining("standard output is what the PDF is made from")])
    expect(load("a.xml")).toBe(await write(minimal, "cii"))
    expect(bytesOf("own.pdf")).toEqual(pdfFile("libreoffice.pdf"))
  })

  it("does not count files as lost that the pages bring along", async () => {
    const file = (name: string, content: string) => ({ name, bytes: new TextEncoder().encode(content) })
    for (const syntax of ["cii", "ubl"] as const) {
      const invoice = file("factur-x.xml", await write(minimal, syntax))
      save("a.pdf", await makePdf([invoice, file("terms.txt", "terms"), file("xrechnung.xml", "<other/>")]))
      save("b.pdf", await makePdf([invoice, file("terms.txt", "others")]))
      const kept = await run(["convert", "--to", "pdf", "--pages", "a.pdf", "a.pdf", "-o", "c.pdf", "--force", "--json"])
      expect(kept.code).toBe(0)
      expect(JSON.parse(kept.stderr)).not.toHaveProperty("differences")
      expect((await readInvoice(bytesOf("c.pdf"))).document.otherFiles).toHaveLength(2)
      const lost = await run(["convert", "--to", "pdf", "--pages", "b.pdf", "a.pdf", "-o", "d.pdf", "--json"])
      expect(lost.code).toBe(1)
      expect(JSON.parse(lost.stderr)).toMatchObject({ error: { name: "DifferenceError" }, differences: [{ before: ["terms.txt", "xrechnung.xml"] }] })
    }
  })

  it("counts files as lost if it cannot tell what is in them", async () => {
    // Packed in a way that beleglint does not unpack.
    const packed = async (name: string, content: string) => {
      const pdf = await makePdf([{ name: "terms.txt", bytes: new TextEncoder().encode(`\x02${content}\x7f`) }, { name: "factur-x.xml", bytes: new TextEncoder().encode(await write(minimal, "cii")) }])
      const text = Buffer.from(pdf).toString("latin1")
      save(name, Buffer.from(text.replace("/Type /EmbeddedFile ", "/Type /EmbeddedFile /Filter /RunLengthDecode "), "latin1"))
    }
    await packed("a.pdf", "abc")
    await packed("b.pdf", "xyz")
    const lost = await run(["convert", "--to", "pdf", "--pages", "b.pdf", "a.pdf", "-o", "c.pdf", "--json"])
    expect(JSON.parse(lost.stderr)).toMatchObject({ written: false, error: { name: "DifferenceError" }, differences: [{ before: ["terms.txt"] }] })
    const kept = await run(["convert", "--to", "pdf", "--pages", "a.pdf", "a.pdf", "-o", "c.pdf", "--json"])
    expect(kept.code).toBe(0)
    expect(JSON.parse(kept.stderr)).not.toHaveProperty("differences")
  })

  it("does not count the invoice as lost if only its checksum is missing", async () => {
    const terms = { name: "terms.txt", bytes: new TextEncoder().encode("terms") }
    const pdf = Buffer.from(await makePdf([{ name: "factur-x.xml", bytes: new TextEncoder().encode(await write(minimal, "cii")) }, terms], { compress: true })).toString("latin1")
    // The first stream is the invoice. The last two bytes of its checksum become spaces after the shorter stream.
    save("a.pdf", Buffer.from(pdf.replace(/\/Length (\d+)( [^]*?stream\n)([^]*?)..\nendstream/, (_, n: string, head: string, data: string) => `/Length ${String(Number(n) - 2).padStart(n.length)}${head}${data}\nendstream  `), "latin1"))
    save("b.pdf", await makePdf([terms]))
    const { code, stderr } = await run(["convert", "--to", "pdf", "--pages", "b.pdf", "a.pdf", "-o", "c.pdf", "--json"])
    expect([code, JSON.parse(stderr).differences]).toEqual([0, undefined])
  })

  it("does not take another file for the invoice that has the same name", async () => {
    const bytes = new TextEncoder().encode(await write(minimal, "cii"))
    const pdf = await makePdf([{ name: "evidence.xml", bytes: new TextEncoder().encode("<terms/>") }, { name: "factur-x.xml", bytes }])
    // Its other name says that it is the invoice.
    save("a.pdf", Buffer.from(Buffer.from(pdf).toString("latin1").replace("/UF (factur-x.xml)", "/UF (evidence.xml)"), "latin1"))
    save("b.pdf", await makePdf([{ name: "copy.xml", bytes }]))
    const { code, stderr } = await run(["convert", "--to", "pdf", "--pages", "b.pdf", "a.pdf", "-o", "c.pdf", "--json"])
    expect([code, JSON.parse(stderr).differences]).toEqual([1, [{ path: ["document", "otherFiles"], before: ["evidence.xml"] }]])
  })

  it("names the file that is too large", async () => {
    save("a.xml", await write(minimal, "cii"))
    save("own.pdf", await makePdf(Array.from({ length: 1000 }, (_, i) => ({ name: `${i}.txt`, bytes: new Uint8Array(1) }))))
    const run1 = async (...args: string[]) => JSON.parse((await run(["convert", "--to", "pdf", "--pages", "own.pdf", "a.xml", "-o", "a.pdf", "--json", ...args])).stderr)
    expect(await run1()).toMatchObject({ file: "own.pdf", written: false, error: { name: "PdfInputError" } })
    expect(await run1("--max-tags", "10")).toMatchObject({ file: "a.xml", written: false })
  })

  it("is not printed to a terminal", async () => {
    const r = await run(["convert", "--to", "pdf", "--language", "de", "-"], ubl, "process.stdout.isTTY = true; process.stdout.hasColors = () => false")
    expect(r).toMatchObject({ code: 2, stdout: "", stderr: expect.stringContaining("a PDF cannot be shown in a terminal; write it to a file with --output invoice.pdf") })
  })

  it.skipIf(!("registerHooks" in nodeModule))("loads the code for it only when it is needed", async () => {
    const hook = `import { registerHooks } from "node:module"; registerHooks({ load(url, context, next) { if (/\\/src\\/pdf\\.ts$/.test(url)) console.error("LOADED"); return next(url, context) } })`
    expect(await run(["convert", "--to", "cii", "-"], ubl, hook)).toMatchObject({ code: 0, stderr: "" })
    expect(await run(["convert", "--to", "pdf", "--language", "de", "-", "-o", "a.pdf"], ubl, hook)).toMatchObject({ code: 0, stderr: "LOADED\n" })
  })
})

describe("discounts and --profile extended", () => {
  const discounted = { ...core, delivery: { date: "2026-12-21" }, buyer: { ...core.buyer, address: { country: "DE" } }, seller: { ...core.seller, address: { country: "DE" } }, issueDate: "2026-12-22", dueDate: "2027-01-21", paymentDiscounts: [{ percent: 2, days: 14 }] }
  const xrechnung = { ...minimal, issueDate: "2026-12-22", dueDate: "2027-01-21", paymentDiscounts: [{ percent: 2, days: 14 }] }
  const EXTENDED = "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended"

  it("creates and keeps EXTENDED", async () => {
    const created = await run(["create", "--syntax", "cii", "--profile", "extended", "-"], json(discounted))
    expect(created).toMatchObject({ code: 0, stderr: "" })
    expect(created.stdout).toContain("<ram:ApplicableTradePaymentDiscountTerms>")
    save("a.xml", created.stdout)
    expect(await run(["convert", "--to", "cii", "a.xml"])).toMatchObject({ code: 0, stdout: created.stdout, stderr: "" })
    const { invoice } = JSON.parse((await run(["read", "a.xml"])).stdout)
    expect(invoice.paymentDiscounts).toMatchObject([{ percent: "2.00", days: "14" }])
    expect(await run(["create", "--syntax", "pdf", "--language", "de", "--profile", "extended", "-o", "a.pdf", "-"], json(discounted))).toMatchObject({ code: 0 })
    expect(JSON.parse((await run(["read", "a.pdf"])).stdout)).toMatchObject({ document: { specificationId: EXTENDED }, invoice: { paymentDiscounts: [{ percent: "2.00", days: "14" }] } })
  })

  it("converts EXTENDED to XRechnung and EN 16931 without losing the discount", async () => {
    save("a.xml", (await run(["create", "--syntax", "cii", "--profile", "extended", "-"], json({ ...xrechnung, businessProcess: "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0" }))).stdout)
    for (const args of [["ubl", "--profile", "xrechnung"], ["cii", "--profile", "xrechnung"], ["ubl"], ["cii", "--profile", "en16931"]]) {
      const { code, stdout, stderr } = await run(["convert", "--to", ...args, "a.xml"])
      expect(code, stderr).toBe(0)
      expect(stdout).toContain(">#SKONTO#TAGE=14#PROZENT=2.00#\n</")
      expect(stdout).toContain("2027")
    }
  })

  it("converts EXTENDED to UBL between other countries, too", async () => {
    save("a.xml", (await run(["create", "--syntax", "cii", "--profile", "extended", "-"], json({ ...core, paymentDiscounts: [{ percent: 2, days: 7 }] }))).stdout)
    const { code, stdout, stderr } = await run(["convert", "--to", "ubl", "a.xml"])
    expect(code, stderr).toBe(0)
    expect(stdout).toContain("2 % early payment discount if paid by")
  })

  it("keeps the orders and delivery notes of the lines, and says what is lost elsewhere", async () => {
    const input = { ...core, delivery: { date: "2026-12-21" }, deliveryNoteReference: { number: "LS-7" }, lines: [{ ...core.lines[0]!, orderLineId: "10", orderReference: { number: "PO-1", issueDate: "2026-12-01" }, deliveryNoteReference: { number: "LS-7", lineId: "3" } }] }
    expect(await run(["create", "--syntax", "cii", "--profile", "en16931", "-"], json(input))).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining('lines[0].orderReference: Only ZUGFeRD EXTENDED, the profile "extended", has a field for this.') })
    const created = await run(["create", "--syntax", "cii", "--profile", "extended", "-"], json(input))
    expect(created).toMatchObject({ code: 0, stderr: "" })
    save("a.xml", created.stdout)
    expect(await run(["convert", "--to", "cii", "a.xml"])).toMatchObject({ code: 0, stdout: created.stdout, stderr: "" })
    for (const args of [["ubl"], ["cii", "--profile", "en16931"]]) {
      const refused = await run(["convert", "--to", ...args, "a.xml"])
      expect(refused).toMatchObject({ code: 1, stdout: "" })
      for (const lost of ["deliveryNoteReference", "lines[0].orderReference", "lines[0].deliveryNoteReference"]) expect(refused.stderr).toContain(`invoice.${lost}`)
      const allowed = await run(["convert", "--to", ...args, "--allow-differences", "a.xml"])
      expect(allowed.code).toBe(0)
      expect(allowed.stdout).not.toMatch(/PO-1|LS-7/)
      expect(allowed.stderr).toContain("PO-1")
    }
  })

  it("says if en16931 is enough", async () => {
    expect(await run(["create", "--syntax", "cii", "--profile", "extended", "-"], json(core))).toMatchObject({ code: 0, stderr: expect.stringContaining('Use "en16931" instead') })
  })
})

describe("--profile peppol", () => {
  // Made up; OpenPeppol's rules are not in this repository.
  const own = ["--profile", "peppol", "--peppol", "rules.sch"]
  const remark = /warning: Not checked with the official rules: /
  beforeEach(() => save("rules.sch", rules("9.1.0")))

  it("creates an invoice with the rules of --peppol", async () => {
    const { code, stdout, stderr } = await run(["create", "--syntax", "ubl", ...own, "-"], json(peppol))
    expect(code).toBe(0)
    expect(stdout).toContain("urn:fdc:peppol.eu:2017:poacc:billing:3.0")
    // These are not OpenPeppol's, and the result says so.
    expect(stderr).toMatch(remark)
    expect(await run(["create", "--syntax", "ubl", ...own, "-"], json({ ...peppol, number: "wrong" }))).toMatchObject({ code: 1, stdout: "", stderr: expect.stringMatching(/not created\n {2}The invoice breaks the rules, which are not the official ones\.\n(?=[^]*Not checked with the official rules)[^]*error: .*\[PEPPOL-EN16931-R004\]/) })
    const { electronicAddress: _, ...buyer } = peppol.buyer
    expect(await run(["create", "--syntax", "ubl", ...own, "-"], json({ ...peppol, buyer }))).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("error buyer.electronicAddress: ") })
  })

  it("reports in JSON alone with --json", async () => {
    const { code, stderr } = await run(["create", "--json", "--syntax", "ubl", ...own, "-", "-o", "a.xml"], json(peppol))
    expect(code).toBe(0)
    expect(JSON.parse(stderr)).toMatchObject({ written: true, issues: [{ severity: "warning" }] })
  })

  it("makes a Peppol invoice of an XRechnung in CII, and the other way round", async () => {
    const source = await write({ ...peppol, seller: { ...minimal.seller, electronicAddress: peppol.seller.electronicAddress }, buyer: { ...minimal.buyer, electronicAddress: peppol.buyer.electronicAddress }, buyerReference: "04011000-12345-03", payment: minimal.payment }, "cii")
    const there = await run(["convert", "--to", "ubl", ...own, "-"], source)
    expect(there.code).toBe(0)
    expect(there.stdout).toContain("urn:fdc:peppol.eu:2017:poacc:billing:3.0")
    expect(there.stderr).toContain("specification")
    const back = await run(["convert", "--to", "cii", "--profile", "xrechnung", "-"], there.stdout)
    expect(back.code).toBe(0)
    expect(compareInvoices(await readInvoice(source), await readInvoice(back.stdout))).toEqual([])
  })
})

describe("usage", () => {
  it.each([
    [["read"], "no file given"],
    [["read", "a.xml", "b.xml"], '"read" takes one file'],
    [["read", "--syntax", "ubl", "a.xml"], '--syntax is only for create, not for "read"\n'],
    [["create", "a.json"], "--syntax is missing; use ubl, cii, or pdf"],
    [["create", "--syntax", "xml", "a.json"], '--syntax must be ubl, cii, or pdf, not "xml"'],
    [["create", "--syntax", "pdf", "a.json"], "a PDF needs pages; use --language de or en to have them drawn, or --pages with a PDF of the invoice"],
    [["create", "--syntax", "pdf", "--language", "fr", "a.json"], '--language must be de or en, not "fr"'],
    [["create", "--syntax", "ubl", "--language", "de", "a.json"], "--language is only for a PDF; use it with --syntax pdf"],
    [["convert", "--to", "cii", "--pages", "a.pdf", "a.xml"], "--pages is only for a PDF; use it with --to pdf"],
    [["convert", "--to", "pdf", "--pages", "a.pdf", "--language", "de", "a.xml"], "use either --language to have the pages drawn or --pages to use those of a PDF, not both"],
    [["convert", "--to", "pdf", "--language", "de", "--peppol", "rules", "a.xml"], "--peppol is only for Peppol invoices; use it with --profile peppol"],
    [["create", "--download", "--syntax", "cii", "a.json"], "--download is only for Peppol invoices; use it with --profile peppol"],
    [["create", "--syntax", "cii", "--profile", "peppol", "--peppol", "rules", "a.json"], "Peppol invoices can only be created as UBL; use --syntax ubl"],
    [["convert", "--to", "pdf", "--language", "de", "--profile", "peppol", "--peppol", "rules", "a.xml"], "Peppol invoices can only be created as UBL; use --to ubl"],
    [["create", "--syntax", "ubl", "--profile", "peppol", "a.json"], "a Peppol invoice is checked with the rules of OpenPeppol, which are not part of beleglint"],
    [["create", "--syntax", "ubl", "--profile", "peppol", "--download", "a.json"], "a Peppol invoice is checked with the rules of OpenPeppol, which are not part of beleglint"],
    [["create", "--syntax", "ubl", "--profile", "peppol", "--peppol", "", "a.json"], "--peppol is empty"],
    [["create", "--syntax", "ubl", "--profile", "peppol", "--peppol", "missing", "a.json"], '"missing" does not exist. Add --download'],
    [["read", "--peppol", "rules", "a.xml"], '--peppol is only for checking, create and convert, not for "read"\n'],
    [["read", "--unknown", "a.xml"], "Unknown option '--unknown'"],
    [["create", "--to", "pdf", "a.json"], '--to is only for convert, not for "create"; use --syntax here'],
    [["convert", "--syntax", "pdf", "a.xml"], '--syntax is only for create, not for "convert"; use --to here'],
    [["read", "--language", "de", "a.xml"], '--language is only for create and convert, not for "read"\n'],
    [["create", "--max-tags", "5", "--syntax", "ubl", "a.json"], '--max-tags is only for read, convert and checking, not for "create"\n'],
    [["read", "--o", "a.json", "a.xml"], "Unknown option '--o'"],
    [["convert", "--to", "pdf", "--pages", "-", "a.xml"], "--pages must be a PDF file"],
    [["create", "--syntax", "ubl", "--profile", "basic", "a.json"], '--profile must be xrechnung, en16931, peppol, or extended, not "basic"'],
    [["create", "--syntax", "ubl", "--profile", "extended", "a.json"], "the ZUGFeRD profile EXTENDED only exists in CII; use --syntax cii or --syntax pdf"],
    [["convert", "--to", "ubl", "--profile", "extended", "a.xml"], "the ZUGFeRD profile EXTENDED only exists in CII; use --to cii or --to pdf"],
    [["convert", "a.xml"], "--to is missing; use ubl, cii, or pdf"],
    [["convert", "--to", "cii", "-o", "", "a.xml"], "--output is empty"],
  ])("%j is a usage error", async (args, message) => {
    const r = await run(args)
    expect(r).toMatchObject({ code: 2, stdout: "" })
    expect(r.stderr).toContain(`beleglint: ${message}`)
    expect(r.stderr).toContain(`Run "beleglint ${args[0]} --help" for usage.`)
  })

  it("says which command an option belongs to if there is none", async () => {
    const of = async (...args: string[]) => (await run(args)).stderr.split("\n")[0]
    expect(await of("--peppol", "rules", "--pages", "a.pdf", "a.xml")).toBe("beleglint: --pages is only for create and convert; the command must be the first word: beleglint create … <file>")
    expect(await of("--json", "convert", "--to", "pdf", "a.xml")).toBe("beleglint: --to is only for convert; the command must be the first word: beleglint convert … <file>")
    expect(await of("-o", "a.json", "a.xml")).toMatch(/^beleglint: -o is only for read, create and convert; .* beleglint read … <file>$/)
    expect(await of("--o", "a.json", "a.xml")).toMatch(/^beleglint: Unknown option '--o'/)
    expect(await of("--unknown", "a.xml")).toMatch(/^beleglint: Unknown option '--unknown'/)
  })

  it("has help for each command", async () => {
    for (const name of ["read", "create", "convert"]) expect(await run([name, "--help"])).toMatchObject({ code: 0, stderr: "", stdout: expect.stringContaining(`Usage: beleglint ${name} `) })
  })

  it("still checks files with the name of a command", async () => {
    save("read", fixture("en16931.ubl.xml"))
    for (const args of [[`.${sep}read`], ["./read"], ["--", "read"], ["--date", "2026-12-01", "read"]]) expect(await run(args)).toMatchObject({ code: 0, stderr: "", stdout: expect.stringMatching(/read: valid\n/) })
    expect(existsSync(join(dir, "read"))).toBe(true)
  })
})
