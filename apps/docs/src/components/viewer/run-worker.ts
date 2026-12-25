/** Why a worker gave no answer. `start`: its code could not be loaded. */
export type WorkerFailure = "start" | "timeout" | "crash"

/**
 * Has one message answered by a worker of its own, which is ended afterwards. The worker has to send "ready"
 * first. Settles with nothing once `signal` aborts.
 */
export const runWorker = async <Answer>(start: () => Worker, message: unknown, signal: AbortSignal, limitMs: number): Promise<{ readonly answer: Answer } | { readonly failure: WorkerFailure } | undefined> => {
  if (signal.aborted) return
  const worker = start()
  let started = false
  const { promise, resolve } = Promise.withResolvers<{ readonly answer: Answer } | { readonly failure: WorkerFailure } | undefined>()
  const timer = setTimeout(() => resolve({ failure: started ? "timeout" : "start" }), limitMs)
  signal.addEventListener("abort", () => resolve(undefined), { once: true })
  worker.onerror = () => resolve({ failure: started ? "crash" : "start" })
  worker.onmessage = ({ data }: MessageEvent<Answer | "ready">) => {
    if (data === "ready") {
      started = true
      worker.postMessage(message)
    } else resolve({ answer: data })
  }
  try {
    return await promise
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
}
