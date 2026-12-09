// The Effect shell: load rule files, compile (cached), select, run, report.
import { Cache, Clock, Context, Duration, Effect, Exit, Layer } from "effect"
import { compileRuleSet, filesOf, runRuleSet, type CompiledRuleSet } from "./engine.ts"
import { InputError, NoMatchingRuleSet, RuleFileError, RuleSetCompileError, RuleSetNotFound, type ValidationError } from "./errors.ts"
import { parseInputAsync, type Input } from "./input.ts"
import type { Manifest, Report, RuleSet, Severity } from "./model.ts"
import { RuleFiles } from "./rule-files.ts"
import { inspect, pickVersion, ruleSetKey, selectRuleSet } from "./select.ts"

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
}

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
  /** How many compiled rule sets to keep (each is a few MB). */
  readonly cacheCapacity?: number
}

export const make = (options: LayerOptions = {}) =>
  Effect.gen(function* () {
    const files = yield* RuleFiles.Service
    const custom = options.customRuleSets ?? []
    const manifest = yield* Effect.cached(files.manifest)
    const ruleSets = manifest.pipe(Effect.map((m) => [...m.ruleSets, ...custom.map((c) => c.ruleSet)]))

    const loadFile = (rs: RuleSet, path: string) => {
      const c = custom.find((x) => ruleSetKey(x.ruleSet) === ruleSetKey(rs))
      const f = c?.files[path]
      if (f !== undefined) return Effect.succeed(typeof f === "string" ? new TextEncoder().encode(f) : f)
      return files.file(path)
    }

    const compiled = yield* Cache.makeWith(
      (key: string) =>
        Effect.gen(function* () {
          const rs = (yield* ruleSets).find((r) => ruleSetKey(r) === key)
          if (!rs) return yield* new RuleSetNotFound({ message: `unknown rule set ${key}`, requested: key })
          const loaded = yield* Effect.forEach(filesOf(rs), (p) => loadFile(rs, p).pipe(Effect.map((b) => [p, b] as const)), { concurrency: 8 })
          return yield* Effect.try({
            try: () => compileRuleSet(rs, new Map(loaded)),
            catch: (e) => new RuleSetCompileError({ message: e instanceof Error ? e.message : String(e), ruleSet: key }),
          })
        }),
      { capacity: options.cacheCapacity ?? 8, timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero) },
    )

    const resolveRequested = (requested: string, all: ReadonlyArray<RuleSet>, date: string) => {
      const exact = all.find((r) => ruleSetKey(r) === requested)
      if (exact) return Effect.succeed({ ruleSet: exact, reason: `requested ${requested}` })
      const picked = pickVersion(all.filter((r) => r.id === requested), date)
      if (picked) return Effect.succeed({ ruleSet: picked.ruleSet, reason: `requested ${requested}; version ${picked.ruleSet.version} ${picked.note}` })
      return Effect.fail(new RuleSetNotFound({ message: `unknown rule set "${requested}"`, requested }))
    }

    const validate = Effect.fn("Validator.validate")(function* (input: Input, opts: ValidateOptions = {}) {
      const started = yield* Clock.currentTimeMillis
      const parsed = yield* Effect.promise(() => parseInputAsync(input))
      if (!parsed.ok) return yield* new InputError({ message: parsed.error })
      const { doc, bytes, source } = parsed.value
      const info = inspect(doc)
      const document = { source, ...(parsed.value.attachment ? { attachment: parsed.value.attachment } : {}), ...info }

      const today = new Date(started).toISOString().slice(0, 10)
      const date = opts.date ?? info.issueDate ?? today
      const dateSource = opts.date ? "date given by caller" : info.issueDate ? "invoice issue date" : "today; no issue date found"
      const all = yield* ruleSets

      let chosen: { ruleSet: RuleSet; reason: string; selection: "auto" | "manual" }
      if (opts.ruleSet) {
        chosen = { ...(yield* resolveRequested(opts.ruleSet, all, date)), selection: "manual" }
      } else {
        const sel = selectRuleSet(all, doc, date, dateSource)
        if (sel.kind === "none") {
          const hint = info.profile
            ? ` Detected profile: ${info.profile}; no shipped rule set covers it.`
            : info.specificationId
              ? ` Specification identifier: ${info.specificationId}.`
              : info.syntax
                ? ""
                : " The root element is not a UBL Invoice/CreditNote or a CII CrossIndustryInvoice."
          return yield* new NoMatchingRuleSet({
            message: sel.reason + "." + hint,
            ...(info.specificationId ? { specificationId: info.specificationId } : {}),
            ...(info.profile ? { profile: info.profile } : {}),
          })
        }
        chosen = { ruleSet: sel.ruleSet, reason: sel.reason, selection: "auto" }
      }

      const c: CompiledRuleSet = yield* Cache.get(compiled, ruleSetKey(chosen.ruleSet))
      const run = runRuleSet(c, bytes, doc, opts.schematronAfterXsdErrors ? { schematronAfterXsdErrors: true } : {})
      const counts: Record<Severity, number> = { error: 0, warning: 0, information: 0 }
      for (const f of run.findings) counts[f.severity]++
      const finished = yield* Clock.currentTimeMillis
      const report: Report = {
        valid: counts.error === 0 && run.problems.length === 0 && run.steps.every((s) => s.status !== "skipped"),
        complete: run.problems.length === 0 && run.steps.every((s) => s.status !== "skipped"),
        ruleSet: { id: chosen.ruleSet.id, version: chosen.ruleSet.version, title: chosen.ruleSet.title, selection: chosen.selection, reason: chosen.reason },
        document,
        findings: run.findings,
        counts,
        steps: run.steps,
        problems: run.problems,
        durationMs: finished - started,
      }
      return report
    })

    const warmUp = (requested: string) =>
      Effect.gen(function* () {
        const all = yield* ruleSets
        const today = new Date(yield* Clock.currentTimeMillis).toISOString().slice(0, 10)
        const { ruleSet } = yield* resolveRequested(requested, all, today)
        yield* Cache.get(compiled, ruleSetKey(ruleSet))
      })

    return Service.of({ validate, ruleSets, manifest, warmUp })
  })

export const layer = (options: LayerOptions = {}) => Layer.effect(Service, make(options))

export * as Validator from "./validator.ts"
