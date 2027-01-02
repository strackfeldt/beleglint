import { useCallback, useEffect, useRef, useState } from "react"
import { startValidator } from "@/components/checker/start-validator"
import type { CheckError } from "@/components/checker/validator.worker.ts"
import { count } from "@/lib/events"
import { checkFile, type Outcome } from "./check-file"
import { collect, type Picked, type Source } from "./files"

/** Each has a worker with its own copy of the rules. */
const LANES = 3
/** How often the page shows new results. */
const REFRESH_MS = 200

/** `idle`: there are none. `collecting`: looking for invoices in the folders. `stopped`: some files are not checked yet. */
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

export type BatchControls = ReturnType<typeof useBatch>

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
              // Every other file would fail, too.
              if (error.kind === "start" || error.kind === "rules" || error.kind === "outdated" || error.kind === "insecure") {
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
      const isDone = !outcomes.includes(undefined)
      publish(isDone ? "done" : "stopped", problem)
      // Not if a person stopped it: they may go on.
      if (isDone || problem) count("Invoice check", { files: "many", outcome: isDone ? "completed" : "failed" })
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
