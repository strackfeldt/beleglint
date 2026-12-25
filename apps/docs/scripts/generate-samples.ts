// Checks the sample invoices for the home page and writes src/generated/samples.json, so that the page
// shows what the validator and the command line really answer.
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createValidator, type Report } from "beleglint"

export interface Samples {
  broken: Report
  valid: Report
  /** What `beleglint` prints for broken.xml. */
  cli: string
}

const samples = join(import.meta.dirname, "../public/samples")
const validator = createValidator()
const check = (name: string) => validator.validate(readFileSync(join(samples, name), "utf8"))
const [broken, valid] = [await check("broken.xml"), await check("valid.xml")]
await validator.dispose()

const run = () => {
  const cli = fileURLToPath(new URL("cli.ts", import.meta.resolve("beleglint")))
  try {
    return execFileSync(process.execPath, ["--conditions=source", cli, "broken.xml"], { cwd: samples, encoding: "utf8" })
  } catch (e) {
    const { status, stdout } = e as { status: number; stdout: string }
    if (status !== 1) throw e // 1: the invoice is invalid, as it should be
    return stdout
  }
}

const out = join(import.meta.dirname, "../src/generated")
mkdirSync(out, { recursive: true })
writeFileSync(join(out, "samples.json"), JSON.stringify({ broken, valid, cli: run().trim() } satisfies Samples))
console.log(`src/generated/samples.json: ${broken.findings.length} findings`)
