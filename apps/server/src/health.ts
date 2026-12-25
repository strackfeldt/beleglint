// The health check of the container (Dockerfile): exits with 0 if the server answers and can check invoices.
// It asks for 4 seconds: replacing the only worker takes about one, and that is no reason to restart the container.
import { readConfig } from "./config.ts"

const url = `http://127.0.0.1:${readConfig(process.env).port}/health`
const signal = AbortSignal.timeout(4000)
let ok = false
while (!ok && !signal.aborted) {
  ok = await fetch(url, { signal }).then((response) => response.ok, () => false)
  if (!ok) await new Promise((again) => setTimeout(again, 200))
}
process.exit(ok ? 0 : 1)
