// Runs the examples of the guide, in both languages, as a reader would.
import { spawnSync } from "node:child_process"
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { readInvoice } from "beleglint/read"
import { pdfOf } from "../../../packages/core/test/helpers/pdf-cases.ts"
import { describe as describeApi } from "../src/openapi.ts"
import { errorCodes } from "../src/errors.ts"
import { readConfig } from "../src/config.ts"
import { cii, invoice, start, type Running } from "./helpers/server.ts"

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
const has = (command: string) => process.env.CI !== undefined || spawnSync(command, ["--version"]).status === 0 // in CI they must be there

let server: Running
let dir: string
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "beleglint-guide-"))
  copyFileSync(path("../../docs/public/samples/broken.xml"), join(dir, "broken.xml"))
  writeFileSync(join(dir, "text.txt"), "hello")
  writeFileSync(join(dir, "invoice.xml"), cii)
  server = await start()
})
afterAll(async () => {
  await server.stop()
  rmSync(dir, { recursive: true })
})

describe.each([
  ["server.mdx", "not valid"],
  ["server.de.mdx", "nicht gültig"],
])("%s", (file, notValid) => {
  const guide = readFileSync(path(`../../docs/content/docs/${file}`), "utf8")
  const here = (text: string) => text.replaceAll("http://127.0.0.1:8080", server.url)
  const save = (name: string) => {
    const code = new RegExp(`\`\`\`\\w+ title="${name}"\n([^\`]*)\`\`\``).exec(guide)?.[1]
    if (!code) throw new Error(`no ${name} in ${file}`)
    writeFileSync(join(dir, name), here(code))
  }
  const start = (command: string, ...args: string[]) => {
    // PHP without a configuration would print its warnings to standard output
    const { status, stdout, stderr, error } = spawnSync(command, command === "php" ? ["-d", "display_errors=stderr", ...args] : args, { cwd: dir, encoding: "utf8" })
    if (error) throw error
    return { status, stdout, stderr }
  }
  const run = (command: string, ...args: string[]) => start(command, ...args).stdout

  it("curl", async () => {
    save("invoice.json")
    const commands = [...guide.matchAll(/^(?:answer=\$\()?curl (.*&&\n)*.*$/gm)].map(([command]) => here(command!).replace("curl", "curl -sS"))
    const createPdf = commands.pop()!
    const [report, read, created] = commands.map((command) => JSON.parse(run("bash", "-c", command)))
    expect(report).toMatchObject({ valid: false, complete: true })
    expect(read).toMatchObject({ document: { source: "xml" }, unmapped: [] })
    if (!has("jq")) return void console.warn("jq is not installed: the PDF was not created")
    rmSync(join(dir, "zugferd.pdf"), { force: true })
    const before = readdirSync(dir)
    expect(start("sh", "-c", createPdf)).toMatchObject({ status: 0, stderr: "" })
    expect(readdirSync(dir).filter((name) => !before.includes(name))).toEqual(["zugferd.pdf"])
    expect((await readInvoice(readFileSync(join(dir, "zugferd.pdf")))).invoice).toEqual((await readInvoice(cii)).invoice)
    // An error is reported as one, and leaves an existing PDF alone.
    writeFileSync(join(dir, "zugferd.pdf"), "before")
    for (const [failing, message] of [[createPdf.replace("invoice.xml", "text.txt"), "not well-formed XML"], [createPdf.replace(server.url, "http://127.0.0.1:1"), "curl"]] as const) {
      const { status, stderr } = start("sh", "-c", failing)
      expect(status).toBeGreaterThan(0)
      expect(stderr).toContain(message)
      expect(readFileSync(join(dir, "zugferd.pdf"), "utf8")).toBe("before")
    }
    expect(created).toMatchObject({ totals: { due: "1356.60" }, report: { valid: true } })
  })

  it.each([
    ["php", "check.php"],
    ["python3", "check.py"],
  ])("%s", (command, name) => {
    save(name)
    if (!has(command)) return void console.warn(`${command} is not installed: ${name} was not run`)
    expect(run(command, name, "broken.xml")).toMatch(new RegExp(`^${notValid}\nerror BR-CO-16 `))
    expect(start(command, name, "text.txt")).toMatchObject({ status: 1, stdout: "", stderr: expect.stringMatching(/^not well-formed XML/) })
    // A file that is missing, and a server that is not there
    expect(start(command, name, "missing.xml")).toMatchObject({ stdout: "", status: expect.toSatisfy((status) => status > 0) })
    writeFileSync(join(dir, name), readFileSync(join(dir, name), "utf8").replace(server.url, "http://127.0.0.1:1"))
    expect(start(command, name, "broken.xml")).toMatchObject({ stdout: "", status: expect.toSatisfy((status) => status > 0) })
  })

  it.each([
    ["php", "embed.php"],
    ["python3", "embed.py"],
  ])("%s puts the invoice into a PDF", async (command, name) => {
    save(name)
    if (!has(command)) return void console.warn(`${command} is not installed: ${name} was not run`)
    writeFileSync(join(dir, "invoice.pdf"), pdfOf("0 0 10 10 re f"))
    rmSync(join(dir, "zugferd.pdf"), { force: true })
    expect(start(command, name)).toEqual({ status: 0, stdout: "", stderr: "" })
    expect((await readInvoice(readFileSync(join(dir, "zugferd.pdf")))).document).toMatchObject({ source: "pdf", attachment: "xrechnung.xml" })
    writeFileSync(join(dir, "invoice.pdf"), "hello")
    expect(start(command, name)).toMatchObject({ status: 1, stdout: "", stderr: expect.stringContaining("not a PDF") })
  })

  it("has a request for a ZUGFeRD PDF that works", async () => {
    const [request] = /^\{ "syntax": "cii", .*$/m.exec(guide)!
    const response = await server.post("/v1/create", request.replace("{ … }", JSON.stringify(invoice)))
    expect((await response.json()).zugferd).toMatchObject({ pdfa: "PDF/A-3b" })
  })

  it("names every error, setting and address", () => {
    for (const code of Object.keys(errorCodes)) expect(guide).toContain(`\`${code}\``)
    for (const path of Object.keys(describeApi(readConfig({})).paths).filter((p) => p !== "/health")) expect(guide).toContain(path)
    const settings = new Set<string>()
    readConfig(new Proxy({}, { get: (_, name) => void settings.add(String(name)) }))
    for (const name of settings) expect(guide).toContain(`\`${name}\``)
  })
})
