// Runs in a process of its own: reads the PDFs it is sent, or validates or reads XML, and says how each one went.
import { InputError, NoMatchingRuleSet, validate } from "../../src/index.ts"
import { extractInvoiceFromPdf } from "../../src/pdf/extract.ts"

const pdf = async (file: Uint8Array) => {
  const r = await extractInvoiceFromPdf(file)
  return r.ok ? "ok" : r.error
}
const xml = (file: string) =>
  validate(file).then(
    () => "ok",
    (e: unknown) => {
      if (e instanceof InputError || e instanceof NoMatchingRuleSet) return e.message.slice(0, 1000)
      throw e
    },
  )
const run = { pdf, xml }[process.argv[2]!] as (file: Uint8Array | string) => Promise<string>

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
