// The thread that does the work of a worker (child.ts): checking an invoice blocks the thread it runs in,
// and an invoice made to use up time or memory must not take the server down. pool.ts ends the worker
// when it exceeds a limit.
import { parentPort, workerData } from "node:worker_threads"
import type { CustomRuleSet } from "beleglint"
import { ApiError } from "./errors.ts"
import { operations, warmUp } from "./operations.ts"

export interface Job {
  readonly path: string
  readonly query: string
  readonly body: Uint8Array<ArrayBuffer>
}
export interface WorkerData {
  readonly memoryMb: number
  /** In bytes. */
  readonly maxAnswer: number
  /** Used by operations.ts. */
  readonly customRuleSets: ReadonlyArray<CustomRuleSet>
}
/** `trace`: an error nobody expected; the thread may be in a bad state. `exhausted`: out of memory or stack. */
export type Message = { readonly ready: true } | { readonly exhausted: true } | { readonly trace: string } | { readonly status: number; readonly body: Uint8Array<ArrayBuffer> }

const { memoryMb, maxAnswer } = workerData as WorkerData
const port = parentPort!
const send = (message: Message, transfer: ArrayBuffer[] = []) => port.postMessage(message, transfer)
const answer = (status: number, value: unknown): void => {
  const body = new TextEncoder().encode(JSON.stringify(value))
  if (body.length > maxAnswer) {
    const { status, body } = new ApiError("limit-exceeded", `The answer would be larger than ${maxAnswer / 1024 / 1024} MB.`)
    return answer(status, body)
  }
  send({ status, body }, [body.buffer])
}

/** Where an error happened, without its message, which may quote the invoice. */
const traceOf = (e: unknown): string => {
  if (!(e instanceof Error)) return "unknown error"
  const stack = e.stack ?? ""
  const end = stack.indexOf(e.message) + e.message.length
  const frames = stack.includes(e.message) ? stack.slice(end).split("\n").filter((line) => /^ {4}at /.test(line)) : []
  return [e.constructor.name, ...frames].join("\n")
}

// The heap has a limit of its own (resourceLimits in child.ts), but the bytes a compressed PDF
// unpacks to are outside of it. Half as much is plenty for them: an invoice of 10 MB needs 80 MB.
// This is no guarantee: the timer runs only when the work lets go of the thread. The hard limit is
// that of the container, which the guide recommends.
const maxBytes = (memoryMb / 2) * 1024 * 1024
let working = false
setInterval(() => {
  if (working && process.memoryUsage().arrayBuffers > maxBytes) send({ exhausted: true })
}, 20).unref()

const work = async ({ path, query, body }: Job) => {
  try {
    answer(200, await operations[path]!(body, new URLSearchParams(query)))
  } catch (e) {
    if (e instanceof ApiError) answer(e.status, e.body)
    // Stack overflow, or a string or buffer that would be too long
    else if (e instanceof RangeError) send({ exhausted: true })
    else send({ trace: traceOf(e) })
  }
}
port.on("message", async (job: Job) => {
  working = true
  await work(job)
  working = false
  // What a large file leaves behind must not count for the next one. Small ones hardly ever get here.
  if (process.memoryUsage().arrayBuffers > maxBytes / 8) gc!()
})

await warmUp()
send({ ready: true })
