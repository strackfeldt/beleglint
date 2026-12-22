import { useCallback, useEffect, useRef } from "react"
import type { Ready, Request, Response } from "./validator.worker.ts"

type Omitted<T> = T extends unknown ? Omit<T, "id"> : never

const start = () => {
  const worker = new Worker(new URL("./validator.worker.ts", import.meta.url), { type: "module" })
  const pending = new Map<number, (r: Response) => void>()
  const ready = Promise.withResolvers<void>()
  let failed = false
  worker.onmessage = ({ data }: MessageEvent<Response | Ready>) => {
    if ("ready" in data) return ready.resolve()
    pending.get(data.id)?.(data)
    pending.delete(data.id)
  }
  // The script could not be loaded or has crashed, so nobody would answer.
  const failure = { ok: false, error: "The checker could not start. Reload the page and try again." } as const
  worker.onerror = () => {
    failed = true
    for (const [id, answer] of pending) answer({ id, ...failure })
    pending.clear()
  }
  let next = 1
  const call = (request: Omitted<Request>) =>
    new Promise<Response>((resolve) => {
      const id = next++
      if (failed) return resolve({ id, ...failure })
      pending.set(id, resolve)
      void ready.promise.then(() => worker.postMessage({ ...request, id }))
    })
  return { call, stop: () => worker.terminate() }
}

/** Runs the validator in a Web Worker and returns a function that sends it requests. */
export const useValidator = () => {
  const ref = useRef<ReturnType<typeof start>>(null)
  useEffect(() => {
    const validator = (ref.current = start())
    return validator.stop
  }, [])
  return useCallback((request: Omitted<Request>) => ref.current!.call(request), [])
}
