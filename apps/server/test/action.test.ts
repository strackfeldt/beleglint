// The GitHub Action as the runner starts it, with the command of this checkout.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { command, summaryOf } from "../action/output.mjs"
import { ubl, wrongTotal } from "./helpers/server.ts"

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
const action = (inputs: Record<string, string>) => {
  const summary = join(dir, `summary-${runs++}.md`)
  writeFileSync(summary, "")
  const env = Object.fromEntries(Object.entries(inputs).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value]))
  const { status, stdout } = spawnSync(process.execPath, ["--conditions=source", path("../action/main.mjs")], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, BELEGLINT_CLI: path("../../../packages/core/src/cli.ts"), GITHUB_STEP_SUMMARY: summary, ...env },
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
    symlinkSync("archive/sub", join(dir, "current"))
    // The first one is archive/same.xml: ".." is the parent of where the link leads.
    const { status, stdout, summary } = action({ files: "current/../same.xml\nsame.xml" })
    expect(status).toBe(1)
    expect(stdout).toContain("::error file=archive/same.xml,")
    expect(stdout).toContain('"same.xml": valid')
    expect(summary).toContain("1 of 2 valid")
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
