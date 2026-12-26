import { shorten } from "./limited.ts"

/** A day that exists, as `2026-12-31`. There is no year 0000. */
export const isDate = (text: string): boolean => /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)

/** Compared as text, anything else would choose some rules or others without a word. */
export const requireDate = (date: unknown): void => {
  if (typeof date !== "string" || !isDate(date)) throw new TypeError(`The option date must be a day as YYYY-MM-DD, such as 2026-12-31, not ${typeof date === "string" ? JSON.stringify(shorten(date)) : String(date)}.`)
}
