// Reads the manifest without Effect. Anything unexpected is left to the schemas in model.ts, which
// decide whether it is an error and say what is wrong; both keep only the declared fields.
import type { Manifest, RuleSet, Step } from "./types.ts"

const MISMATCH = Symbol()
const mismatch = (): never => {
  throw MISMATCH
}

type Reader<A> = (v: unknown) => A
const text: Reader<string> = (v) => (typeof v === "string" ? v : mismatch())
const number: Reader<number> = (v) => (typeof v === "number" ? v : mismatch())
const boolean: Reader<boolean> = (v) => (typeof v === "boolean" ? v : mismatch())
const oneOf = <const A extends string>(...values: ReadonlyArray<A>): Reader<A> => (v) => (values.includes(v as A) ? (v as A) : mismatch())
const list = <A>(item: Reader<A>): Reader<A[]> => (v) => (Array.isArray(v) ? v.map(item) : mismatch())
const object = (v: unknown): object => (typeof v === "object" && v !== null && !Array.isArray(v) ? v : mismatch())
const record = <A>(value: Reader<A>): Reader<Record<string, A>> => (v) => Object.fromEntries(Object.entries(object(v)).map(([k, x]) => [k, value(x)]))
const struct = <A extends object>(fields: { readonly [K in keyof Required<A>]: Reader<A[K]> }, optional: ReadonlyArray<keyof A> = []): Reader<A> => {
  const entries = Object.entries(fields) as Array<[string, Reader<unknown>]>
  return (v) => {
    const o = object(v) as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const [k, read] of entries) if (k in o || !optional.includes(k as keyof A)) out[k] = read(o[k])
    return out as A
  }
}

const severity = oneOf("error", "warning", "information")
const xsdStep = struct<Extract<Step, { kind: "xsd" }>>({ kind: oneOf("xsd"), name: text, schema: text, files: list(text) })
const schematronStep = struct<Extract<Step, { kind: "schematron" }>>({ kind: oneOf("schematron"), name: text, file: text, includes: list(text), phase: text }, ["phase"])
const ofKind = <A extends { readonly kind: string }>(readers: { readonly [K in A["kind"]]: Reader<Extract<A, { readonly kind: K }>> }): Reader<A> => (v) => {
  const { kind } = object(v) as { kind?: unknown }
  return typeof kind === "string" && Object.hasOwn(readers, kind) ? (readers[kind as A["kind"]](v) as A) : mismatch()
}

const ruleSet = struct<RuleSet>(
  {
    id: text,
    version: text,
    title: text,
    syntax: oneOf("ubl-invoice", "ubl-creditnote", "cii"),
    match: struct<RuleSet["match"]>({ xpath: text, namespaces: record(text) }),
    spec: text,
    validFrom: text,
    validUntil: text,
    releasedAt: text,
    steps: list(ofKind<Step>({ xsd: xsdStep, schematron: schematronStep })),
    severityOverrides: record(severity),
    origin: ofKind<RuleSet["origin"]>({
      "kosit-scenario": struct({ kind: oneOf("kosit-scenario"), config: text, scenario: text }),
      "en16931-standalone": struct({ kind: oneOf("en16931-standalone") }),
      publisher: struct({ kind: oneOf("publisher"), name: text }),
      custom: struct({ kind: oneOf("custom") }),
    }),
    kositComparable: boolean,
  },
  ["validUntil"],
)

const manifest = struct<Manifest>({
  syncedAt: text,
  sources: list(struct({ repo: text, tag: text, version: text, publishedAt: text, licence: text })),
  ruleSets: list(ruleSet),
  files: list(struct({ path: text, sha256: text, bytes: number })),
})

/** The manifest, or undefined if it is not exactly as expected. */
export const readManifest = (raw: unknown): Manifest | undefined => {
  try {
    return manifest(raw)
  } catch (e) {
    if (e === MISMATCH) return undefined
    throw e
  }
}
