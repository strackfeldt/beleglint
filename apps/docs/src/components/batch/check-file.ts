// Reads one file and has it checked, both within a time limit.
import type { Report } from "beleglint"
import type { startValidator } from "../checker/start-validator.ts"
import type { CheckError } from "../checker/validator.worker.ts"
import { orAbort } from "./abort.ts"
import { MAX_BYTES, readBytes, type Picked } from "./files.ts"

/** Generous, because the first file also waits for the rules to load. */
const TIME_LIMIT_MS = 120_000
/** Findings kept for each file; an unusual file can have many thousands. */
const MAX_FINDINGS = 100

export type BatchError = CheckError | { readonly kind: "unreadable" | "size" | "timeout" }
export type Outcome = { readonly report: Report } | { readonly error: BatchError }

/** Rejects only if `signal` aborts. */
export const checkFile = async (
  validator: Pick<ReturnType<typeof startValidator>, "call" | "isReady">,
  { file }: Picked,
  signal: AbortSignal,
  timeLimit = TIME_LIMIT_MS,
): Promise<Outcome> => {
  signal.throwIfAborted()
  if (!file) return { error: { kind: "unreadable" } }
  if (file.size > MAX_BYTES) return { error: { kind: "size" } }

  const late = new AbortController()
  const timer = setTimeout(() => late.abort(), timeLimit)
  const either = AbortSignal.any([signal, late.signal])
  let bytes: Uint8Array<ArrayBuffer> | undefined
  try {
    bytes = await readBytes(file, either)
    either.throwIfAborted()
    const r = await orAbort(validator.call({ kind: "validate", bytes, options: {}, maxFindings: MAX_FINDINGS }, [bytes.buffer]), either)
    return r.ok && "report" in r ? { report: r.report } : { error: r.ok ? { kind: "other", message: "Unexpected answer" } : r.error }
  } catch (e) {
    signal.throwIfAborted()
    // If the worker has not even started, the file is not to blame.
    if (late.signal.aborted) return { error: { kind: !bytes || validator.isReady() ? "timeout" : "start" } }
    if (!bytes) return { error: { kind: "unreadable" } } // moved, changed or deleted since it was chosen
    throw e
  } finally {
    clearTimeout(timer)
  }
}
