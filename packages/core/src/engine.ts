// Pure, synchronous core: compile a rule set from loaded files, run it against one document.
import { XmlBufferInputProvider, XmlDocument, XmlValidateError, XsdValidator, xmlRegisterInputProvider } from "libxml2-wasm"
import type { Document } from "./xml.ts"
import type { EngineProblem, Finding, Flag, RuleSet, SchematronStep, Severity, StepReport, XsdStep } from "./model.ts"
import { compileSchematron, type CompiledSchematron } from "./schematron/compile.ts"
import { runSchematron, type RunHooks } from "./schematron/run.ts"
import { ERRATA } from "./schematron/errata.ts"

export type CompiledStep =
  | { readonly kind: "xsd"; readonly step: XsdStep; readonly validator: XsdValidator }
  | { readonly kind: "schematron"; readonly step: SchematronStep; readonly schema: CompiledSchematron }

export interface CompiledRuleSet {
  readonly ruleSet: RuleSet
  readonly steps: ReadonlyArray<CompiledStep>
}

const decoder = new TextDecoder()

// libxml2 resolves xs:import/xs:include through one global input provider; schema files are
// registered under a virtual root so relative schemaLocations resolve within the rule data.
const XSD_ROOT = "/beleglint-rules/"
let provider: XmlBufferInputProvider | undefined
const registerSchemaFile = (path: string, bytes: Uint8Array) => {
  if (!provider) {
    provider = new XmlBufferInputProvider({})
    xmlRegisterInputProvider(provider)
  }
  provider.addBuffer(XSD_ROOT + path, bytes)
}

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

export const compileRuleSet = (ruleSet: RuleSet, files: ReadonlyMap<string, Uint8Array>): CompiledRuleSet => {
  const need = (path: string) => {
    const f = files.get(path)
    if (!f) throw new Error(`rule file not loaded: ${path}`)
    return f
  }
  const steps = ruleSet.steps.map((step): CompiledStep => {
    if (step.kind === "xsd") {
      for (const f of step.files) registerSchemaFile(f, need(f))
      registerSchemaFile(step.schema, need(step.schema))
      const xsdDoc = XmlDocument.fromBuffer(need(step.schema), { url: XSD_ROOT + step.schema })
      try {
        return { kind: "xsd", step, validator: XsdValidator.fromDoc(xsdDoc) }
      } finally {
        xsdDoc.dispose()
      }
    }
    const schema = compileSchematron(decoder.decode(need(step.file)), {
      path: step.file,
      resolveInclude: (href, from) => {
        const path = resolvePath(from, href)
        return { path, content: decoder.decode(need(path)) }
      },
      ...(step.phase ? { phase: step.phase } : {}),
      errata: ERRATA.filter((e) => e.file.test(step.file)),
    })
    return { kind: "schematron", step, schema }
  })
  return { ruleSet, steps }
}

const severityOf = (ruleSet: RuleSet, ruleId: string, declared: Flag): Severity =>
  ruleSet.severityOverrides[ruleId] ?? (declared === "fatal" ? "error" : declared)

export interface RunResult {
  readonly findings: Finding[]
  readonly steps: StepReport[]
  readonly problems: EngineProblem[]
}

export interface RunOptions {
  /** Run Schematron even if XML Schema validation failed. KoSIT does not (default false). */
  readonly schematronAfterXsdErrors?: boolean
  /** Conformance-harness hooks (coverage, fault injection). */
  readonly hooks?: RunHooks
}

/** Run every step. `bytes` feed the XSD step (libxml2), `doc` the Schematron steps (fontoxpath). */
export const runRuleSet = (compiled: CompiledRuleSet, bytes: Uint8Array, doc: Document, options: RunOptions = {}): RunResult => {
  const { ruleSet } = compiled
  const findings: Finding[] = []
  const steps: StepReport[] = []
  const problems: EngineProblem[] = []
  let xsdFailed = false

  for (const c of compiled.steps) {
    const t0 = performance.now()
    if (c.kind === "xsd") {
      const xdoc = XmlDocument.fromBuffer(bytes)
      let errors: Array<{ message: string; line?: number }> = []
      try {
        c.validator.validate(xdoc)
      } catch (e) {
        if (!(e instanceof XmlValidateError)) throw e
        errors = e.details.map((d) => ({ message: d.message.trim(), ...(d.line ? { line: d.line } : {}) }))
      } finally {
        xdoc.dispose()
      }
      for (const err of errors)
        findings.push({ ruleId: "XSD", severity: severityOf(ruleSet, "XSD", "error"), declared: "error", message: err.message, ...(err.line ? { line: err.line } : {}), step: c.step.name })
      xsdFailed ||= errors.length > 0
      steps.push({ name: c.step.name, kind: "xsd", file: c.step.schema, status: errors.length ? "failed" : "passed", durationMs: performance.now() - t0 })
      continue
    }
    if (xsdFailed && !options.schematronAfterXsdErrors) {
      steps.push({ name: c.step.name, kind: "schematron", file: c.step.file, status: "skipped", reason: "XML Schema validation failed", durationMs: 0 })
      continue
    }
    const r = runSchematron(c.schema, doc, options.hooks)
    for (const f of r.findings)
      findings.push({ ruleId: f.id, severity: severityOf(ruleSet, f.id, f.flag), declared: f.flag, message: f.message, location: f.location, step: c.step.name })
    for (const p of r.problems) problems.push({ step: c.step.name, ruleId: p.id, expr: p.expr, error: p.error })
    const failed = r.findings.some((f) => severityOf(ruleSet, f.id, f.flag) === "error")
    steps.push({ name: c.step.name, kind: "schematron", file: c.step.file, status: failed ? "failed" : "passed", durationMs: performance.now() - t0 })
  }
  return { findings, steps, problems }
}
