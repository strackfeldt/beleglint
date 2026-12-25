import type { startValidator } from "./start-validator.ts"

type Validator = Pick<ReturnType<typeof startValidator>, "call" | "stop">

/** Replaces the validator before the next request when it could not load the rules, so that trying again helps. */
export const renewing = (start: () => Validator): Validator => {
  let current = start()
  let failed = false
  return {
    call: async (...request) => {
      if (failed) {
        current.stop()
        current = start()
        failed = false
      }
      const used = current
      const response = await used.call(...request)
      if (used === current && !response.ok && (response.error.kind === "rules" || response.error.kind === "outdated")) failed = true
      return response
    },
    stop: () => current.stop(),
  }
}
