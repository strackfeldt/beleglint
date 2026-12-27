// The process of one worker (pool.ts). The work is done in a thread, because that can usually end at its
// memory limit without the process. When V8 or the system ends the process all the same, the server goes on.
import { writeFileSync } from "node:fs"
import { Worker } from "node:worker_threads"
import type { Job, Message, WorkerData } from "./worker.ts"

// When the memory of the container or the machine runs out, Linux ends the process with the highest score.
// That must be a worker, not the server. It is no guarantee, so pool.ts ends a worker before the container gets
// there (memory.ts); this is for when that comes too late, and for a machine without such a limit.
try {
  writeFileSync("/proc/self/oom_score_adj", "1000")
} catch {} // another system

const send = (message: Message) => void process.send!(message)

// The first message has the settings, all others are jobs.
process.once("message", (data: WorkerData) => {
  const thread = new Worker(new URL("./worker.ts", import.meta.url), {
    workerData: data,
    // At the limit, Node gives a thread 16 MB more to end in. Moving new objects to the old ones is one step,
    // so there must be less than that of them, or V8 ends the process.
    resourceLimits: { maxOldGenerationSizeMb: data.memoryMb, maxYoungGenerationSizeMb: 8 },
  })
  thread.on("message", send)
  // The message of an error may quote the invoice, so only its code is passed on.
  thread.on("error", (e: NodeJS.ErrnoException) => send(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? { exhausted: true } : { trace: `worker: ${e.code ?? e.constructor.name}` }))
  thread.on("exit", (code) => send({ trace: `worker: exit code ${code}` }))

  process.on("message", (job: Job) => {
    const body = Uint8Array.from(job.body) // of its own, so that it can be moved
    thread.postMessage({ ...job, body } satisfies Job, [body.buffer])
  })
})
// The server is gone.
process.on("disconnect", () => process.exit())
// A signal for all processes, as from Ctrl+C: the server decides when the work ends.
process.on("SIGINT", () => {})
process.on("SIGTERM", () => {})
