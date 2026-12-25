// Schemas for the rule-set and manifest contracts (decoded at the boundary). Their TypeScript types
// are declared in types.ts; the assertions at the end keep both in sync.
import { Schema, SchemaTransformation } from "effect"
import { KINDS, knownRuleSets } from "./manifest.ts"
import type * as T from "./types.ts"

export const Syntax = Schema.Literals(["ubl-invoice", "ubl-creditnote", "cii"])

/** KoSIT report levels. Schematron `fatal` maps to `error`. */
export const Severity = Schema.Literals(["error", "warning", "information"])

export const XsdStep = Schema.Struct({
  kind: Schema.Literal("xsd"),
  name: Schema.String,
  /** Entry schema (path relative to the rule data root). */
  schema: Schema.String,
  /** Every schema file the entry schema may import/include. */
  files: Schema.Array(Schema.String),
})

export const SchematronStep = Schema.Struct({
  kind: Schema.Literal("schematron"),
  name: Schema.String,
  file: Schema.String,
  /** Files reachable via <include> or document() (loaded up front so compilation stays synchronous). */
  includes: Schema.Array(Schema.String),
  phase: Schema.optionalKey(Schema.String),
})

export const Step = Schema.Union([XsdStep, SchematronStep])

export const RuleSet = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  title: Schema.String,
  syntax: Syntax,
  /** XPath deciding whether a document belongs to this rule set (KoSIT scenario `match`). */
  match: Schema.Struct({ xpath: Schema.String, namespaces: Schema.Record(Schema.String, Schema.String) }),
  /** Specification version implemented, e.g. "xrechnung-3.0.2" or "en16931". */
  spec: Schema.String,
  /** When the specification version applies (compared with the invoice date). */
  validFrom: Schema.String,
  validUntil: Schema.optionalKey(Schema.String),
  /** Publish date of this rule release; within one spec version the newest release wins. */
  releasedAt: Schema.String,
  steps: Schema.Array(Step),
  /** KoSIT `customLevel`: final severity per rule ID. */
  severityOverrides: Schema.Record(Schema.String, Severity),
  origin: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("kosit-scenario"), config: Schema.String, scenario: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("en16931-standalone") }),
    Schema.Struct({ kind: Schema.Literal("publisher"), name: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("custom") }),
  ]),
  kositComparable: Schema.Boolean,
})

export const Source = Schema.Struct({
  repo: Schema.String,
  tag: Schema.String,
  version: Schema.String,
  publishedAt: Schema.String,
  licence: Schema.String,
})

const ManifestFields = Schema.Struct({
  syncedAt: Schema.String,
  sources: Schema.Array(Source),
  ruleSets: Schema.Array(RuleSet),
  files: Schema.Array(Schema.Struct({ path: Schema.String, sha256: Schema.String, bytes: Schema.Number })),
})

/** A rule set of a later version, which is left out. One of a known origin must be complete. */
const LaterRuleSet = Schema.Struct({ origin: Schema.Struct({ kind: Schema.String.check(Schema.isPattern(new RegExp(`^(?!(?:${Object.keys(KINDS).join("|")})$)`, "u"))) }) })
const WrittenRuleSets = Schema.Array(Schema.Union([RuleSet, LaterRuleSet]))
const WrittenManifest = Schema.Struct({ ...ManifestFields.fields, ruleSets: WrittenRuleSets, publisherRuleSets: Schema.optionalKey(WrittenRuleSets) })

/** manifest.json, or a manifest that was read before. Its lists of rule sets become one; see knownRuleSets. */
export const Manifest = Object.assign(
  WrittenManifest.pipe(Schema.decodeTo(ManifestFields, SchemaTransformation.transform({ decode: (written) => knownRuleSets(written) as typeof ManifestFields.Encoded, encode: (manifest): typeof WrittenManifest.Type => manifest }))),
  { fields: ManifestFields.fields },
)

/** Check the shape of a manifest; throws an error saying what is wrong with it. */
export const decodeManifest = (raw: unknown): T.Manifest => {
  try {
    return Schema.decodeUnknownSync(ManifestFields)(knownRuleSets(raw)) // with shorter messages than Manifest
  } catch (e) {
    throw new Error(`invalid manifest: ${(e as Error).message}`)
  }
}

export type Syntax = T.Syntax
export type Severity = T.Severity
export type XsdStep = T.XsdStep
export type SchematronStep = T.SchematronStep
export type Step = T.Step
export type RuleSet = T.RuleSet
export type Source = T.Source
export type Manifest = T.Manifest
export type { DocumentInfo, EngineProblem, Finding, Flag, Report, StepReport } from "./types.ts"

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
true satisfies Same<typeof Manifest.Type, T.Manifest>
true satisfies Same<typeof RuleSet.Type, T.RuleSet>
