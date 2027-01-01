// Load rule files, compile (cached), select, run, report. Plain Promises: index.ts and validator.ts
// (Effect) are thin layers on top, each with its own error classes.
import { compileRuleSet, filesOf, isSameStep, runRuleSet, SchemaError, type CompiledRuleSet, type CompiledStep } from "./engine.ts"
import { checkedLater, flag, having, type Kinds, listOf, name, recordOf, requireInput, requireName, requireOptions, textOrBytes } from "./arguments.ts"
import { checksum } from "./checksum.ts"
import { requireDate } from "./dates.ts"
import { schemaLocations } from "./fast/xsd.ts"
import { readImage, type Image } from "./image/image.ts"
import { parseInputAsync, UnreadableError } from "./input.ts"
import { fontoxpath, libxml2, Missing, schematron, withMissing, xmlParser } from "./lazy.ts"
import { isRuleSet } from "./manifest.ts"
import { MAX_PROBLEMS, shorten } from "./limited.ts"
import { SchematronCompileError } from "./schematron/errors.ts"
import { missingOfficial, ownSteps, withOfficialSteps } from "./official-steps.ts"
import { isShippedStep } from "./shipped.ts"
import { inspect, pickVersion, preferOwn, ruleSetKey, selectRuleSet, whyNone, whyNotFor, type UnclearMatch } from "./select.ts"
import type { CustomRuleSet, Input, Manifest, Report, RuleSet, ValidateOptions } from "./types.ts"
import { type Advice, type Explained, within } from "./advice.ts"
import { noteFor } from "./unsupported.ts"

type FailureFields = Readonly<Record<string, string | Advice>>

/** An expected failure, to be thrown as the error class of that name. */
export class Failure extends Error {
  readonly error: FailureKind
  readonly fields: FailureFields
  constructor(error: FailureKind, message: string, fields: FailureFields = {}) {
    super(message)
    this.error = error
    this.fields = fields
  }
}
export type FailureKind = "InputError" | "NoMatchingRuleSet" | "RuleSetNotFound" | "RuleFileError" | "RuleSetCompileError"

export interface CoreOptions {
  /** Where rules come from. Rejections are passed on to the caller. */
  readonly rules: {
    readonly manifest: () => Promise<Manifest>
    readonly file: (path: string) => Promise<Uint8Array>
    /** The image of a rule file (image/image.ts). If given, reading files is cheap, and only those needed are read. */
    readonly image?: (path: string) => Uint8Array | undefined
  }
  readonly customRuleSets?: ReadonlyArray<CustomRuleSet> | undefined
  readonly cacheCapacity?: number | undefined
}

const VALIDATE_OPTIONS: Kinds<ValidateOptions> = { ruleSet: name, date: checkedLater, schematronAfterXsdErrors: flag, maxTags: checkedLater }

const files = recordOf("", textOrBytes)
/** The options that the validators of both entries have. */
export const VALIDATOR_OPTIONS: Kinds<Pick<CoreOptions, "customRuleSets" | "cacheCapacity">> = {
  customRuleSets: listOf("an array of rule sets, such as customRuleSet returns", having("", { ruleSet: { expected: "", test: isRuleSet }, files })),
  cacheCapacity: { expected: "a whole number of at least 1", test: (v) => typeof v === "number" && v >= 1 && (Number.isInteger(v) || v === Infinity) },
}

const decoder = new TextDecoder()

export const createCore = ({ rules, customRuleSets: custom = [], cacheCapacity = 8 }: CoreOptions) => {
  let manifest: Promise<Manifest> | undefined
  const getManifest = () => {
    if (manifest) return manifest
    const loading = (manifest = rules.manifest())
    // Reported to whoever waits for it. The next one tries again.
    loading.catch(() => {
      if (manifest === loading) manifest = undefined
    })
    return loading
  }
  /** The user's rule sets as they are used, in the order of `custom`. */
  let own: ReadonlyArray<RuleSet> | undefined
  const ownRuleSets = async () => {
    const official = (await getManifest()).ruleSets
    return (own ??= custom.map((c) => withOfficialSteps(c.ruleSet, official)))
  }
  const ruleSets = async () => [...(await getManifest()).ruleSets, ...(await ownRuleSets())]

  /** Its files may differ from others of the same path, and it may be named like an official one. */
  const customOf = (rs: RuleSet) => custom[own?.indexOf(rs) ?? -1]
  const isOwn = (rs: RuleSet) => customOf(rs) !== undefined
  /** To choose from: of two with the same name and version, the user's own comes first. */
  const candidates = async () => [...(await ownRuleSets()), ...(await getManifest()).ruleSets]
  const loadFile = async (rs: RuleSet, path: string): Promise<Uint8Array> => {
    const f = customOf(rs)?.files[path]
    if (f !== undefined) return typeof f === "string" ? new TextEncoder().encode(f) : f
    return rules.file(path)
  }

  /**
   * Waits for the Schematron files and the schemas the invoice schema refers to. The other schema
   * files are only for libxml2, which few documents need.
   */
  const loadRuleSet = async (rs: RuleSet): Promise<CompiledRuleSet> => {
    const needed = missingOfficial(rs)
    if (needed) throw new Failure("RuleFileError", `${ruleSetKey(rs)} needs the official rule set ${needed}, which the rules of this validator do not have, or not completely, so nothing was checked. Update beleglint and @beleglint/rules to versions that belong together`, { path: needed })
    const shared = await compiledSteps(rs)
    const loading = new Map<string, Promise<Uint8Array>>()
    const loaded = new Map<string, Uint8Array>()
    const load = (path: string) => {
      let p = loading.get(path)
      if (!p) {
        p = loadFile(rs, path).then((bytes) => {
          loaded.set(path, bytes)
          return bytes
        })
        // Reported to whoever waits for the file, which may be nobody. The next one tries again.
        p.catch(() => loading.delete(path))
        loading.set(path, p)
      }
      return p
    }
    const all = filesOf(rs)
    let complete = false
    const loadAll = async () => {
      await Promise.all(all.map(load))
      complete = true
    }
    const visited = new Set<string>()
    const loadSchema = async (path: string): Promise<void> => {
      if (visited.has(path) || !all.includes(path)) return
      visited.add(path)
      const source = decoder.decode(await load(path))
      await Promise.all(schemaLocations(path, source).map(loadSchema))
    }
    const images = new Map<RuleSet["steps"][number], Image>()
    const loadStep = async (step: RuleSet["steps"][number]) => {
      if (shared.some((s) => isSameStep(s.step, step))) return
      const path = step.kind === "xsd" ? step.schema : step.file
      const bytes = isShippedStep(step) ? rules.image?.(path) : undefined
      const image = bytes && readImage(bytes, step.kind === "xsd" ? "schema" : "schematron", path)
      if (image) {
        const current = await Promise.all(Object.entries(image.sources).map(async ([p, sum]) => checksum(await load(p)) === sum))
        if (current.every(Boolean)) {
          images.set(step, image)
          return
        }
      }
      await (step.kind === "xsd" ? loadSchema(path) : Promise.all([path, ...step.includes].map(load)))
    }
    if (!rules.image) void loadAll().catch(() => {})
    await Promise.all(rs.steps.map(loadStep))
    const files = {
      get: (path: string) => {
        const f = loaded.get(path)
        if (f === undefined && !complete) throw new Missing(loadAll)
        return f
      },
    }
    const own = ownSteps(customOf(rs)?.ruleSet ?? rs)
    const hasRules = (s: CompiledStep) => s.kind === "xsd" || s.schema.shipped || s.schema.patterns.some((p) => p.rules.some((r) => r.asserts.length > 0))
    return using(rs, () => {
      const compiled = compileRuleSet(rs, files, images, shared)
      // Every file of an official rule set has rules. One of the user's may be there only for others to include.
      for (const s of compiled.steps)
        if (s.step.kind === "schematron" && customOf(rs)?.files[s.step.file] === undefined && !hasRules(s))
          throw new SchematronCompileError(`${s.step.file} has no <assert> or <report> that would run`)
      if (!compiled.steps.some((s) => own.includes(s.step) && hasRules(s)))
        throw new SchematronCompileError("it checks nothing, so every document would pass: it has no XML Schema, and no <assert> or <report> that would run")
      return compiled
    }, () => true)
  }

  /** Run code that compiles parts of a rule set, reporting errors in the rules as such. */
  const using = <A>(rs: RuleSet, f: () => A, isCompileError = (e: unknown): boolean => e instanceof SchematronCompileError || e instanceof SchemaError): Promise<A> =>
    withMissing(() => {
      try {
        return f()
      } catch (e) {
        if (e instanceof Missing || !isCompileError(e)) throw e
        throw new Failure("RuleSetCompileError", e instanceof Error ? e.message : String(e), { ruleSet: ruleSetKey(rs) })
      }
    })

  const cache = new Map<RuleSet, Promise<CompiledRuleSet>>()
  /** Most rule sets have steps in common with others. Sharing them saves time and memory. */
  const compiledSteps = async (rs: RuleSet): Promise<ReadonlyArray<CompiledStep>> => {
    if (customOf(rs)) return []
    const others = [...cache].filter(([other]) => !customOf(other) && other.steps.some((a) => rs.steps.some((b) => isSameStep(a, b))))
    const loaded = await Promise.all(others.map(([, loading]) => loading.catch(() => undefined)))
    return loaded.flatMap((c) => c?.steps ?? [])
  }
  const compiled = (rs: RuleSet): Promise<CompiledRuleSet> => {
    const found = cache.get(rs)
    const loading = found ?? loadRuleSet(rs)
    if (!found) loading.catch(() => cache.get(rs) === loading && cache.delete(rs))
    // The most recently used one is last.
    cache.delete(rs)
    cache.set(rs, loading)
    if (cache.size > cacheCapacity) cache.delete(cache.keys().next().value!)
    return loading
  }

  const resolveRequested = (requested: string, all: ReadonlyArray<RuleSet>, date: string, dateSource = "today") => {
    const exact = all.find((r) => ruleSetKey(r) === requested)
    if (exact) return { ruleSet: exact, reason: `requested ${requested}`, inForce: true }
    const picked = pickVersion(preferOwn(all.filter((r) => r.id === requested), date, isOwn), date)
    if (picked) return { ruleSet: picked.ruleSet, reason: `requested ${requested}; version ${picked.ruleSet.version} ${picked.note} (${dateSource})`, inForce: picked.inForce }
    throw new Failure("RuleSetNotFound", `unknown rule set "${requested}"`, { requested })
  }

  const validate = async (input: Input, opts: ValidateOptions = {}, now: () => number = Date.now): Promise<Report> => {
    const started = now()
    requireOptions("validate", opts, VALIDATE_OPTIONS)
    requireInput("validate", input)
    if (opts.date != null) requireDate(opts.date)
    const parsed = await withMissing(() => parseInputAsync(input, opts))
    if (!parsed.ok) throw new Failure("InputError", parsed.error, parsed.advice ? { advice: parsed.advice } : {})
    const { doc, bytes, source, attachment } = parsed.value
    const found = await withMissing(() => inspect(doc))
    const info = found.specificationId ? { ...found, specificationId: shorten(found.specificationId) } : found
    const document = { source, ...(attachment ? { attachment } : {}), ...info }

    const today = new Date(started).toISOString().slice(0, 10)
    const date = opts.date ?? info.issueDate ?? today
    const dateSource = opts.date ? "date given by caller" : info.issueDate ? "invoice issue date" : "today; no issue date found"
    const all = await candidates()

    let unclear: ReadonlyArray<UnclearMatch> = []
    /** Thrown for a document that the rule set chosen by hand is not for. */
    let mismatch: Failure | undefined
    let chosen: { ruleSet: RuleSet; reason: string; inForce: boolean; selection: "auto" | "manual" }
    if (opts.ruleSet) {
      chosen = { ...resolveRequested(opts.ruleSet, all, date, dateSource), selection: "manual" }
      const { ruleSet } = chosen
      const why = await withMissing(() => whyNotFor(ruleSet, doc, info.syntax))
      if (why)
        mismatch = new Failure("NoMatchingRuleSet", why, {
          ...(info.specificationId ? { specificationId: info.specificationId } : {}),
          ...(info.profile ? { profile: info.profile } : {}),
        })
      // An XML Schema says itself what is wrong with another document. Rules without one would find nothing.
      if (mismatch && !ruleSet.steps.some((s) => s.kind === "xsd")) throw mismatch
    } else {
      const sel = await withMissing(() => selectRuleSet(all, doc, date, dateSource, isOwn))
      unclear = sel.unclear ?? []
      if (sel.kind === "none") {
        const why = await withMissing(() => whyNone(all, doc, info))
        const unknown = unclear.map((u) => ` It is not known whether ${u.ruleSet} is for this document: its match ${u.expr} cannot be evaluated: ${u.error}`).join("")
        const { message, advice }: Explained = why ? within(`${sel.reason}. `, why, unknown) : { message: `${sel.reason}.${unknown}` }
        throw new Failure("NoMatchingRuleSet", message, {
          ...(info.specificationId ? { specificationId: info.specificationId } : {}),
          ...(info.profile ? { profile: info.profile } : {}),
          ...(advice ? { advice } : {}),
        })
      }
      chosen = { ruleSet: sel.ruleSet, reason: sel.reason, inForce: sel.inForce, selection: "auto" }
    }
    const note = info.specificationId && noteFor(info.specificationId, chosen.ruleSet)
    if (note) chosen.reason += `; ${note}`

    const c = await compiled(chosen.ruleSet)
    const run = await using(chosen.ruleSet, () => runRuleSet(c, bytes, doc, opts.schematronAfterXsdErrors ? { schematronAfterXsdErrors: true } : {})).catch((e: unknown) => {
      if (!(e instanceof UnreadableError)) throw e
      throw new Failure("InputError", `the XML cannot be checked: ${e.message}`)
    })
    const { counts, omittedFindings } = run
    const failedSchema = run.steps.some((s) => s.kind === "xsd" && s.status === "failed")
    const allProblems = [...unclear.map((u) => ({ step: "selection", ruleId: undefined, expr: u.expr, error: `it is not known whether ${u.ruleSet} is for this document: ${u.error}` })), ...run.problems]
    const problems = allProblems.slice(0, MAX_PROBLEMS)
    const omittedProblems = run.omittedProblems + allProblems.length - problems.length
    const complete = problems.length === 0 && run.steps.every((s) => s.status !== "skipped")
    const valid = counts.error === 0 && complete
    // The schemas of UBL and CII accept many of their elements as a document, and their errors may count only as warnings.
    // With only a schema of the user's own, that is meant.
    if (mismatch && (valid || !failedSchema) && chosen.ruleSet.steps.some((s) => s.kind === "schematron")) throw mismatch
    const { validFrom, validUntil } = chosen.ruleSet
    return {
      valid,
      complete,
      ruleSet: {
        id: chosen.ruleSet.id,
        version: chosen.ruleSet.version,
        title: chosen.ruleSet.title,
        selection: chosen.selection,
        reason: chosen.reason,
        ...(chosen.inForce ? {} : { notInForce: { date, validFrom, ...(validUntil === undefined ? {} : { validUntil }) } }),
        ...(run.noRuleApplied ? { noRuleApplied: true } : {}),
      },
      document,
      findings: run.findings,
      counts,
      ...(omittedFindings ? { omittedFindings } : {}),
      steps: run.steps,
      problems,
      ...(omittedProblems ? { omittedProblems } : {}),
      durationMs: now() - started,
    }
  }

  /** Load everything a validation with this rule set could need. */
  const warmUp = async (requested: string, now: () => number = Date.now): Promise<void> => {
    requireName("warmUp", requested, "the ID of a rule set")
    const { ruleSet } = resolveRequested(requested, await candidates(), new Date(now()).toISOString().slice(0, 10))
    const c = await compiled(ruleSet)
    await using(ruleSet, () => {
      xmlParser.get()
      fontoxpath.get()
      schematron.get()
      libxml2.get()
      for (const s of c.steps) if (s.kind === "xsd") void s.validator
    })
  }

  return { validate, ruleSets, manifest: getManifest, warmUp }
}
