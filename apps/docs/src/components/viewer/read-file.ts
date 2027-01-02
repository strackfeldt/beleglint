import type { ReadResult } from "beleglint/read"
import { MAX_BYTES, readBytes } from "@/components/batch/files"
import type { ReadResponse } from "./reader.worker"
import { runWorker } from "./run-worker"

export type ReadError = { readonly kind: "size" } | { readonly kind: "unreadable" } | { readonly kind: "stalled" } | { readonly kind: "start" } | { readonly kind: "timeout" } | { readonly kind: "input" | "other"; readonly message: string }
export type Opened = { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer>; readonly result: ReadResult } | { readonly ok: false; readonly error: ReadError; readonly bytes?: Uint8Array<ArrayBuffer> }

/** An invoice takes milliseconds; whatever needs this long will not end. */
const TIME_LIMIT_MS = 30_000

/** Reads a file in a worker of its own, which is ended afterwards. Settles with nothing once `signal` aborts. */
export const readFile = async (file: File, signal: AbortSignal): Promise<Opened | undefined> => {
  if (file.size > MAX_BYTES) return { ok: false, error: { kind: "size" } }
  const late = new AbortController()
  const lateTimer = setTimeout(() => late.abort(), TIME_LIMIT_MS)
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = await readBytes(file, AbortSignal.any([signal, late.signal]))
  } catch {
    if (signal.aborted) return
    return { ok: false, error: { kind: late.signal.aborted ? "stalled" : "unreadable" } } // unreadable: moved, changed or deleted since it was chosen
  } finally {
    clearTimeout(lateTimer)
  }
  const settled = await runWorker<ReadResponse>(() => new Worker(new URL("./reader.worker.ts", import.meta.url), { type: "module" }), bytes, signal, TIME_LIMIT_MS)
  if (!settled) return
  if ("failure" in settled) return { ok: false, error: settled.failure === "crash" ? { kind: "other", message: "" } : { kind: settled.failure } }
  const { answer } = settled
  return answer.ok ? { ok: true, bytes, result: answer.result } : { ...answer, bytes }
}
