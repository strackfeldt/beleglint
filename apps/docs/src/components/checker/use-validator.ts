import { useCallback, useEffect, useRef } from "react"
import { renewing } from "./renewing"
import { startValidator, type Omitted } from "./start-validator"
import type { Request } from "./validator.worker.ts"

/** Runs the validator in a Web Worker and returns a function that sends it requests. */
export const useValidator = () => {
  const ref = useRef<ReturnType<typeof renewing>>(null)
  useEffect(() => {
    const validator = (ref.current = renewing(startValidator))
    return validator.stop
  }, [])
  return useCallback((request: Omitted<Request>) => ref.current!.call(request), [])
}
