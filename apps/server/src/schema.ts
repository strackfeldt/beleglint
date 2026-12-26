// JSON Schemas that are written next to the TypeScript types they describe. `object` does not compile if
// one of the two changes without the other.

export type Schema = Readonly<Record<string, unknown>>
interface Required {
  readonly required: Schema
}
interface Optional {
  readonly optional: Schema
}
type IsNever<T> = [Exclude<T, undefined>] extends [never] ? true : false
/** The fields that can have a value, in any member of a union. */
type Keys<T> = T extends unknown ? { [K in keyof T]-?: IsNever<T[K]> extends true ? never : K }[keyof T] : never
/** Whether each member of a union needs the field. */
type Needs<T, K extends PropertyKey> = T extends unknown ? (K extends keyof T ? (object extends Pick<T, K> ? false : IsNever<T[K]> extends true ? false : true) : false) : never
type Fields<T> = { readonly [K in Keys<T>]: [Needs<T, K>] extends [true] ? Required : Optional }

export const must = (schema: Schema): Required => ({ required: schema })
export const may = (schema: Schema): Optional => ({ optional: schema })

/** Does not compile if a field of T is missing, unknown, or optional in only one of the two. */
export const object = <T>(fields: Fields<T>, more: Schema = {}): Schema => {
  const entries = Object.entries<Required | Optional>(fields)
  const required = entries.filter(([, f]) => "required" in f).map(([name]) => name)
  return {
    type: "object",
    ...more,
    properties: Object.fromEntries(entries.map(([name, f]) => [name, "required" in f ? f.required : f.optional])),
    ...(required.length ? { required } : {}),
  }
}
/** Of a request: fields the server does not know are an error. */
export const input = <T>(fields: Fields<T>, more: Schema = {}) => object<T>(fields, { ...more, additionalProperties: false })

export const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` })
export const list = (items: Schema, more: Schema = {}): Schema => ({ type: "array", items, ...more })
export const text = (description?: string): Schema => ({ type: "string", ...(description ? { description } : {}) })
export const oneOf = (values: ReadonlyArray<string>, description?: string): Schema => ({ ...text(description), enum: values })
export const only = (value: string): Schema => ({ type: "string", const: value })
export const date = (description?: string): Schema => ({ ...text(description), format: "date" })
export const integer = (description?: string): Schema => ({ type: "integer", minimum: 0, ...(description ? { description } : {}) })
export const boolean = (description: string): Schema => ({ type: "boolean", description })
export const about = (schema: Schema, description: string): Schema => ({ ...schema, description })
export const decimal = ref("Decimal")

/** At least one of these fields. */
export const anyOf = (...names: string[]) => ({ anyOf: names.map((name) => ({ required: [name] })) })
/** A file in an answer or request. */
export const base64 = (description: string): Schema => ({ ...text(description), contentEncoding: "base64" })

/** The fields that say which others an object has. Without one, it does not exist. */
const DISCRIMINATORS = ["category", "method"]
/** Documents of others may have any code. */
const CODES = ["typeCode", "code"]

type Properties = Readonly<Record<string, Schema>>
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const values = (schema: Schema) => (schema.enum ?? (schema.const === undefined ? undefined : [schema.const])) as string[] | undefined

/** What fits any of them: an object with the fields of all. */
const merge = (a: Schema, b: Schema): Schema => {
  if (same(a, b)) return a
  const [some, others] = [values(a), values(b)]
  if (some && others) return oneOf([...new Set([...some, ...others])])
  if (a.type === "array" && b.type === "array") return { ...a, items: merge(a.items as Schema, b.items as Schema) }
  if (a.type !== "object" || b.type !== "object") throw new Error(`Nothing fits both ${JSON.stringify(a)} and ${JSON.stringify(b)}`)
  const properties: Record<string, Schema> = { ...(a.properties as Properties) }
  for (const [name, schema] of Object.entries(b.properties as Properties)) properties[name] = properties[name] ? merge(properties[name], schema) : schema
  return { ...a, properties }
}

/**
 * The same field in an invoice that was read, like the type `Received` of beleglint/read: everything may be
 * missing, decimals are text, and codes can have any value. Of a description only the terms of EN 16931 remain, as the
 * rest says what createInvoice expects. `rename` gives a referenced schema its new name.
 */
export const received = (schema: Schema, rename: (name: string) => string): Schema => {
  const terms = typeof schema.description === "string" ? schema.description.match(/\bB[TG]-\d+/g)?.join(", ") : undefined
  const description = terms ? { description: terms } : {}
  const inner = (s: unknown) => received(s as Schema, rename)
  if (typeof schema.$ref === "string") {
    const name = schema.$ref.split("/").at(-1)!
    return name === "Decimal" ? text(terms) : { ...ref(rename(name)), ...description }
  }
  if (Array.isArray(schema.oneOf)) return { ...(schema.oneOf.map(inner) as Schema[]).reduce(merge), ...description }
  if (Array.isArray(schema.anyOf) && !schema.type) return { anyOf: schema.anyOf.map(inner), ...description }
  if (schema.type === "array") return { ...list(inner(schema.items)), ...description }
  if (schema.type === "object") {
    const properties = Object.entries(schema.properties as Properties).map(([name, s]) => [name, CODES.includes(name) ? text(inner(s).description as string | undefined) : inner(s)] as const)
    const required = DISCRIMINATORS.filter((name) => name in (schema.properties as Properties))
    return { type: "object", ...description, properties: Object.fromEntries(properties), ...(required.length ? { required } : {}) }
  }
  const { type, format, contentEncoding } = schema
  const allowed = values(schema)
  return { type, ...description, ...(format ? { format } : {}), ...(contentEncoding ? { contentEncoding } : {}), ...(allowed ? { enum: allowed } : {}) }
}
