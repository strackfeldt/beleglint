import { useCallback, useEffect, useRef, useState } from "react"
import type { Report } from "beleglint"
import { startValidator } from "@/components/checker/use-validator"
import type { CheckError } from "@/components/checker/validator.worker.ts"
import { collect, MAX_BYTES, type Picked, type Source } from "./files"

/** Generous, because the first file also waits for the rules to load. */
const TIME_LIMIT_MS = 120_000
/** Findings kept for each file; an unusual file can have many thousands. */
const MAX_FINDINGS = 100
/** Each has a worker with its own copy of the rules. */
const LANES = 3
/** How often the page shows new results. */
const REFRESH_MS = 200

export type BatchError = CheckError | { readonly kind: "unreadable" | "size" | "timeout" }
export type Outcome = { readonly report: Report } | { readonly error: BatchError }

/** `collecting`: looking for invoices in the folders. `stopped`: some files are not checked yet. */
export type Phase = "idle" | "collecting" | "running" | "stopped" | "done"
export interface Batch {
  readonly phase: Phase
  readonly files: ReadonlyArray<Picked>
  readonly skipped: number
  /** In the order of `files`; undefined while a file has not been checked. */
  readonly outcomes: ReadonlyArray<Outcome | undefined>
  /** Why it stopped, unless a person did it. */
  readonly problem?: CheckError
}

const NOTHING: Batch = { phase: "idle", files: [], skipped: 0, outcomes: [] }

type Validator = ReturnType<typeof startValidator>

/** Rejects when `signal` aborts, for promises that would never settle then. */
const orAbort = <T>(promise: Promise<T>, signal: AbortSignal) => {
  const { promise: aborted, reject } = Promise.withResolvers<never>()
  const onAbort = () => reject(signal.reason)
  signal.addEventListener("abort", onAbort)
  return Promise.race([promise, aborted]).finally(() => signal.removeEventListener("abort", onAbort))
}

const checkFile = async (validator: Validator, { file }: Picked, signal: AbortSignal): Promise<Outcome> => {
  signal.throwIfAborted()
  if (!file) return { error: { kind: "unreadable" } }
  if (file.size > MAX_BYTES) return { error: { kind: "size" } }

  const check = async (): Promise<Outcome> => {
    let bytes: Uint8Array<ArrayBuffer>
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      return { error: { kind: "unreadable" } } // moved, changed or deleted since it was chosen
    }
    const r = await validator.call({ kind: "validate", bytes, options: {}, maxFindings: MAX_FINDINGS }, [bytes.buffer])
    return r.ok && "report" in r ? { report: r.report } : { error: r.ok ? { kind: "other", message: "Unexpected answer" } : r.error }
  }
  // Reading can take forever, too, for example from a network drive.
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<Outcome>((resolve) => {
    // If the worker has not even started, the file is not to blame.
    timer = setTimeout(() => resolve({ error: { kind: validator.isReady() ? "timeout" : "start" } }), TIME_LIMIT_MS)
  })
  return orAbort(Promise.race([check(), late]), signal).finally(() => clearTimeout(timer))
}

/** Checks many files, a few at a time, and holds the results. */
export const useBatch = () => {
  const [batch, setBatch] = useState(NOTHING)
  const latest = useRef(batch)
  const run = useRef<AbortController>(null)

  const update = useCallback((next: Batch) => {
    latest.current = next
    setBatch(next)
  }, [])

  /** Checks the files that have no result yet. */
  const check = useCallback(
    async (controller: AbortController) => {
      const { signal } = controller
      const { problem: _, ...start } = latest.current
      const { files } = start
      const outcomes = [...start.outcomes]
      const waiting = [...files.keys()].filter((i) => !outcomes[i]).values() // shared by the lanes
      const publish = (phase: Phase, problem?: CheckError) => update({ ...start, phase, outcomes: [...outcomes], ...(problem ? { problem } : {}) })
      publish("running")
      const timer = setInterval(() => publish("running"), REFRESH_MS)
      let problem: CheckError | undefined

      const lane = async () => {
        let validator = startValidator()
        try {
          for (const i of waiting) {
            const outcome = await checkFile(validator, files[i]!, signal)
            if ("error" in outcome) {
              const { error } = outcome
              // Without the checker or the rules every other file would fail, too.
              if (error.kind === "start" || error.kind === "rules") {
                problem = error
                return controller.abort()
              }
              // This worker is gone or still busy with the file.
              if (error.kind === "crash" || error.kind === "timeout") {
                validator.stop()
                validator = startValidator()
              }
            }
            outcomes[i] = outcome
          }
        } finally {
          validator.stop()
        }
      }

      await Promise.allSettled(Array.from({ length: Math.min(LANES, files.length) }, lane))
      clearInterval(timer)
      if (run.current !== controller) return // replaced by another selection, or the page is gone
      publish(outcomes.includes(undefined) ? "stopped" : "done", problem)
    },
    [update],
  )

  const begin = () => {
    const previous = run.current
    const controller = (run.current = new AbortController())
    previous?.abort()
    return controller
  }

  const open = useCallback(
    async (sources: ReadonlyArray<Source>) => {
      const controller = begin()
      update({ ...NOTHING, phase: "collecting" })
      try {
        const { files, skipped } = await collect(sources, controller.signal)
        update({ phase: "done", files, skipped, outcomes: files.map(() => undefined) })
        if (files.length) await check(controller)
      } catch {
        if (run.current === controller) update(NOTHING) // cancelled while it was looking for files
      }
    },
    [check, update],
  )
  const resume = useCallback(() => check(begin()), [check])
  const cancel = useCallback(() => run.current?.abort(), [])
  const clear = useCallback(() => {
    begin()
    update(NOTHING)
  }, [update])

  useEffect(
    () => () => {
      const controller = run.current
      run.current = null
      controller?.abort()
    },
    [],
  )

  return { batch, open, resume, cancel, clear }
}
