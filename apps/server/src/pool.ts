// Workers that take one job each. One that takes too long, needs too much memory or fails in an
// unexpected way is replaced; only its own job is lost. Each is a process of its own (child.ts): when
// memory runs out, V8 may end the whole process, whatever limits a thread has.
import { type ChildProcess, fork } from "node:child_process"
import { once } from "node:events"
import { fileURLToPath } from "node:url"
import type { CustomRuleSet } from "beleglint"
import { ApiError } from "./errors.ts"
import { sizeOf, watchMemory } from "./memory.ts"
import type { Job, Message, WorkerData } from "./worker.ts"

export interface Answer {
  readonly status: number
  readonly body: Uint8Array<ArrayBuffer>
}

export interface PoolOptions {
  readonly workers: number
  readonly workerMemoryMb: number
  readonly timeoutMs: number
  /** In bytes. */
  readonly maxAnswer: number
  /** Rules besides those that come with beleglint. */
  readonly customRuleSets: ReadonlyArray<CustomRuleSet>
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
  /** Set once a worker has it: nobody waits for the answer any more. */
  abandon?: () => void
}

const RESTART_MS = 1000
/** How often to look at the memory while a worker is busy. Small invoices are done before the first time. */
const WATCH_MS = 5

export const createPool = ({ workers: size, workerMemoryMb, timeoutMs, maxAnswer, customRuleSets, maxWaiting, onFault }: PoolOptions) => {
  const waiting: Task[] = []
  /** Workers that can take a job, with the function that gives them one. */
  const idle: Array<(task: Task) => void> = []
  /** All workers, with the function that ends one because memory is short. */
  const processes = new Map<ChildProcess, () => void>()
  let closed = false
  /** Workers that have started and can work, or are working. */
  let alive = 0
  /** How many workers have a job. */
  let working = 0

  const isShort = watchMemory()
  /** The worker that was ended for lack of memory, until its memory is free. */
  let ending: ChildProcess | undefined
  let watch: NodeJS.Timeout | undefined
  const look = () => {
    watch = undefined
    if (working === 0 || closed) return
    if (!ending && isShort!()) {
      // One without a job can also be the largest, after a large file. Then no request is lost.
      let most = 0
      let end: (() => void) | undefined
      for (const [worker, endWorker] of processes) {
        const size = sizeOf(worker.pid)
        if (size <= most) continue
        most = size
        ending = worker
        end = endWorker
      }
      ending?.once("exit", () => (ending = undefined))
      end?.()
    }
    watch = setTimeout(look, WATCH_MS)
  }

  const tooMuch = () => new ApiError("limit-exceeded", "Processing the request needs more memory than allowed.")
  const busy = () => new ApiError("busy", "The server is busy. Try again in a moment.")

  const next = () => {
    while (idle.length && waiting.length) {
      const task = waiting.shift()!
      clearTimeout(task.timer)
      idle.pop()!(task)
    }
  }

  const start = () => {
    if (closed) return
    const started = performance.now()
    let worker: ChildProcess
    try {
      worker = fork(fileURLToPath(new URL("./child.ts", import.meta.url)), {
        execArgv: [...process.execArgv, "--expose-gc"], // for worker.ts
        serialization: "advanced",
        // Nothing a library prints may reach the logs: it could quote an invoice.
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      })
    } catch (e) {
      // Node throws if the system has no memory for a process, and reports other reasons as an "error".
      onFault(`worker: ${(e as NodeJS.ErrnoException).code ?? (e as Error).constructor.name}`)
      setTimeout(start, RESTART_MS)
      return
    }
    // Not before it has started: one that cannot has no send(), only an "error" that is still to come.
    worker.once("spawn", () => worker.send({ memoryMb: workerMemoryMb, maxAnswer, customRuleSets } satisfies WorkerData))
    let ready = false
    let readyAt = 0
    /** How long this worker took to start: what it costs to replace it. */
    let startMs = 0
    let current: Task | undefined
    let ended = false

    /** The worker is gone or must go: answer its job and start another one. */
    const replace = (reason: ApiError) => {
      ended = true
      processes.delete(worker)
      if (current) working--
      const at = idle.indexOf(take)
      if (at >= 0) idle.splice(at, 1)
      clearTimeout(current?.timer)
      current?.reject(reason)
      worker.kill("SIGKILL")
      if (ready) alive--
      // One that does not start, or ends right after that without a job, would do so again and again.
      if (ready && (current || performance.now() - readyAt >= RESTART_MS)) start()
      else setTimeout(start, RESTART_MS)
    }
    const internal = (trace: string) => {
      if (ended || closed) return
      onFault(trace)
      replace(new ApiError("internal", "The server failed to process the request."))
    }
    /** Out of memory. Without a job, that is not the fault of a request. */
    const exhausted = (how: string) => {
      if (!ready) return internal("worker: not enough memory to start")
      if (!current) return internal(`worker: ${how} without a request`)
      if (!ended && !closed) replace(tooMuch())
    }
    processes.set(worker, () => replace(tooMuch()))

    const take = (task: Task) => {
      const taken = performance.now()
      current = task
      working++
      if (isShort) watch ??= setTimeout(look, WATCH_MS)
      task.timer = setTimeout(() => replace(new ApiError("limit-exceeded", `Processing the request takes longer than the allowed ${timeoutMs / 1000} seconds.`)), timeoutMs)
      // Most work is done sooner than a new worker is ready, so it may run for as long as that would
      // take. Clients that keep leaving therefore cost at most twice the time of a start each.
      task.abandon = () => {
        if (current !== task || ended) return
        clearTimeout(task.timer)
        task.timer = setTimeout(() => replace(busy()), Math.max(0, Math.min(startMs, timeoutMs) - (performance.now() - taken)))
      }
      worker.send(task.job)
    }

    worker.on("message", (message: Message) => {
      if (ended) return
      if ("exhausted" in message) return exhausted("out of memory")
      if ("trace" in message) return internal(message.trace)
      if ("ready" in message) {
        ready = true
        readyAt = performance.now()
        startMs = readyAt - started
        alive++
      } else {
        clearTimeout(current?.timer)
        current?.resolve(message)
        if (current) working--
        current = undefined
      }
      idle.push(take)
      next()
    })
    // Out of memory: V8 aborts, and the system kills. We do so only after `ended`.
    worker.on("exit", (code, signal) => {
      const how = signal ?? `exit code ${code}`
      if (ready && (signal === "SIGABRT" || signal === "SIGKILL" || code === 134)) exhausted(how)
      else internal(`worker: ${how}`)
    })
    worker.on("error", (e: NodeJS.ErrnoException) => internal(`worker: ${e.code ?? e.constructor.name}`))
  }
  for (let i = 0; i < size; i++) start()

  return {
    /** Rejects with an ApiError. */
    run: (job: Job, signal: AbortSignal): Promise<Answer> =>
      new Promise((resolve, reject) => {
        if (waiting.length >= maxWaiting || signal.aborted) return reject(busy())
        const task: Task = { job, resolve, reject }
        const leave = () => {
          const at = waiting.indexOf(task)
          if (at < 0) return task.abandon?.()
          waiting.splice(at, 1)
          clearTimeout(task.timer)
          reject(busy())
        }
        task.timer = setTimeout(leave, timeoutMs)
        signal.addEventListener("abort", leave, { once: true })
        waiting.push(task)
        next()
      }),
    /** Whether any worker is ready. It is not while the only one is being replaced, or if they cannot start, for example because rule files are missing. */
    healthy: () => alive > 0,
    close: async () => {
      closed = true
      await Promise.all([...processes.keys()].map((p) => (p.kill("SIGKILL") ? once(p, "exit") : undefined)))
    },
  }
}
export type Pool = ReturnType<typeof createPool>
