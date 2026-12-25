// The GitHub Action as the runner starts it, with the command of this checkout.
import { spawnSync } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { command, lineFinder, summaryOf } from "../action/output.mjs"
import { ubl, wrongTotal } from "./helpers/server.ts"

const windows = process.platform === "win32"
const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
let dir: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "beleglint-action-"))
  mkdirSync(join(dir, "out/deep"), { recursive: true })
  writeFileSync(join(dir, "out/valid.xml"), ubl)
  writeFileSync(join(dir, "out/deep/wrong.xml"), wrongTotal)
  writeFileSync(join(dir, "schema.xml"), ubl.replace("<cbc:ID>", "<cbc:Bogus/><cbc:ID>"))
  writeFileSync(join(dir, "pom.xml"), "<project/>")
})
afterAll(() => rmSync(dir, { recursive: true }))

let runs = 0
const action = (inputs: Record<string, string>, cli = path("../../../packages/core/src/cli.ts")) => {
  const summary = join(dir, `summary-${runs++}.md`)
  writeFileSync(summary, "")
  const env = Object.fromEntries(Object.entries(inputs).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value]))
  const { status, stdout } = spawnSync(process.execPath, ["--conditions=source", path("../action/main.mjs")], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, BELEGLINT_CLI: cli, GITHUB_STEP_SUMMARY: summary, ...env },
  })
  return { status, stdout, summary: readFileSync(summary, "utf8") }
}
const lineOf = (xml: string, text: string) => xml.slice(0, xml.indexOf(text)).split("\n").length

describe("the action", () => {
  it("passes valid invoices", () => {
    const { status, stdout, summary } = action({ files: "out/valid.xml" })
    expect([status, stdout]).toEqual([0, '"out/valid.xml": valid\n'])
    expect(summary).toContain("1 of 1 valid")
  })

  it("fails on an invalid one, at its line", () => {
    const { status, stdout, summary } = action({ files: "out\n" })
    expect(status).toBe(1)
    expect(stdout).toContain(`::error file=out/deep/wrong.xml,line=${lineOf(wrongTotal, "<cac:LegalMonetaryTotal>")},title=BR-CO-16::Amount due`)
    expect(summary).toContain("1 of 2 valid")
    expect(summary).toContain("[BR-CO-16](https://beleglint.vercel.app/rules/BR-CO-16)")
  })

  it("finds the line in UTF-16, too", () => {
    const utf16 = Buffer.from(`\ufeff${wrongTotal.replace(/encoding="[^"]*"/, 'encoding="UTF-16"')}`, "utf16le")
    writeFileSync(join(dir, "little.xml"), utf16)
    writeFileSync(join(dir, "big.xml"), Buffer.from(utf16).swap16())
    const { stdout } = action({ files: "little.xml\nbig.xml" })
    for (const name of ["little", "big"]) expect(stdout).toContain(`::error file=${name}.xml,line=${lineOf(wrongTotal, "<cac:LegalMonetaryTotal>")},title=BR-CO-16::`)
  })

  it("takes patterns, several lines and a rule set", () => {
    const { status, stdout } = action({ files: "  out/*.xml \n\nout/valid.xml\n", "rule-set": "en16931-ubl-invoice@1.3.17" })
    expect([status, stdout]).toEqual([0, '"out/valid.xml": valid\n'])
  })

  it("counts a file once, even if a pattern finds its directory, too", () => {
    const { stdout, summary } = action({ files: "out/**\n./out/valid.xml" })
    expect(stdout.match(/^::error/gm)).toHaveLength(1)
    expect(summary).toContain("1 of 2 valid")
  })

  it("tells files apart that only look the same", () => {
    mkdirSync(join(dir, "archive/sub"), { recursive: true })
    writeFileSync(join(dir, "archive/same.xml"), wrongTotal)
    writeFileSync(join(dir, "same.xml"), ubl)
    symlinkSync("archive/sub", join(dir, "current"), "dir")
    // The first one is archive/same.xml: ".." is the parent of where the link leads. Not on Windows.
    const { status, stdout, summary } = action({ files: `${windows ? "archive" : "current/.."}/same.xml\nsame.xml` })
    expect(status).toBe(1)
    expect(stdout).toContain("::error file=archive/same.xml,")
    expect(stdout).toContain('"same.xml": valid')
    expect(summary).toContain("1 of 2 valid")
  })

  it("searches the directory that the system means by a path", () => {
    mkdirSync(join(dir, "far/away/sub"), { recursive: true })
    mkdirSync(join(dir, "far/away/bills"))
    mkdirSync(join(dir, "bills"))
    writeFileSync(join(dir, "far/away/bills/same.xml"), wrongTotal)
    writeFileSync(join(dir, "bills/same.xml"), ubl)
    symlinkSync("far/away/sub", join(dir, "near"), "dir")
    // Windows shortens near/.. to nothing itself.
    const meant = windows ? "bills/same.xml" : "far/away/bills/same.xml"
    for (const files of ["near/../bills", "near/../bills/*.xml", "near/../b*/same.xml", "near/../bills/same.xml"]) {
      const { status, stdout } = action({ files })
      expect(status, files).toBe(windows ? 0 : 1)
      expect(stdout, files).toContain(`${JSON.stringify(meant)}: `)
      expect(stdout.match(/^"/gm), files).toHaveLength(1)
    }
  })

  it("says which linked directories it did not search", () => {
    mkdirSync(join(dir, "linking"))
    writeFileSync(join(dir, "linking/a.xml"), ubl)
    symlinkSync(join(dir, "far/away/bills"), join(dir, "linking/more"), "dir")
    for (const files of ["linking", "linking/**/*.xml"]) expect(action({ files })).toMatchObject({ status: 0, stdout: expect.stringMatching(/^::warning::Symbolic links .* 1 not searched, for example "linking\/more"/) })
    // "*" stands for the name of the link, so it is searched like any other match.
    for (const files of ["linking/*", "linking/*/*.xml"]) {
      const { status, stdout } = action({ files })
      expect([status, stdout]).toEqual([1, expect.stringContaining('"far/away/bills/same.xml": invalid')])
      expect(stdout).not.toContain("::warning::Symbolic")
    }
    const named = action({ files: "linking\nlinking/more" })
    expect(named.status).toBe(1)
    expect(named.stdout).not.toContain("::warning::Symbolic")
  })

  it("checks hidden files, too", () => {
    mkdirSync(join(dir, "hidden/.deep"), { recursive: true })
    writeFileSync(join(dir, "hidden/.a.xml"), ubl)
    writeFileSync(join(dir, "hidden/.deep/b.xml"), ubl)
    for (const files of ["hidden", "hidden/**/*.xml", "hidden/.a.xml\nhidden/*/b.xml"]) expect(action({ files }).summary, files).toContain("2 of 2 valid")
  })

  it.skipIf(windows)("takes a name that looks like a pattern for both", () => {
    mkdirSync(join(dir, "names/[x]"), { recursive: true })
    mkdirSync(join(dir, "names/x"))
    for (const name of ["*.xml", "[x]/a.xml", "{a,b}.xml"]) writeFileSync(join(dir, "names", name), ubl)
    for (const name of ["b.xml", "x/a.xml", "back\\slash.xml"]) writeFileSync(join(dir, "names", name), wrongTotal)
    const names = (files: string) => [...action({ files }).stdout.matchAll(/^("names.*"): /gm)].map(([, name]) => JSON.parse(name!)).sort()
    expect(names("names/*.xml")).toEqual(["names/*.xml", "names/b.xml", "names/back\\slash.xml", "names/{a,b}.xml"])
    expect(names("names/[x]/*.xml")).toEqual(["names/[x]/a.xml", "names/x/a.xml"])
  })

  it.skipIf(windows)("fails if it cannot look into something", () => {
    mkdirSync(join(dir, "strange"))
    writeFileSync(join(dir, "strange/a.xml"), ubl)
    spawnSync("mkfifo", [join(dir, "strange/pipe.xml")])
    expect(action({ files: "strange" })).toMatchObject({ status: 1, stdout: expect.stringContaining('pipe.xml" is not a regular file') })
    rmSync(join(dir, "strange/pipe.xml"))
    symlinkSync("nowhere", join(dir, "strange/broken.xml"))
    expect(action({ files: "strange" })).toMatchObject({ status: 1, stdout: expect.stringContaining("::error file=strange/broken.xml,") })
    rmSync(join(dir, "strange/broken.xml"))
    if (process.getuid!() === 0) return // may read everything
    mkdirSync(join(dir, "strange/locked"), { mode: 0 })
    for (const files of ["strange", "strange/**/*.xml", "strange/*/*.xml"]) expect(action({ files }), files).toMatchObject({ status: 1, stdout: expect.stringMatching(/^::error::.*locked" could not be read: EACCES/) })
    chmodSync(join(dir, "strange/locked"), 0o700) // to delete it
  })

  it("fails if the command ends in a way its results do not explain", () => {
    writeFileSync(join(dir, "second.xml"), ubl)
    /** Runs the command, then changes what it says. */
    const broken = (change: string) => {
      const file = join(dir, `cli-${runs}.mjs`)
      writeFileSync(
        file,
        `import { spawnSync } from "node:child_process"
        let { status, stdout } = spawnSync(process.execPath, [...process.execArgv, ${JSON.stringify(path("../../../packages/core/src/cli.ts"))}, ...process.argv.slice(2)], { encoding: "utf8" })
        const answer = JSON.parse(stdout)
        ${change}
        process.stdout.write(JSON.stringify(answer), () => process.exit(status))`,
      )
      return action({ files: "second.xml\nout/valid.xml" }, file)
    }
    expect(broken("").status).toBe(0)
    const none = broken("answer.files = []; status = 2")
    expect([none.status, none.stdout]).toEqual([1, expect.stringContaining("returned 0 results for 2 files. It ended with exit code 2")])
    const one = broken("answer.files.pop()")
    expect([one.status, one.stdout, one.summary]).toEqual([1, expect.stringContaining("returned 1 results for 2 files"), expect.stringContaining("1 of 2 valid")])
    const wrongCode = broken("status = 1")
    expect([wrongCode.status, wrongCode.stdout]).toEqual([1, expect.stringContaining("did not end as its results say")])
    const nothing = broken("process.exit(0)")
    expect([nothing.status, nothing.stdout]).toEqual([1, expect.stringContaining("did not check the files")])
    if (!windows) {
      const killed = broken('process.stdout.write(stdout, () => process.kill(process.pid, "SIGKILL")); await new Promise((r) => setTimeout(r, 5000))')
      expect([killed.status, killed.stdout]).toEqual([1, expect.stringContaining("signal SIGKILL")])
    }
  })

  it("fails if a file was not checked, or not completely", () => {
    const unchecked = action({ files: "pom.xml" })
    expect([unchecked.status, unchecked.stdout]).toEqual([1, expect.stringContaining("::error file=pom.xml,title=Could not be checked::")])
    const incomplete = action({ files: "schema.xml" })
    expect([incomplete.status, incomplete.stdout]).toEqual([1, expect.stringMatching(/::error file=schema\.xml,line=\d+,title=XSD::/)])
    expect(incomplete.stdout).toContain("title=Not fully checked::")
  })

  it("fails if there is nothing to check or an input is wrong", () => {
    for (const inputs of [{ files: "" }, { files: "out\nnone/*.xml" }, { files: "out", "rule-set": "nonsense" }]) {
      const { status, stdout } = action(inputs)
      expect([status, stdout]).toEqual([1, expect.stringMatching(/^::error::/)])
    }
  })

  it("lets no invoice or file name add commands or markup", () => {
    expect(command("error", { file: "a,b:c\n.xml" }, "x\n::set-env::100%")).toBe("::error file=a%2Cb%3Ac%0A.xml::x%0A::set-env::100%25")
    const summary = summaryOf([{ file: "<img>|`x`", status: "invalid", findings: [{ severity: "error", title: "](x)", message: "a | b\n\n# <b>[c](http://d)</b>" }] }])
    expect(summary).not.toMatch(/<|`|\]\(|\n# /)
  })

  it("finds the line of an element, however deep and many there are", () => {
    const line = lineFinder('<a:r>\n<b/>\n<b\n c="1">\n<!-- <b> --><c/></b>\n</a:r>')
    expect(["/x:r[1]", "/r[1]/b[1]", "/r[1]/y:b[2]/@c", "/r/Q{urn:a/b}b[2]/c[1]", "/r[1]/b[3]", "/…/c[1]", "/"].map(line)).toEqual([1, 2, 3, 5, undefined, undefined, undefined])
    const before = process.memoryUsage().heapUsed
    const deep = lineFinder(`${"<a>".repeat(200)}${"<b/>\n".repeat(500_000)}${"</a>".repeat(200)}`)
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(300_000_000)
    expect(deep(`${"/a[1]".repeat(200)}/b[500000]`)).toBe(500_000)
  })

  it("says how many findings the report leaves out", () => {
    const summary = summaryOf([{ file: "a.xml", status: "invalid", findings: Array.from({ length: 150 }, () => ({ severity: "error", title: "X", message: "m" })), omitted: 7 }])
    expect(summary).toMatch(/^57 more$/m)
  })

  it("keeps the summary below GitHub's limit, problems first", () => {
    const findings = Array.from({ length: 500 }, () => ({ severity: "error" as const, title: "X", message: "m".repeat(5000) }))
    const files = Array.from({ length: 50 }, (_, i) => ({ file: `${i}.xml`, status: i ? ("invalid" as const) : ("valid" as const), findings: i ? findings : [] }))
    const summary = summaryOf(files)
    expect(Buffer.byteLength(summary)).toBeLessThan(1024 * 1024)
    expect(summary).toMatch(/\d+ more files are not shown\.\n$/)
    expect(summary.indexOf("**1.xml**")).toBeGreaterThan(0)
  })

  it.each(["日", "|", "😀"])("measures the summary in bytes and after escaping: %s", (character) => {
    const finding = { severity: "error" as const, title: "X", message: character.repeat(5000) }
    const files = Array.from({ length: 300 }, (_, i) => ({ file: `${character.repeat(80)}${i}.xml`, status: "invalid" as const, findings: Array.from({ length: 150 }, () => finding) }))
    for (const count of [1, 2, 4, 300]) {
      const summary = summaryOf(files.slice(0, count))
      expect(Buffer.byteLength(summary)).toBeLessThan(1024 * 1024)
      // Every finding is either shown or counted, and so is every file.
      const shown = summary.match(/^\| error /gm)!.length
      const more = [...summary.matchAll(/^(\d+) more$/gm)].reduce((sum, m) => sum + Number(m[1]), 0)
      const listed = summary.match(/: ❌ invalid$/gm)!.length
      const left = Number(/^(\d+) more files are not shown\.$/m.exec(summary)?.[1] ?? 0)
      expect(shown + more).toBe(listed * 150)
      expect(listed + left).toBe(count)
    }
  })
})
