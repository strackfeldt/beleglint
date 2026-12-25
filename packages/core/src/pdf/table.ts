/** A table for lookups with text from a file: without the prototype, "constructor" is not in it. */
export const table = <V>(entries: Readonly<Record<string, V>>): Readonly<Record<string, V>> => Object.assign(Object.create(null) as object, entries)
