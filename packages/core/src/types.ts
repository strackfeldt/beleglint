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
  /** Date used to pick the rule-set version (YYYY-MM-DD). Default: the invoice's issue date, else today. Anything but an existing day is a `TypeError`. */
  readonly date?: string
  /** Run Schematron even if XML Schema validation failed (KoSIT does not). */
  readonly schematronAfterXsdErrors?: boolean
  /**
   * How many tags and attributes the invoice may have, default 1,500,000. That is enough for 10,000
   * lines with very many details. More need more memory, around 1 GB for each million.
   */
  readonly maxTags?: number
}

/** A user-supplied rule set: its definition plus the files it references. */
export interface CustomRuleSet {
  readonly ruleSet: RuleSet
  readonly files: Readonly<Record<string, string | Uint8Array>>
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
  /** XPath of the offending node (Schematron), if known. "…" stands for parts that are unusually long. */
  readonly location?: string
  /** Line number (XSD), if known. */
  readonly line?: number
  readonly step: string
}

export interface StepReport {
  readonly name: string
  readonly kind: "xsd" | "schematron"
  readonly file: string
  /** `passed` means that no rule found an error. Rules that could not be evaluated are in the report's `problems`; it is not `valid` or `complete` then. */
  readonly status: "passed" | "failed" | "skipped"
  readonly reason?: string
  readonly durationMs: number
}

export interface EngineProblem {
  /** The name of a step, or `selection` if it is not known whether a custom rule set is for the document. */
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
    /**
     * Only if no version of these rules that beleglint has was in force on the date that counts. Then the
     * latest one that had started by then was used, or else the earliest. Not if you ask for an exact version.
     */
    readonly notInForce?: {
      /** The date that counts: the option `date`, else the issue date, else today. */
      readonly date: string
      /** The first day of the rules that were used. */
      readonly validFrom: string
      /** The first day on which they no longer apply, if there is one. */
      readonly validUntil?: string
    }
    /**
     * Only if none of the Schematron rules is for anything in the document. It can still be `valid`: rules about discounts, for
     * example, do not apply to an invoice without any. If it is always there, the `context` of your own rules is wrong.
     */
    readonly noRuleApplied?: true
  }
  readonly document: DocumentInfo
  /** At most 100,000, with 50 million characters in all; errors are kept before warnings. */
  readonly findings: ReadonlyArray<Finding>
  /** Of all findings, also of those that are left out. */
  readonly counts: Readonly<Record<Severity, number>>
  /** How many findings are left out, if any. */
  readonly omittedFindings?: number
  readonly steps: ReadonlyArray<StepReport>
  readonly problems: ReadonlyArray<EngineProblem>
  /** How many problems are left out after the first 10,000, if any. */
  readonly omittedProblems?: number
  readonly durationMs: number
}
