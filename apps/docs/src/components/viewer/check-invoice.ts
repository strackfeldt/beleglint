import type { ValidateOptions } from "beleglint"
import type { startValidator } from "@/components/checker/start-validator"
import type { Response } from "@/components/checker/validator.worker"

type Validator = Pick<ReturnType<typeof startValidator>, "call" | "stop">

/** Generous, because the first file also waits for the rules to load. */
const TIME_LIMIT_MS = 120_000

/**
 * Checks one invoice at a time. A validator that does not answer, or fails, is replaced, so it cannot
 * hold up the next invoice. So is one that is still busy when `signal` aborts.
 */
export const invoiceCheck = (start: () => Validator, timeLimit = TIME_LIMIT_MS, maxFindings = 0) => {
  let validator = start()
  let isOver = false
  const renew = () => {
    if (isOver) return
    validator.stop()
    validator = start()
  }
  return {
    /** Settles with nothing once `signal` aborts, and with "stalled" after the time limit. */
    check: async (bytes: Uint8Array, signal: AbortSignal, options: ValidateOptions = {}): Promise<Response | "stalled" | undefined> => {
      if (signal.aborted) return
      const used = validator
      const { promise, resolve } = Promise.withResolvers<"stalled" | undefined>()
      const onAbort = () => resolve(undefined)
      const timer = setTimeout(() => resolve("stalled"), timeLimit)
      signal.addEventListener("abort", onAbort, { once: true })
      const response = await Promise.race([used.call({ kind: "validate", bytes, options, maxFindings }), promise])
      clearTimeout(timer)
      signal.removeEventListener("abort", onAbort)
      const isUsable = typeof response === "object" && (response.ok || !["start", "crash", "rules", "outdated"].includes(response.error.kind))
      if (!isUsable && used === validator) renew()
      return response
    },
    stop: () => {
      isOver = true
      validator.stop()
    },
  }
}
