// The Effect service around core.ts.
import { Context, Effect, Layer } from "effect"
import { requireOptions } from "./arguments.ts"
import { createCore, Failure, VALIDATOR_OPTIONS } from "./core.ts"
import { InputError, NoMatchingRuleSet, RuleFileError, RuleSetCompileError, RuleSetNotFound, type ValidationError } from "./errors.ts"
import type { CustomRuleSet, Input, Manifest, Report, RuleSet, ValidateOptions } from "./types.ts"
import { RuleFiles } from "./rule-files.ts"

export type { CustomRuleSet, ValidateOptions } from "./types.ts"

export interface Interface {
  readonly validate: (input: Input, options?: ValidateOptions) => Effect.Effect<Report, ValidationError>
  /** All available rule sets (shipped + custom). */
  readonly ruleSets: Effect.Effect<ReadonlyArray<RuleSet>, RuleFileError>
  readonly manifest: Effect.Effect<Manifest, RuleFileError>
  /** Load and compile a rule set ahead of time (e.g. in a worker before the first file arrives). */
  readonly warmUp: (ruleSet: string) => Effect.Effect<void, ValidationError>
}

export class Service extends Context.Service<Service, Interface>()("beleglint/Validator") {}

export interface LayerOptions {
  readonly customRuleSets?: ReadonlyArray<CustomRuleSet>
  /** How many compiled rule sets to keep, at least 1, default 8. Each takes up a few MB. */
  readonly cacheCapacity?: number
}

const errorFrom = ({ error, message, fields }: Failure): ValidationError => {
  const all = { message, ...fields } as never
  switch (error) {
    case "InputError":
      return new InputError(all)
    case "NoMatchingRuleSet":
      return new NoMatchingRuleSet(all)
    case "RuleSetNotFound":
      return new RuleSetNotFound(all)
    case "RuleFileError":
      return new RuleFileError(all)
    case "RuleSetCompileError":
      return new RuleSetCompileError(all)
  }
}

/** Run a part of the core; what RuleFiles failed with comes back as it was. */
const attempt = <A>(f: () => Promise<A>): Effect.Effect<A, ValidationError> =>
  Effect.tryPromise({ try: f, catch: (e) => e }).pipe(
    Effect.catch((e) => (e instanceof Failure ? Effect.fail(errorFrom(e)) : e instanceof RuleFileError ? Effect.fail(e) : Effect.die(e))),
  )

export const make = (options: LayerOptions = {}) =>
  Effect.gen(function* () {
    requireOptions<LayerOptions>("Validator.layer", options, VALIDATOR_OPTIONS)
    const files = yield* RuleFiles.Service
    const run = Effect.runPromiseWith(yield* Effect.context<never>())
    const core = createCore({
      rules: { manifest: () => run(files.manifest), file: (path) => run(files.file(path)) },
      customRuleSets: options.customRuleSets ?? undefined,
      cacheCapacity: options.cacheCapacity ?? undefined,
    })
    const now = Effect.clockWith((clock) => Effect.succeed(() => clock.currentTimeMillisUnsafe()))

    const validate = Effect.fn("Validator.validate")(function* (input: Input, opts: ValidateOptions = {}) {
      const time = yield* now
      return yield* attempt(() => core.validate(input, opts, time))
    })
    const ruleSets = attempt(core.ruleSets) as Effect.Effect<ReadonlyArray<RuleSet>, RuleFileError>
    const manifest = attempt(core.manifest) as Effect.Effect<Manifest, RuleFileError>
    const warmUp = (requested: string) => Effect.flatMap(now, (time) => attempt(() => core.warmUp(requested, time)))

    return Service.of({ validate, ruleSets, manifest, warmUp })
  })

export const layer = (options: LayerOptions = {}) => Layer.effect(Service, make(options))

export * as Validator from "./validator.ts"
