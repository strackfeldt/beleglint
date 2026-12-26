// Runs in a process of its own: reads the PDFs it is sent or adds an invoice to them, or validates or reads XML, and says how each one went.
import { readFileSync } from "node:fs"
import { toJson } from "../../src/cli/commands.ts"
import { chunks } from "../../src/cli/output.ts"
import { InputError, NoMatchingRuleSet, validate } from "../../src/index.ts"
import { embedInvoice, PdfInputError } from "../../src/pdf.ts"
import { extractInvoiceFromPdf } from "../../src/pdf/extract.ts"
import { readInvoice } from "../../src/read.ts"

const pdf = async (file: Uint8Array) => {
  const r = await extractInvoiceFromPdf(file)
  return r.ok ? "ok" : r.error
}
const invoice = readFileSync(new URL("../fixtures/xrechnung.cii.xml", import.meta.url))
const write = (file: Uint8Array) =>
  embedInvoice(file, invoice, { allowNonConformant: true }).then(
    () => "written",
    (e: unknown) => {
      if (e instanceof PdfInputError) return e.message
      throw e
    },
  )
const refused = (e: unknown) => {
  if (e instanceof InputError || e instanceof NoMatchingRuleSet) return e.message
  throw e
}
const xml = (file: Uint8Array | string) =>
  validate(file).then((report) => {
    // Whoever gets a report sends or stores it.
    const { length } = JSON.stringify(report)
    return length < 100_000_000 ? "ok" : `a report of ${length} characters`
  }, refused)
const read = (file: Uint8Array | string) =>
  readInvoice(file).then((result) => {
    // Everything is in it, so it can be too long for one text. The command line writes it like this.
    for (const _ of chunks(toJson(result)));
    return "ok"
  }, refused)
const run = { pdf, write, xml, small: xml, read, full: xml, fullRead: read }[process.argv[2]!] as (file: Uint8Array | string) => Promise<string>

process.on("message", (file: Uint8Array | string) => {
  // What earlier files left behind does not count for this one.
  globalThis.gc?.()
  const start = process.cpuUsage()
  const outcome = (result: string, mb: number) => {
    const { user, system } = process.cpuUsage(start)
    process.send!({ result, ms: (user + system) / 1000, mb })
  }
  run(file).then(
    (result) => outcome(result, process.resourceUsage().maxRSS / 1024),
    (e: unknown) => outcome(`threw ${String(e)}`, 0),
  )
})
process.send!({ ready: true })
