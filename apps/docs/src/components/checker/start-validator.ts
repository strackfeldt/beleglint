import type { CheckError, Ready, Request, Response } from "./validator.worker.ts"

export type Omitted<T> = T extends unknown ? Omit<T, "id"> : never

/** Starts a validator in a Web Worker of its own. */
export const startValidator = () => {
  const worker = new Worker(new URL("./validator.worker.ts", import.meta.url), { type: "module" })
  const pending = new Map<number, (r: Response) => void>()
  const ready = Promise.withResolvers<void>()
  let started = false
  let failure: { readonly ok: false; readonly error: CheckError } | undefined
  worker.onmessage = ({ data }: MessageEvent<Response | Ready>) => {
    if ("ready" in data) {
      started = true
      return ready.resolve()
    }
    pending.get(data.id)?.(data)
    pending.delete(data.id)
  }
  /** From now on nobody answers, so every request gets this error, also those that are waiting. */
  const end = (kind: "start" | "crash" | "cancelled") => {
    const f = (failure ??= { ok: false, error: { kind } })
    for (const [id, answer] of pending) answer({ id, ...f })
    pending.clear()
  }
  // The script could not be loaded or has crashed.
  worker.onerror = () => end(started ? "crash" : "start")
  let next = 1
  /** `transfer`: buffers to hand to the worker instead of copying them. */
  const call = (request: Omitted<Request>, transfer: Transferable[] = []) =>
    new Promise<Response>((resolve) => {
      const id = next++
      if (failure) return resolve({ id, ...failure })
      pending.set(id, resolve)
      void ready.promise.then(() => pending.has(id) && worker.postMessage({ ...request, id }, transfer))
    })
  const stop = () => {
    worker.terminate()
    end("cancelled")
  }
  return { call, isReady: () => started, stop }
}
