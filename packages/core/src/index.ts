// Promise API. For the Effect-native API, import "beleglint/effect".
//
// This entry is published with the used parts of Effect bundled in, so nothing exported here may
// mention Effect in its types (scripts/check-package.mjs checks the published files). It loads
// quickly because it imports neither Effect nor fontoxpath nor libxml2; see lazy.ts.
import { defaultImage, defaultRuleSource } from "#default-rules"
import { createCore, Failure } from "./core.ts"
import { fontoxpath, libxml2, schematron, xmlParser } from "./lazy.ts"
import { readManifest } from "./manifest.ts"
import { toPublicError } from "./public-errors.ts"
import type { RuleSource } from "./rule-source.ts"
import type { CustomRuleSet, Input, Manifest, Report, RuleSet, Syntax, ValidateOptions } from "./types.ts"

export type { Report, Finding, Severity, StepReport, DocumentInfo, EngineProblem, RuleSet, Manifest, Syntax } from "./types.ts"
export type { ValidateOptions, CustomRuleSet, Input } from "./types.ts"
export type { Advice } from "./advice.ts"
export { InputError, NoMatchingRuleSet, RuleSetNotFound, RuleFileError, RuleSetCompileError, type ValidationError } from "./public-errors.ts"
export { fromUrl as rulesFromUrl, fromMemory as rulesFromMemory, type RuleSource } from "./rule-source.ts"

xmlParser.loadWith(() => import("./xml.ts"))
fontoxpath.loadWith(() => import("./xpath.ts"))
libxml2.loadWith(() => import("./libxml2.ts"))
schematron.loadWith(() => import("./schematron/compile.ts"))

export interface ValidatorOptions {
  /** Where rule files come from. Default: the installed @beleglint/rules package (Node only). */
  readonly rules?: RuleSource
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
  const source = options.rules ?? defaultRuleSource()
  const loading = async <A>(path: string, load: () => Promise<A>): Promise<A> => {
    try {
      return await load()
    } catch (e) {
      throw new Failure("RuleFileError", e instanceof Error ? e.message : String(e), { path })
    }
  }
  const core = createCore({
    rules: {
      manifest: () =>
        loading("manifest.json", async () => {
          const raw = await source.manifest()
          return readManifest(raw) ?? (await import("./model.ts")).decodeManifest(raw)
        }),
      file: (path) => loading(path, () => source.file(path)),
      ...(options.rules ? {} : { image: defaultImage }),
    },
    customRuleSets: options.customRuleSets,
    cacheCapacity: options.cacheCapacity || undefined,
  })
  let disposed = false
  const run = async <A>(f: () => Promise<A>): Promise<A> => {
    if (disposed) throw new Error("this validator has been disposed")
    try {
      return await f()
    } catch (e) {
      throw e instanceof Failure ? toPublicError(e) : e
    }
  }
  return {
    validate: (input, opts) => run(() => core.validate(input, opts)),
    ruleSets: () => run(core.ruleSets),
    manifest: () => run(core.manifest),
    warmUp: (rs) => run(() => core.warmUp(rs)),
    dispose: async () => {
      disposed = true
    },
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
