// Runs in its own process: checking takes all of a CPU core, and an invoice that brings the engine
// down must not take the window with it.
import { work } from "./work.ts"

process.parentPort.on("message", async ({ data }) => {
  const { id, task, args } = data as { id: number; task: keyof typeof work; args: never[] }
  try {
    const value = await (work[task] as (...args: never[]) => Promise<unknown>)(...args)
    process.parentPort.postMessage({ id, value })
  } catch (e) {
    process.parentPort.postMessage({ id, error: e instanceof Error ? e.message : String(e) })
  }
})
