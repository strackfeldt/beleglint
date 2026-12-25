import type { startValidator } from "./start-validator.ts"
import type { CheckError } from "./validator.worker.ts"

type Validator = Pick<ReturnType<typeof startValidator>, "call" | "stop">

const NOT_LOADED: ReadonlyArray<string> = ["start", "rules", "outdated"] satisfies ReadonlyArray<CheckError["kind"]>

/** Replaces the validator before the next request when it could not load its code or the rules, so that trying again helps. */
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
      if (used === current && !response.ok && NOT_LOADED.includes(response.error.kind)) failed = true
      return response
    },
    stop: () => current.stop(),
  }
}
