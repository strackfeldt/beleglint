// Worker threads that take one job each. A thread that takes too long, needs too much memory or
// fails in an unexpected way is replaced; only its own job is lost.
import { Worker } from "node:worker_threads"
import { ApiError } from "./errors.ts"
import type { Job, Message } from "./worker.ts"

export interface Answer {
  readonly status: number
  readonly body: Uint8Array<ArrayBuffer>
}

export interface PoolOptions {
  readonly workers: number
  readonly workerMemoryMb: number
  readonly timeoutMs: number
  /** Further jobs are turned away. */
  readonly maxWaiting: number
  /** Something is wrong with the server, not with an invoice. */
  readonly onFault: (trace: string) => void
}

interface Task {
  readonly job: Job
  readonly resolve: (answer: Answer) => void
  readonly reject: (error: ApiError) => void
  timer?: NodeJS.Timeout
}

const RESTART_MS = 1000

export const createPool = ({ workers: size, workerMemoryMb, timeoutMs, maxWaiting, onFault }: PoolOptions) => {
  const waiting: Task[] = []
  /** Threads that can take a job, with the function that gives them one. */
  const idle: Array<(task: Task) => void> = []
  const threads = new Set<Worker>()
  let closed = false
  let healthy = false

  const busy = () => new ApiError("busy", "The server is busy. Try again in a moment.")

  const next = () => {
    while (idle.length && waiting.length) {
      const task = waiting.shift()!
      clearTimeout(task.timer)
      idle.pop()!(task)
    }
  }

  const start = () => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), {
      workerData: { memoryMb: workerMemoryMb },
      resourceLimits: { maxOldGenerationSizeMb: workerMemoryMb },
      // Nothing a library prints may reach the logs: it could quote an invoice.
      stdout: true,
      stderr: true,
    })
    worker.stdout.resume()
    worker.stderr.resume()
    threads.add(worker)
    let ready = false
    let current: Task | undefined
    let ended = false

    /** The thread is gone or must go: answer its job and start another one. */
    const replace = (reason: ApiError) => {
      ended = true
      threads.delete(worker)
      const at = idle.indexOf(take)
      if (at >= 0) idle.splice(at, 1)
      clearTimeout(current?.timer)
      current?.reject(reason)
      void worker.terminate()
      if (ready) start()
      else {
        healthy = false // it did not even start
        setTimeout(() => closed || start(), RESTART_MS)
      }
    }
    const internal = (trace: string) => {
      if (ended || closed) return
      onFault(trace)
      replace(new ApiError("internal", "The server failed to process the request."))
    }
    const exhausted = () => ended || replace(new ApiError("limit-exceeded", "Processing the request needs more memory than allowed."))

    const take = (task: Task) => {
      current = task
      task.timer = setTimeout(() => replace(new ApiError("limit-exceeded", `Processing the request takes longer than the allowed ${timeoutMs / 1000} seconds.`)), timeoutMs)
      worker.postMessage(task.job, [task.job.body.buffer])
    }

    worker.on("message", (message: Message) => {
      if (ended) return
      if ("exhausted" in message) return exhausted()
      if ("trace" in message) return internal(message.trace)
      if ("ready" in message) {
        ready = healthy = true
      } else {
        clearTimeout(current?.timer)
        current?.resolve(message)
        current = undefined
      }
      idle.push(take)
      next()
    })
    // The message of an error may quote the invoice, so only its code is passed on.
    worker.on("error", (e: NodeJS.ErrnoException) => (e.code === "ERR_WORKER_OUT_OF_MEMORY" && ready ? exhausted() : internal(`worker: ${e.code ?? e.constructor.name}`)))
    worker.on("exit", (code) => internal(`worker: exit code ${code}`))
  }
  for (let i = 0; i < size; i++) start()

  return {
    /** Takes the body: its buffer is moved to the thread. Rejects with an ApiError. */
    run: (job: Job, signal: AbortSignal): Promise<Answer> =>
      new Promise((resolve, reject) => {
        if (waiting.length >= maxWaiting || signal.aborted) return reject(busy())
        const task: Task = { job, resolve, reject }
        const leave = () => {
          const at = waiting.indexOf(task)
          if (at < 0) return // a thread has it
          waiting.splice(at, 1)
          clearTimeout(task.timer)
          reject(busy())
        }
        task.timer = setTimeout(leave, timeoutMs)
        signal.addEventListener("abort", leave, { once: true })
        waiting.push(task)
        next()
      }),
    /** False until the first thread is ready, and if threads cannot start, for example because rule files are missing. */
    healthy: () => healthy,
    close: async () => {
      closed = true
      await Promise.all([...threads].map((t) => t.terminate()))
    },
  }
}
export type Pool = ReturnType<typeof createPool>
