import { useCallback, useEffect, useRef } from "react"
import { renewing } from "./renewing"
import type { CheckError, Ready, Request, Response } from "./validator.worker.ts"

type Omitted<T> = T extends unknown ? Omit<T, "id"> : never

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
  // The script could not be loaded or has crashed, so nobody would answer.
  worker.onerror = () => {
    const f = (failure = { ok: false, error: { kind: started ? "crash" : "start" } })
    for (const [id, answer] of pending) answer({ id, ...f })
    pending.clear()
  }
  let next = 1
  /** `transfer`: buffers to hand to the worker instead of copying them. */
  const call = (request: Omitted<Request>, transfer: Transferable[] = []) =>
    new Promise<Response>((resolve) => {
      const id = next++
      if (failure) return resolve({ id, ...failure })
      pending.set(id, resolve)
      void ready.promise.then(() => worker.postMessage({ ...request, id }, transfer))
    })
  return { call, isReady: () => started, stop: () => worker.terminate() }
}

/** Runs the validator in a Web Worker and returns a function that sends it requests. */
export const useValidator = () => {
  const ref = useRef<ReturnType<typeof renewing>>(null)
  useEffect(() => {
    const validator = (ref.current = renewing(startValidator))
    return validator.stop
  }, [])
  return useCallback((request: Omitted<Request>) => ref.current!.call(request), [])
}
