// Promise API. For the Effect-native API, import "beleglint/effect".
import { Effect, Layer, ManagedRuntime } from "effect"
// @ts-ignore -- resolved through package.json "imports" (node vs. browser)
import { defaultRuleFiles } from "#default-rules"
import type { ValidationError } from "./errors.ts"
import type { Input } from "./input.ts"
import type { Manifest, Report, RuleSet, Syntax } from "./model.ts"
import { RuleFiles } from "./rule-files.ts"
import { Validator, type CustomRuleSet, type ValidateOptions } from "./validator.ts"

export type { Report, Finding, Severity, StepReport, DocumentInfo, EngineProblem, RuleSet, Manifest, Syntax } from "./model.ts"
export type { ValidateOptions, CustomRuleSet } from "./validator.ts"
export type { Input } from "./input.ts"
export { InputError, NoMatchingRuleSet, RuleSetNotFound, RuleFileError, RuleSetCompileError, type ValidationError } from "./errors.ts"
export { fromUrl as rulesFromUrl, fromMemory as rulesFromMemory } from "./rule-files.ts"

export interface ValidatorOptions {
  /** Where rule files come from. Default: the installed @beleglint/rules package (Node only). */
  readonly rules?: RuleFiles.Interface
  readonly customRuleSets?: ReadonlyArray<CustomRuleSet>
  readonly cacheCapacity?: number
}

export interface BeleglintValidator {
  /** Validate an XML invoice (string or bytes) or a ZUGFeRD/Factur-X PDF. Rejects with a ValidationError. */
  readonly validate: (input: Input, options?: ValidateOptions) => Promise<Report>
  readonly ruleSets: () => Promise<ReadonlyArray<RuleSet>>
  readonly manifest: () => Promise<Manifest>
  readonly warmUp: (ruleSet: string) => Promise<void>
  readonly dispose: () => Promise<void>
}

/** Create a validator. Compiled rule sets are cached per validator; reuse it. */
export const createValidator = (options: ValidatorOptions = {}): BeleglintValidator => {
  const rules = options.rules ?? (defaultRuleFiles() as RuleFiles.Interface)
  const runtime = ManagedRuntime.make(
    Validator.layer({
      ...(options.customRuleSets ? { customRuleSets: options.customRuleSets } : {}),
      ...(options.cacheCapacity ? { cacheCapacity: options.cacheCapacity } : {}),
    }).pipe(Layer.provide(RuleFiles.layer(rules))),
  )
  const run = <A>(f: (v: Validator.Interface) => Effect.Effect<A, ValidationError>) =>
    runtime.runPromise(Effect.flatMap(Validator.Service, f))
  return {
    validate: (input, opts) => run((v) => v.validate(input, opts)),
    ruleSets: () => run((v) => v.ruleSets),
    manifest: () => run((v) => v.manifest),
    warmUp: (rs) => run((v) => v.warmUp(rs)),
    dispose: () => runtime.dispose(),
  }
}

let shared: BeleglintValidator | undefined

/** Validate with a shared default validator (Node: rules from @beleglint/rules). */
export const validate = (input: Input, options?: ValidateOptions): Promise<Report> => (shared ??= createValidator()).validate(input, options)

/**
 * Build a custom rule set from your own Schematron files (queryBinding xslt2/xpath2+).
 * It is used when you pass its id as `ruleSet`, or auto-selected if `match` is given.
 */
export const customRuleSet = (def: {
  readonly id: string
  readonly version?: string
  readonly title?: string
  readonly syntax: Syntax
  /** One or more Schematron sources, run in order. Keys are file names (used for <include> resolution). */
  readonly schematron: Readonly<Record<string, string>>
  /** XPath deciding whether a document belongs to this rule set; default: never auto-selected. */
  readonly match?: { readonly xpath: string; readonly namespaces?: Readonly<Record<string, string>> }
  readonly severityOverrides?: Readonly<Record<string, "error" | "warning" | "information">>
}): CustomRuleSet => {
  const prefix = `custom/${def.id}/`
  const files = Object.fromEntries(Object.entries(def.schematron).map(([name, content]) => [prefix + name, content]))
  return {
    files,
    ruleSet: {
      id: def.id,
      version: def.version ?? "custom",
      title: def.title ?? def.id,
      syntax: def.syntax,
      match: { xpath: def.match?.xpath ?? "false()", namespaces: { ...def.match?.namespaces } },
      spec: "custom",
      validFrom: "0000-01-01",
      releasedAt: "0000-01-01",
      steps: Object.keys(def.schematron).map((name) => ({ kind: "schematron" as const, name, file: prefix + name, includes: Object.keys(files) })),
      severityOverrides: { ...def.severityOverrides },
      origin: { kind: "custom" },
      kositComparable: false,
    },
  }
}
