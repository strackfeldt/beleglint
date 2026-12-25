import type { ReadResult } from "beleglint/read"
import { MAX_BYTES } from "@/components/batch/files"
import type { ReadResponse } from "./reader.worker"

export type ReadError = { readonly kind: "size" } | { readonly kind: "unreadable" } | { readonly kind: "start" } | { readonly kind: "timeout" } | { readonly kind: "input" | "other"; readonly message: string }
export type Opened = { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer>; readonly result: ReadResult } | { readonly ok: false; readonly error: ReadError }

/** An invoice takes milliseconds; whatever needs this long will not end. */
const TIME_LIMIT_MS = 30_000

/** Reads a file in a worker of its own, which is ended afterwards. Settles with nothing once `signal` aborts. */
export const readFile = async (file: File, signal: AbortSignal): Promise<Opened | undefined> => {
  if (file.size > MAX_BYTES) return { ok: false, error: { kind: "size" } }
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    return signal.aborted ? undefined : { ok: false, error: { kind: "unreadable" } } // moved, changed or deleted since it was chosen
  }
  if (signal.aborted) return
  const worker = new Worker(new URL("./reader.worker.ts", import.meta.url), { type: "module" })
  let started = false
  const { promise, resolve } = Promise.withResolvers<Opened | undefined>()
  const timer = setTimeout(() => resolve({ ok: false, error: { kind: started ? "timeout" : "start" } as ReadError }), TIME_LIMIT_MS)
  signal.addEventListener("abort", () => resolve(undefined), { once: true })
  worker.onerror = () => resolve({ ok: false, error: started ? { kind: "other", message: "" } : { kind: "start" } })
  worker.onmessage = ({ data }: MessageEvent<ReadResponse | "ready">) => {
    if (data === "ready") {
      started = true
      worker.postMessage(bytes)
    } else resolve(data.ok ? { ok: true, bytes, result: data.result } : data)
  }
  try {
    return await promise
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
}
