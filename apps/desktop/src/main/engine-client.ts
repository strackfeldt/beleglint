import { join } from "node:path"
import { utilityProcess, type UtilityProcess } from "electron"
import type { Work } from "./work.ts"

interface Pending {
  readonly resolve: (value: never) => void
  readonly reject: (error: Error) => void
}

let child: UtilityProcess | undefined
let next = 0
const pending = new Map<number, Pending>()

const start = () => {
  const started = utilityProcess.fork(join(import.meta.dirname, "engine.js"), [], { serviceName: "beleglint engine" })
  started.on("message", ({ id, value, error }: { id: number; value: never; error?: string }) => {
    const request = pending.get(id)
    pending.delete(id)
    if (error === undefined) request?.resolve(value)
    else request?.reject(new Error(error))
  })
  started.on("exit", () => {
    child = undefined // the next request starts a new one
    for (const { reject } of pending.values()) reject(new Error("The check stopped unexpectedly."))
    pending.clear()
  })
  return started
}

const call =
  <K extends keyof Work>(task: K) =>
  (...args: Parameters<Work[K]>) =>
    new Promise<Awaited<ReturnType<Work[K]>>>((resolve, reject) => {
      const id = next++
      pending.set(id, { resolve, reject })
      child ??= start()
      child.postMessage({ id, task, args })
    })

/** `work`, run in the engine process. */
export const engine = { validate: call("validate"), read: call("read"), create: call("create"), createPdf: call("createPdf"), previewPages: call("previewPages"), checkDesign: call("checkDesign"), preparePdf: call("preparePdf"), ruleSets: call("ruleSets") } satisfies Record<keyof Work, unknown>
export type Engine = typeof engine
