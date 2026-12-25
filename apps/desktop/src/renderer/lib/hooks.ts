import { useCallback, useState } from "react"

/** The local date; toISOString would give the UTC one. */
export const today = () => new Date().toLocaleDateString("sv")

/** State that survives a restart. */
export const useStored = <T>(key: string, initial: () => T, isValid: (value: unknown) => value is T) => {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null")
      if (isValid(saved)) return saved
    } catch {
      // damaged; start afresh
    }
    return initial()
  })
  const set = useCallback(
    (next: T) => {
      setValue(next)
      localStorage.setItem(key, JSON.stringify(next))
    },
    [key],
  )
  return [value, set] as const
}
