// Rule-set and manifest contracts (decoded at the boundary), and the report types (output).
import { Schema } from "effect"

export const Syntax = Schema.Literals(["ubl-invoice", "ubl-creditnote", "cii"])
export type Syntax = typeof Syntax.Type

/** KoSIT report levels. Schematron `fatal` maps to `error`. */
export const Severity = Schema.Literals(["error", "warning", "information"])
export type Severity = typeof Severity.Type

export const XsdStep = Schema.Struct({
  kind: Schema.Literal("xsd"),
  name: Schema.String,
  /** Entry schema (path relative to the rule data root). */
  schema: Schema.String,
  /** Every schema file the entry schema may import/include. */
  files: Schema.Array(Schema.String),
})
export interface XsdStep extends Schema.Schema.Type<typeof XsdStep> {}

export const SchematronStep = Schema.Struct({
  kind: Schema.Literal("schematron"),
  name: Schema.String,
  file: Schema.String,
  /** Files reachable via <include> (loaded up front so compilation stays synchronous). */
  includes: Schema.Array(Schema.String),
  phase: Schema.optionalKey(Schema.String),
})
export interface SchematronStep extends Schema.Schema.Type<typeof SchematronStep> {}

export const Step = Schema.Union([XsdStep, SchematronStep])
export type Step = typeof Step.Type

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
    Schema.Struct({ kind: Schema.Literal("custom") }),
  ]),
  kositComparable: Schema.Boolean,
})
export interface RuleSet extends Schema.Schema.Type<typeof RuleSet> {}

export const Source = Schema.Struct({
  repo: Schema.String,
  tag: Schema.String,
  version: Schema.String,
  publishedAt: Schema.String,
  licence: Schema.String,
})
export interface Source extends Schema.Schema.Type<typeof Source> {}

export const Manifest = Schema.Struct({
  syncedAt: Schema.String,
  sources: Schema.Array(Source),
  ruleSets: Schema.Array(RuleSet),
  files: Schema.Array(Schema.Struct({ path: Schema.String, sha256: Schema.String, bytes: Schema.Number })),
})
export interface Manifest extends Schema.Schema.Type<typeof Manifest> {}

// ---------------------------------------------------------------------------------------------
// Report (output only)

export type Flag = "fatal" | "error" | "warning" | "information"

export interface Finding {
  readonly ruleId: string
  /** Final severity (after the rule set's severity overrides). */
  readonly severity: Severity
  /** Severity as declared by the rule (Schematron flag; XSD errors are "error"). */
  readonly declared: Flag
  readonly message: string
  /** XPath of the offending node (Schematron), if known. */
  readonly location?: string
  /** Line number (XSD), if known. */
  readonly line?: number
  readonly step: string
}

export interface StepReport {
  readonly name: string
  readonly kind: "xsd" | "schematron"
  readonly file: string
  readonly status: "passed" | "failed" | "skipped"
  readonly reason?: string
  readonly durationMs: number
}

export interface EngineProblem {
  readonly step: string
  readonly ruleId: string | undefined
  readonly expr: string
  readonly error: string
}

export interface DocumentInfo {
  readonly source: "xml" | "pdf"
  /** Name of the embedded file when extracted from a PDF. */
  readonly attachment?: string
  readonly syntax?: Syntax
  readonly specificationId?: string
  readonly issueDate?: string
  /** ZUGFeRD / Factur-X profile, if recognised from the specification identifier. */
  readonly profile?: string
}

export interface Report {
  /** True iff no finding has severity "error" (KoSIT: accept). */
  readonly valid: boolean
  /** False if any step was skipped or any rule could not be evaluated. A complete=false report is not a pass. */
  readonly complete: boolean
  readonly ruleSet?: {
    readonly id: string
    readonly version: string
    readonly title: string
    readonly selection: "auto" | "manual"
    readonly reason: string
  }
  readonly document: DocumentInfo
  readonly findings: ReadonlyArray<Finding>
  readonly counts: Readonly<Record<Severity, number>>
  readonly steps: ReadonlyArray<StepReport>
  readonly problems: ReadonlyArray<EngineProblem>
  readonly durationMs: number
}
