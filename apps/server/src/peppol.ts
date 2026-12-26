// The rules of OpenPeppol, from a directory of whoever runs the server. They are read once, at the start, so
// that all workers have the same ones, also those that replace another. Nothing is ever downloaded.
import { once } from "node:events"
import { Worker } from "node:worker_threads"
import type { CustomRuleSet } from "beleglint"
import { readPeppolRules } from "beleglint/peppol"
import { ConfigError } from "./config.ts"

/** Fails if any of the rules cannot be used: workers would fail to start, or Peppol invoices only once one arrives. */
export const loadPeppolRules = async (path: string): Promise<CustomRuleSet[]> => {
  try {
    const ruleSets = await readPeppolRules(path)
    // In a thread of its own, which takes the 100 MB that compiling needs with it.
    await once(new Worker(new URL("./check-rules.ts", import.meta.url), { workerData: ruleSets }), "exit") // rejects on "error"
    return ruleSets
  } catch (e) {
    throw new ConfigError(`The Peppol rules cannot be used (BELEGLINT_PEPPOL_RULES): ${(e as Error).message.replace(/\.$/, "")}. How to get them: https://beleglint.tstr.app/docs/server#peppol`)
  }
}
