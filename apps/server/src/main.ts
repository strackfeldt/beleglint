// The process: settings from the environment, log lines to standard output, a clean stop on a signal.
import type { AddressInfo } from "node:net"
import { ConfigError, readConfig } from "./config.ts"
import { loadPeppolRules } from "./peppol.ts"
import { startServer } from "./server.ts"

const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}

const log = (entry: object) => console.log(JSON.stringify(entry))

try {
  const config = readConfig(process.env)
  const customRuleSets = config.peppolRules === undefined ? [] : await loadPeppolRules(config.peppolRules)
  const { server, close } = await startServer(config, customRuleSets, {
    onRequest: log,
    onFault: (trace) => log({ time: new Date().toISOString(), fault: trace }),
  })
  const { address, port, family } = server.address() as AddressInfo
  log({ time: new Date().toISOString(), listening: `http://${family === "IPv6" ? `[${address}]` : address}:${port}`, ...(customRuleSets.length ? { peppolRules: [...new Set(customRuleSets.map((r) => r.ruleSet.version))] } : {}) })

  let stopping = false
  const stop = async () => {
    if (stopping) process.exit(1) // asked twice
    stopping = true
    // Docker waits 10 seconds before it kills the process.
    setTimeout(() => process.exit(1), 9000).unref()
    await close()
    process.exit(0)
  }
  process.on("SIGTERM", stop)
  process.on("SIGINT", stop)
} catch (e) {
  if (e instanceof ConfigError) fail(e.message)
  const { code } = e as NodeJS.ErrnoException
  if (code === "EADDRINUSE") fail("The port is already in use. Choose another one with BELEGLINT_PORT.")
  throw e
}
