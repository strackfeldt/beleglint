// Runs in a process of its own: reads the files it is sent and says how each one went.
import { extractInvoiceFromPdf } from "../../src/pdf/extract.ts"

process.on("message", (file: Uint8Array) => {
  // What earlier files left behind does not count for this one.
  globalThis.gc?.()
  const start = process.cpuUsage()
  const outcome = (result: string, mb: number) => {
    const { user, system } = process.cpuUsage(start)
    process.send!({ result, ms: (user + system) / 1000, mb })
  }
  extractInvoiceFromPdf(file).then(
    (r) => outcome(r.ok ? "ok" : r.error, process.resourceUsage().maxRSS / 1024),
    (e: unknown) => outcome(`threw ${String(e)}`, 0),
  )
})
process.send!({ ready: true })
