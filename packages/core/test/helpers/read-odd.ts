// Runs in a process of its own: reads the PDFs it is sent, adds an invoice to them, or validates XML, and says how each one went.
import { readFileSync } from "node:fs"
import { InputError, NoMatchingRuleSet, validate } from "../../src/index.ts"
import { embedInvoice, PdfInputError } from "../../src/pdf.ts"
import { extractInvoiceFromPdf } from "../../src/pdf/extract.ts"

const xml = readFileSync(new URL("../fixtures/xrechnung.cii.xml", import.meta.url))
const read = async (file: Uint8Array) => {
  const r = await extractInvoiceFromPdf(file)
  return r.ok ? "ok" : r.error
}
const write = (file: Uint8Array) =>
  embedInvoice(file, xml, { allowNonConformant: true }).then(
    () => "written",
    (e: unknown) => {
      if (e instanceof PdfInputError) return e.message
      throw e
    },
  )
const check = (file: string) =>
  validate(file).then(
    () => "ok",
    (e: unknown) => {
      if (e instanceof InputError || e instanceof NoMatchingRuleSet) return e.message.slice(0, 1000)
      throw e
    },
  )
const run = { read, write, xml: check }[process.argv[2]!] as (file: Uint8Array | string) => Promise<string>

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
    (e: unknown) => outcome(`threw ${String((e as Error).stack)}`, 0),
  )
})
process.send!({ ready: true })
