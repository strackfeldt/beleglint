// Pure, synchronous core: compile a rule set from loaded files, run it against one document.
import type { Document } from "./dom.ts"
import { treeOfDocument } from "./fast/documents.ts"
import type { Tree } from "./fast/tree.ts"
import { keys } from "./fast/xpath.ts"
import { compileSchema, reachableFiles, schemaFiles, valueOfError, type FastSchema } from "./fast/xsd.ts"
import { openSchema, openSchematron, type Image } from "./image/image.ts"
import { libxml2, Missing, schematron } from "./lazy.ts"
import { type Counts, Kept, MAX_PROBLEMS, noCounts, shorten, shortenError } from "./limited.ts"
import type { XsdValidator } from "./libxml2.ts"
import type { EngineProblem, Finding, Flag, RuleSet, SchematronStep, Severity, StepReport, XsdStep } from "./types.ts"
import { stepKey } from "./checksum.ts"
import { isShippedFile, isShippedStep } from "./shipped.ts"
import type { CompiledSchematron } from "./schematron/schema.ts"
import { runSchematron, type RunHooks } from "./schematron/run.ts"

export type CompiledStep =
  | {
      readonly kind: "xsd"
      readonly step: XsdStep
      readonly validator: XsdValidator
      /** Whether a document is certainly valid; if not, `validator` decides. */
      readonly isValid?: FastSchema["isValid"] | undefined
      /** Values that `validator` accepts by mistake. Only shipped schemas are checked for them. */
      readonly errors?: FastSchema["errors"] | undefined
    }
  | { readonly kind: "schematron"; readonly step: SchematronStep; readonly schema: CompiledSchematron }

/** The XML Schema files of a rule set are broken. */
export class SchemaError extends Error {
  override readonly name = "SchemaError"
}

export interface CompiledRuleSet {
  readonly ruleSet: RuleSet
  readonly steps: ReadonlyArray<CompiledStep>
}

const decoder = new TextDecoder()

/** All files a rule set needs, so loading can happen up front (asynchronously) and compilation stays sync. */
export const filesOf = (ruleSet: RuleSet): string[] => [
  ...new Set(ruleSet.steps.flatMap((s) => (s.kind === "xsd" ? [s.schema, ...s.files] : [s.file, ...s.includes]))),
]

const resolvePath = (from: string, href: string) => {
  const parts = from.split("/").slice(0, -1)
  for (const seg of href.split("/")) {
    if (seg === "..") parts.pop()
    else if (seg !== "." && seg !== "") parts.push(seg)
  }
  return parts.join("/")
}

/** Whether two steps are the same apart from their names. */
export const isSameStep = (a: RuleSet["steps"][number], b: RuleSet["steps"][number]): boolean => stepKey(a) === stepKey(b)

/**
 * @param images compiled forms of some of the steps, made from the same files
 * @param compiled steps of other rule sets, made from the same files
 */
export const compileRuleSet = (
  ruleSet: RuleSet,
  files: Pick<ReadonlyMap<string, Uint8Array>, "get">,
  images: ReadonlyMap<RuleSet["steps"][number], Image> = new Map(),
  compiled: ReadonlyArray<CompiledStep> = [],
): CompiledRuleSet => {
  const need = (path: string) => {
    const f = files.get(path)
    if (!f) throw new Error(`rule file not loaded: ${path}`)
    return f
  }
  const text = (path: string) => decoder.decode(need(path))
  const isShipped = (path: string) => isShippedFile(path, need(path))
  const steps = ruleSet.steps.map((step): CompiledStep => {
    const same = compiled.find((c) => isSameStep(c.step, step))
    if (same?.kind === "schematron" && step.kind === "schematron") return { ...same, step }
    if (same?.kind === "xsd" && step.kind === "xsd")
      return {
        kind: "xsd",
        step,
        isValid: same.isValid,
        errors: same.errors,
        get validator() {
          return same.validator
        },
      }
    if (step.kind === "xsd") {
      let validator: XsdValidator | undefined
      const image = images.get(step)
      // libxml2 reads all files that the schema leads to, also those that the fast check has no use for.
      const shipped = image !== undefined || (isShippedStep(step) && reachableFiles(step, text).every(isShipped))
      const fast = shipped ? compileSchema(image?.kind === "schema" ? openSchema(image) : schemaFiles(step, text)) : undefined
      const compiled: CompiledStep = {
        kind: "xsd",
        step,
        isValid: fast?.isValid,
        errors: fast?.errors,
        get validator() {
          try {
            return (validator ??= libxml2.get().compileSchema(step, need))
          } catch (e) {
            if (e instanceof Missing || !(e instanceof Error)) throw e
            throw new SchemaError(e.message, { cause: e })
          }
        },
      }
      // Errors in the user's own files are reported right away.
      if (!shipped) void compiled.validator
      return compiled
    }
    const compile = () => {
      const { compileSchematron, ERRATA } = schematron.get()
      let shipped = isShippedStep(step) && isShipped(step.file)
      return compileSchematron(text(step.file), {
        path: step.file,
        resolveInclude: (href, from) => {
          const path = resolvePath(from, href)
          shipped &&= isShipped(path)
          return { path, content: text(path) }
        },
        ...(step.phase ? { phase: step.phase } : {}),
        errata: ERRATA.filter((e) => e.file.test(step.file)),
        shipped: () => shipped,
      })
    }
    const image = images.get(step)
    return { kind: "schematron", step, schema: image?.kind === "schematron" ? openSchematron(image, text, compile) : compile() }
  })
  return { ruleSet, steps }
}

const severityOf = (ruleSet: RuleSet, ruleId: string, declared: Flag): Severity =>
  ruleSet.severityOverrides[ruleId] ?? (declared === "fatal" ? "error" : declared)

export interface RunResult {
  /** As many as a report may have (limited.ts): errors before warnings. */
  readonly findings: Finding[]
  /** Of all findings. */
  readonly counts: Readonly<Counts>
  readonly omittedFindings: number
  readonly steps: StepReport[]
  readonly problems: EngineProblem[]
  readonly omittedProblems: number
  /** Every Schematron step ran, and none had a rule for anything in the document. False without such steps. */
  readonly noRuleApplied: boolean
}

export interface RunOptions {
  /** Run Schematron even if XML Schema validation failed. KoSIT does not (default false). */
  readonly schematronAfterXsdErrors?: boolean
  /** Conformance-harness hooks (coverage, fault injection). */
  readonly hooks?: RunHooks
}

/** libxml2's errors, and those that it does not know. Each of its errors is for one place, of which several can have the same value. */
const schemaErrors = (c: Extract<CompiledStep, { kind: "xsd" }>, tree: Tree, bytes: Uint8Array, doc: Document, report: (message: string, line?: number) => void) => {
  if (tree.bytes === bytes && c.isValid?.(tree)) return
  const { errors } = c
  const keyOf = keys()
  /** How often each value occurs that libxml2 has an error for. */
  const values = new Map<unknown, number>()
  libxml2.get().schemaErrors(c.validator, bytes, doc, errors !== undefined, (message, line) => {
    const value = errors && valueOfError(message)
    if (value !== undefined) {
      const key = keyOf(value)
      values.set(key, (values.get(key) ?? 0) + 1)
    }
    report(message, line)
  })
  errors?.(tree, ({ message, line, same }) => {
    const key = keyOf(same)
    const left = values.get(key) ?? 0
    if (left > 0) values.set(key, left - 1)
    else report(message, line)
  })
}

/** Run every step. `bytes` feed the XSD step (libxml2), `doc` the Schematron steps (fontoxpath). */
export const runRuleSet = (compiled: CompiledRuleSet, bytes: Uint8Array, doc: Document, options: RunOptions = {}): RunResult => {
  const { ruleSet } = compiled
  const kept = new Kept<Finding>((f) => f.message.length + (f.location?.length ?? 0))
  const counts = noCounts()
  const steps: StepReport[] = []
  const problems: EngineProblem[] = []
  let omittedProblems = 0
  let xsdFailed = false
  let applied = !compiled.steps.some((s) => s.kind === "schematron")

  for (const c of compiled.steps) {
    const t0 = performance.now()
    if (c.kind === "xsd") {
      const severity = severityOf(ruleSet, "XSD", "error")
      let found = 0
      schemaErrors(c, treeOfDocument(doc), bytes, doc, (message, line) => {
        found++
        kept.add(severity, () => ({ ruleId: "XSD", severity, declared: "error", message: shortenError(message), ...(line ? { line } : {}), step: c.step.name }))
      })
      counts[severity] += found
      const failed = found > 0
      xsdFailed ||= failed
      steps.push({ name: c.step.name, kind: "xsd", file: c.step.schema, status: failed ? "failed" : "passed", durationMs: performance.now() - t0 })
      continue
    }
    if (xsdFailed && !options.schematronAfterXsdErrors) {
      steps.push({ name: c.step.name, kind: "schematron", file: c.step.file, status: "skipped", reason: "XML Schema validation failed", durationMs: 0 })
      applied = true // not known, and the step says why
      continue
    }
    const r = runSchematron(c.schema, doc, options.hooks, (id, flag) => severityOf(ruleSet, id, flag))
    applied ||= r.applied || r.problems.length > 0 // what a rule is for may be the problem
    for (const f of r.findings) {
      const severity = severityOf(ruleSet, f.id, f.flag)
      kept.add(severity, () => ({ ruleId: f.id, severity, declared: f.flag, message: f.message, location: f.location, step: c.step.name }))
    }
    for (const s of ["error", "warning", "information"] as const) counts[s] += r.counts[s]
    omittedProblems += r.omittedProblems
    for (const p of r.problems)
      if (problems.length < MAX_PROBLEMS) problems.push({ step: c.step.name, ruleId: p.id, expr: p.expr, error: p.error })
      else omittedProblems++
    steps.push({ name: c.step.name, kind: "schematron", file: c.step.file, status: r.counts.error ? "failed" : "passed", durationMs: performance.now() - t0 })
  }
  const findings = kept.items()
  return { findings, counts, omittedFindings: counts.error + counts.warning + counts.information - findings.length, steps, problems, omittedProblems, noRuleApplied: !applied }
}
