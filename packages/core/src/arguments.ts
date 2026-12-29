// Whether functions are called as documented. A mistake in the caller's code is a TypeError that says what to
// change: it must neither look like a bad invoice nor be ignored. What a text or file contains is checked elsewhere.
import { shorten } from "./limited.ts"

/** A value in a message. */
const shown = (value: unknown): string => {
  if (typeof value === "string") return JSON.stringify(shorten(value))
  if (Array.isArray(value)) return "an array"
  if (typeof value === "function") return "a function"
  if (typeof value !== "object" || value === null) return String(value)
  const type = Object.prototype.toString.call(value).slice(8, -1)
  return type === "Object" ? "an object" : `${/^[AEIO]/.test(type) ? "an" : "a"} ${type}`
}

/** What people forget most often. */
const hint = (value: unknown): string => {
  if (typeof (value as { then?: unknown } | null | undefined)?.then === "function") return " Await it first."
  if (typeof (value as { arrayBuffer?: unknown } | null | undefined)?.arrayBuffer === "function") return " Pass the result of its arrayBuffer(), awaited."
  return ""
}

// Not with instanceof: a test runner, a frame or a worker may have classes of its own.
const isA = (value: unknown, ...types: ReadonlyArray<string>) => types.includes(Object.prototype.toString.call(value).slice(8, -1))
export const isBytes = (value: unknown): boolean => ArrayBuffer.isView(value) && isA(value, "Uint8Array")
const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value)

/** An invoice as text or bytes. @param caller name of the function, for the message */
export const requireInput = (caller: string, value: unknown): void => {
  if (typeof value !== "string") requireBytes(caller, value, "the invoice as a string, Uint8Array or ArrayBuffer")
}

/** @param what `the PDF as …` */
export const requireBytes = (caller: string, value: unknown, what: string): void => {
  if (!isBytes(value) && !isA(value, "ArrayBuffer")) throw new TypeError(`${caller} needs ${what}, not ${shown(value)}.${hint(value)}`)
}

/** What an option or field can be. */
export interface Kind {
  readonly expected: string
  readonly test: (value: unknown) => boolean
  /** Of a list or record that is one: what in it is wrong. */
  readonly wrongIn?: (value: unknown) => ReadonlyArray<unknown>
}
const kind = (expected: string, test: Kind["test"]): Kind => ({ expected, test })

export const text = kind("a string", (v) => typeof v === "string")
export const name = kind("a string that is not empty", (v) => typeof v === "string" && v !== "")
export const flag = kind("true or false", (v) => typeof v === "boolean")
export const time = kind("a valid Date", (v) => isA(v, "Date") && !Number.isNaN((v as Date).getTime()))
export const fun = kind("a function", (v) => typeof v === "function")
/** Whoever uses it checks it, with a message of its own. */
export const checkedLater = kind("", () => true)
export const oneOf = (...values: ReadonlyArray<string>) => kind(values.map((v) => `"${v}"`).join(" or "), (v) => values.includes(v as string))
const itemsOf = (what: string, { test }: Kind, isList: boolean): Kind => {
  const wrongIn = (v: unknown) => (isList ? Array.isArray(v) : isObject(v)) ? Object.values(v as object).filter((item) => !test(item)) : []
  return { expected: what, test: (v) => (isList ? Array.isArray(v) : isObject(v)) && !wrongIn(v).length, wrongIn }
}
export const recordOf = (what: string, item: Kind) => itemsOf(what, item, false)
export const listOf = (what: string, item: Kind) => itemsOf(what, item, true)
/** An object that has at least these, whatever else it has. */
export const having = (what: string, fields: Readonly<Record<string, Kind>>) => kind(what, (v) => isObject(v) && Object.entries(fields).every(([key, { test }]) => test(v[key])))

/** Every option, so that one added to the type cannot be forgotten. */
export type Kinds<T> = Readonly<Record<keyof T & string, Kind>>

const requireKnown = (caller: string, value: Readonly<Record<string, unknown>>, kinds: Readonly<Record<string, Kind>>, called: string, prefix: string) => {
  for (const key of Object.keys(value)) {
    if (value[key] === undefined) continue
    if (!Object.hasOwn(kinds, key)) throw new TypeError(`${caller} has no ${called} ${prefix}${shorten(key)}. There ${Object.keys(kinds).length === 1 ? "is" : "are"} ${Object.keys(kinds).join(", ")}.`)
    const { expected, test, wrongIn } = kinds[key]!
    const given = value[key]
    // Like undefined, null says that there is no value, as from JSON or a database.
    if (given === null || test(given)) continue
    const wrong = wrongIn?.(given) ?? []
    throw new TypeError(wrong.length ? `The ${called} ${prefix}${key} must be ${expected}, but it has ${shown(wrong[0])}.${hint(wrong[0])}` : `The ${called} ${prefix}${key} must be ${expected}, not ${shown(given)}.${hint(given)}`)
  }
}

/** Options that are all known, and what they should be. Missing ones are up to the caller. */
export const requireOptions = <T>(caller: string, options: T | undefined, kinds: Kinds<T>): void => {
  if (options === undefined) return
  if (!isObject(options)) throw new TypeError(`The options of ${caller} must be an object, not ${shown(options)}.${typeof options === "number" ? ` In a map, write (x) => ${caller}(x).` : hint(options)}`)
  requireKnown(caller, options, kinds, "option", "")
}

/** An object that a function takes instead of options, or one inside it. @param prefix `match.` */
export const requireFields = <T>(caller: string, value: unknown, kinds: Kinds<T>, required: ReadonlyArray<keyof T & string>, prefix = ""): void => {
  if (!isObject(value)) throw new TypeError(`${prefix ? `The field ${prefix.slice(0, -1)}` : `The argument of ${caller}`} must be an object, not ${shown(value)}.`)
  requireKnown(caller, value, kinds, "field", prefix)
  for (const key of required) if (value[key] === undefined || value[key] === null) throw new TypeError(`${caller} needs the field ${prefix}${key}: ${kinds[key].expected}.`)
}

/** An argument on its own. @param what `the ID of a rule set` */
export const requireName = (caller: string, value: unknown, what: string): void => {
  if (!name.test(value)) throw new TypeError(`${caller} needs ${what} as a string, not ${value === "" ? "an empty one" : shown(value)}.${hint(value)}`)
}
