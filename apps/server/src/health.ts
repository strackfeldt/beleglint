// The health check of the container (Dockerfile): exits with 0 if the server answers and can check invoices.
import { readConfig } from "./config.ts"

const { ok } = await fetch(`http://127.0.0.1:${readConfig(process.env).port}/health`, { signal: AbortSignal.timeout(4000) }).catch(() => ({ ok: false }))
process.exit(ok ? 0 : 1)
