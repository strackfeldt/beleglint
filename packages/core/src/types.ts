// Public contracts of the Promise API. Plain TypeScript on purpose: the main entry bundles Effect,
// so its type declarations must not refer to it. The matching schemas live in model.ts, which
// fails to compile when the two drift apart.

export type Syntax = "ubl-invoice" | "ubl-creditnote" | "cii"

/** KoSIT report levels. Schematron `fatal` maps to `error`. */
export type Severity = "error" | "warning" | "information"

export interface XsdStep {
  readonly kind: "xsd"
  readonly name: string
  /** Entry schema (path relative to the rule data root). */
  readonly schema: string
  /** Every schema file the entry schema may import/include. */
  readonly files: ReadonlyArray<string>
}

export interface SchematronStep {
  readonly kind: "schematron"
  readonly name: string
  readonly file: string
  /** Files reachable via <include> or document() (loaded up front so compilation stays synchronous). */
  readonly includes: ReadonlyArray<string>
  readonly phase?: string
}

export type Step = XsdStep | SchematronStep

export interface RuleSet {
  readonly id: string
  readonly version: string
  readonly title: string
  readonly syntax: Syntax
  /** XPath deciding whether a document belongs to this rule set (KoSIT scenario `match`). */
  readonly match: { readonly xpath: string; readonly namespaces: Readonly<Record<string, string>> }
  /** Specification version implemented, e.g. "xrechnung-3.0.2" or "en16931". */
  readonly spec: string
  /** When the specification version applies (compared with the invoice date). */
  readonly validFrom: string
  readonly validUntil?: string
  /** Publish date of this rule release; within one spec version the newest release wins. */
  readonly releasedAt: string
  readonly steps: ReadonlyArray<Step>
  /** KoSIT `customLevel`: final severity per rule ID. */
  readonly severityOverrides: Readonly<Record<string, Severity>>
  readonly origin:
    | { readonly kind: "kosit-scenario"; readonly config: string; readonly scenario: string }
    | { readonly kind: "en16931-standalone" }
    /** Not part of a KoSIT configuration; `name` says whose rules they are. */
    | { readonly kind: "publisher"; readonly name: string }
    | { readonly kind: "custom" }
  readonly kositComparable: boolean
}

export interface Source {
  readonly repo: string
  readonly tag: string
  readonly version: string
  readonly publishedAt: string
  readonly licence: string
}

export interface Manifest {
  readonly syncedAt: string
  readonly sources: ReadonlyArray<Source>
  readonly ruleSets: ReadonlyArray<RuleSet>
  readonly files: ReadonlyArray<{ readonly path: string; readonly sha256: string; readonly bytes: number }>
}

// ---------------------------------------------------------------------------------------------
// Input and options

/** An XML invoice (text or bytes) or the bytes of a ZUGFeRD / Factur-X PDF. */
export type Input = string | Uint8Array | ArrayBuffer

export interface ValidateOptions {
  /** Rule set to use: "id" (version picked by date) or "id@version". Default: auto-select. */
  readonly ruleSet?: string
  /** Date used to pick the rule-set version (YYYY-MM-DD). Default: the invoice's issue date, else today. */
  readonly date?: string
  /** Run Schematron even if XML Schema validation failed (KoSIT does not). */
  readonly schematronAfterXsdErrors?: boolean
}

/** A user-supplied rule set: its definition plus the files it references. */
export interface CustomRuleSet {
  readonly ruleSet: RuleSet
  readonly files: Readonly<Record<string, string | Uint8Array>>
  /**
   * An official rule set whose steps, such as the XML Schema, run before the ones given here. `version`
   * is that of the rules, like "1.3.16"; without it, or if beleglint no longer has it, the newest is used.
   */
  readonly after?: { readonly ruleSet: string; readonly version?: string }
}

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
  /** True iff every step ran and no finding has severity "error" (KoSIT: accept). */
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
