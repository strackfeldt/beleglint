// Reads the manifest without Effect. Anything unexpected is left to the schemas in model.ts, which
// decide whether it is an error and say what is wrong; both keep only the declared fields.
import { isRecord } from "./arguments.ts"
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
const list = <A>(item: Reader<A>): Reader<A[]> => (v) => (Array.isArray(v) ? Array.from(v as unknown[], (x) => item(x)) : mismatch()) // unlike map, not skipping holes
const object = (v: unknown): object => (typeof v === "object" && v !== null && !Array.isArray(v) ? v : mismatch())
const record = <A>(value: Reader<A>): Reader<Record<string, A>> => (v) => Object.fromEntries(Object.entries(isRecord(v) ? v : mismatch()).map(([k, x]) => [k, value(x)]))
const struct = <A extends object>(fields: { readonly [K in keyof Required<A>]: Reader<A[K]> }, optional: ReadonlyArray<keyof A> = []): Reader<A> => {
  const entries = Object.entries(fields) as Array<[string, Reader<unknown>]>
  return (v) => {
    const o = object(v) as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const [k, read] of entries) if (o[k] !== undefined || !optional.includes(k as keyof A)) out[k] = read(o[k])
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

export const KINDS: Readonly<Record<RuleSet["origin"]["kind"], true>> = { "kosit-scenario": true, "en16931-standalone": true, publisher: true, custom: true }
const isUnknownKind = (ruleSet: unknown): boolean => {
  const kind = (ruleSet as { origin?: { kind?: unknown } } | null)?.origin?.kind
  return typeof kind === "string" && !Object.hasOwn(KINDS, kind)
}

/**
 * manifest.json as one list of the rule sets that this version knows.
 *
 * The publisher's rule sets have a list of their own there: beleglint 0.5.0 ignores the list, but rejects the
 * whole manifest if `ruleSets` has an origin that it does not know. So that this cannot happen again, those
 * with an unknown origin are left out here. They then do not exist: nothing selects, lists or finds them.
 */
export const knownRuleSets = (raw: unknown): unknown => {
  if (typeof raw !== "object" || raw === null) return raw
  const { publisherRuleSets = [], ...rest } = raw as { ruleSets?: unknown; publisherRuleSets?: unknown }
  if (!Array.isArray(rest.ruleSets)) return raw
  if (!Array.isArray(publisherRuleSets)) return { ...rest, ruleSets: publisherRuleSets } // which is the error
  return { ...rest, ruleSets: [...(rest.ruleSets as unknown[]), ...(publisherRuleSets as unknown[])].filter((r) => !isUnknownKind(r)) }
}

const manifest = struct<Manifest>({
  syncedAt: text,
  sources: list(struct({ repo: text, tag: text, version: text, publishedAt: text, licence: text })),
  ruleSets: list(ruleSet),
  files: list(struct({ path: text, sha256: text, bytes: number })),
})

/** Whether a rule set has all its parts, as those of the manifest. */
export const isRuleSet = (raw: unknown): boolean => {
  try {
    ruleSet(raw)
    return true
  } catch (e) {
    if (e === MISMATCH) return false
    throw e
  }
}

/** The manifest, or undefined if it is not exactly as expected. */
export const readManifest = (raw: unknown): Manifest | undefined => {
  try {
    return manifest(knownRuleSets(raw))
  } catch (e) {
    if (e === MISMATCH) return undefined
    throw e
  }
}
