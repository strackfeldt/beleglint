// beleglint vs. KoSIT on one document under one KoSIT configuration.
// Compared per file: the matched scenario, XML-Schema validity, which Schematron steps ran, how often each
// of them reports each (rule ID, level), and the final accept/reject. Locations and message texts are not
// compared.
// The ZUGFeRD profiles, which KoSIT has no rules for, are compared in the same way with a
// configuration made of the publisher's own compiled rules (see zugferd.ts).
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { compileRuleSet, decodeManifest, filesOf, parseInput, runRuleSet, ruleSetKey, selectRuleSet, type CompiledRuleSet, type RunHooks } from "../../core/src/internals.ts"
import type { Manifest, RuleSet } from "beleglint"
import type { KositResult } from "./kosit.ts"

const require = createRequire(import.meta.url)
export const RULES_DIR = dirname(require.resolve("@beleglint/rules/manifest.json"))
export const loadManifest = (): Manifest => decodeManifest(JSON.parse(readFileSync(join(RULES_DIR, "manifest.json"), "utf8")))

/** KoSIT configuration versions in the manifest, newest first. */
export const kositConfigs = (manifest: Manifest): string[] =>
  [...new Set(manifest.ruleSets.flatMap((r) => (r.origin.kind === "kosit-scenario" ? [r.origin.config] : [])))].sort().reverse()

/** The rule sets of a configuration: a KoSIT version, or the `spec` of a publisher's rules. */
export const ruleSetsOf = (manifest: Manifest, config: string): RuleSet[] =>
  manifest.ruleSets.filter((r) => (r.origin.kind === "kosit-scenario" ? r.origin.config === config : r.origin.kind === "publisher" && r.spec === config))

const scenarioName = (rs: RuleSet) => (rs.origin.kind === "kosit-scenario" ? rs.origin.scenario : rs.id)

/** Coverage keys of every assert in the comparable rule sets of one configuration. */
export const assertKeys = (manifest: Manifest, config: string): Set<string> => {
  const out = new Set<string>()
  for (const rs of ruleSetsOf(manifest, config).filter((r) => r.kositComparable || r.origin.kind === "publisher"))
    for (const step of compiled(rs).steps) if (step.kind === "schematron") for (const p of step.schema.patterns) for (const r of p.rules) for (const a of r.asserts) out.add(coverageKey(rs, a.id))
  return out
}

/** Rule files that are not in @beleglint/rules, by path. */
export const extraFiles = new Map<string, Uint8Array>()

const compiledCache = new Map<string, CompiledRuleSet>()
export const compiled = (rs: RuleSet): CompiledRuleSet => {
  const key = ruleSetKey(rs)
  let c = compiledCache.get(key)
  if (!c) {
    const files = new Map(filesOf(rs).map((p) => [p, extraFiles.get(p) ?? new Uint8Array(readFileSync(join(RULES_DIR, "data", p)))] as const))
    c = compileRuleSet(rs, files)
    compiledCache.set(key, c)
  }
  return c
}

export interface OurResult {
  readonly scenario: string | undefined
  readonly wellFormed: boolean
  readonly xsdValid: boolean | undefined
  /** Per Schematron step (KoSIT's val-sch.1 first): "RULE|level" → number of findings; undefined if it was skipped. */
  readonly schematron: ReadonlyArray<ReadonlyMap<string, number> | undefined>
  /** Schematron step indexes (1-based) where the engine hit a dynamic error. */
  readonly erroredSteps: ReadonlySet<number>
  readonly accept: boolean
  readonly problems: ReadonlyArray<string>
}

export const coverageKey = (rs: RuleSet, assertId: string) => `${rs.origin.kind === "publisher" ? rs.id : rs.syntax === "cii" ? "cii" : "ubl"}:${assertId}`

const countOf = (keys: ReadonlyArray<string>): ReadonlyMap<string, number> => {
  const out = new Map<string, number>()
  for (const k of keys) out.set(k, (out.get(k) ?? 0) + 1)
  return out
}

const level = (flag: string) => (flag === "fatal" || flag === "error" ? "error" : flag)

/** Run beleglint the way KoSIT would with configuration `config`: auto-select among its scenarios. */
export const runOurs = (bytes: Uint8Array, config: string, manifest: Manifest, hooks?: RunHooks): OurResult => {
  const parsed = parseInput(bytes)
  if (!parsed.ok) return { scenario: undefined, wellFormed: false, xsdValid: undefined, schematron: [], erroredSteps: new Set(), accept: false, problems: [] }
  const candidates = ruleSetsOf(manifest, config)
  // KoSIT tries scenarios in file order and takes the first match; scenario matches are exclusive in practice.
  const sel = selectRuleSet(candidates, parsed.value.doc, "9999-12-31", "conformance", undefined, { asKosit: true })
  if (sel.kind === "none") return { scenario: undefined, wellFormed: true, xsdValid: undefined, schematron: [], erroredSteps: new Set(), accept: false, problems: [] }
  const rs = sel.ruleSet
  // Coverage is keyed "<syntax>:<assert id>": the same rule ID in the UBL and CII Schematron are different asserts,
  // and so are those of the ZUGFeRD profiles.
  const local = hooks?.coverage ? new Map<string, { pass: number; fail: number }>() : undefined
  const run = runRuleSet(compiled(rs), parsed.value.bytes, parsed.value.doc, hooks ? { hooks: { ...hooks, ...(local ? { coverage: local } : {}) } } : {})
  // A shortened report would agree with KoSIT's by mistake, or differ from it.
  if (run.omittedFindings || run.omittedProblems) throw new Error(`the report leaves out ${run.omittedFindings} findings and ${run.omittedProblems} problems, so it cannot be compared`)
  if (local && hooks?.coverage)
    for (const [id, c] of local) {
      const k = coverageKey(rs, id)
      const t = hooks.coverage.get(k) ?? { pass: 0, fail: 0 }
      t.pass += c.pass
      t.fail += c.fail
      hooks.coverage.set(k, t)
    }
  const schSteps = rs.steps.filter((s) => s.kind === "schematron")
  const ran = new Set(run.steps.filter((s) => s.status !== "skipped").map((s) => s.name))
  const schematron = schSteps.map((s) => (ran.has(s.name) ? countOf(run.findings.filter((f) => f.step === s.name).map((f) => `${f.ruleId}|${level(f.declared)}`)) : undefined))
  const xsd = run.steps.find((s) => s.kind === "xsd")
  const erroredSteps = new Set(run.problems.map((p) => schSteps.findIndex((s) => s.name === p.step) + 1).filter((i) => i > 0))
  // Like KoSIT: a processing error means the result is unusable, so the document is rejected.
  const accept = !run.findings.some((f) => f.severity === "error") && run.problems.length === 0
  return {
    scenario: scenarioName(rs),
    wellFormed: true,
    xsdValid: xsd ? xsd.status === "passed" : undefined,
    schematron,
    accept,
    erroredSteps,
    problems: run.problems.map((p) => `${p.step}: ${p.ruleId ?? ""} ${p.error}`),
  }
}

export interface Diff {
  readonly wellFormed?: { kosit: boolean; ours: boolean }
  readonly scenario?: { kosit: string | undefined; ours: string | undefined }
  readonly xsd?: { kosit: boolean | undefined; ours: boolean | undefined }
  /** Findings that one side has more of: "sch1:BR-51|error", with "×2" if it is more than one. */
  readonly onlyKosit: ReadonlyArray<string>
  readonly onlyOurs: ReadonlyArray<string>
  /** Schematron steps that only one side ran. */
  readonly ran?: ReadonlyArray<{ step: number; kosit: boolean; ours: boolean }>
  readonly accept?: { kosit: boolean; ours: boolean }
  /** Schematron steps where only one side had a processing error. */
  readonly processing?: ReadonlyArray<{ step: number; kosit: boolean; ours: boolean }>
  /** Our engine problems, listed when processing errors differ (for diagnosis). */
  readonly problems: ReadonlyArray<string>
}

export const isEmpty = (d: Diff) => !d.wellFormed && !d.scenario && !d.xsd && d.onlyKosit.length === 0 && d.onlyOurs.length === 0 && !d.accept && !d.ran && !d.processing && d.problems.length === 0

export const diff = (kosit: KositResult, ours: OurResult): Diff => {
  const onlyKosit: string[] = []
  const onlyOurs: string[] = []
  const out: { -readonly [K in keyof Diff]?: Diff[K] } = {}
  const kWellFormed = kosit.steps.get("val-xml") === true
  if (kWellFormed !== ours.wellFormed) out.wellFormed = { kosit: kWellFormed, ours: ours.wellFormed }
  if (kosit.scenario !== ours.scenario) out.scenario = { kosit: kosit.scenario, ours: ours.scenario }
  const kXsd = kosit.steps.get("val-xsd")
  if (kosit.scenario && ours.scenario && kXsd !== ours.xsdValid) out.xsd = { kosit: kXsd, ours: ours.xsdValid }
  if (kosit.scenario && ours.scenario === kosit.scenario) {
    const kSteps = [...kosit.steps.keys()].flatMap((k) => (k.startsWith("val-sch.") ? [Number(k.slice("val-sch.".length))] : []))
    const n = Math.max(0, ...kSteps, ours.schematron.length)
    const ran: Array<{ step: number; kosit: boolean; ours: boolean }> = []
    const processing: Array<{ step: number; kosit: boolean; ours: boolean }> = []
    for (let i = 1; i <= n; i++) {
      const kErr = kosit.processingErrors.has(`val-sch.${i}`)
      const oErr = ours.erroredSteps.has(i)
      if (kErr !== oErr) processing.push({ step: i, kosit: kErr, ours: oErr })
      // KoSIT discards the messages of a step that failed; compare only steps that completed.
      if (kErr || oErr) continue
      const o = ours.schematron[i - 1]
      if (kSteps.includes(i) !== !!o) {
        ran.push({ step: i, kosit: kSteps.includes(i), ours: !!o })
        continue
      }
      if (!o) continue
      const k = countOf(kosit.messages.filter((m) => m.step === `val-sch.${i}`).map((m) => `${m.code}|${m.level}`))
      for (const x of new Set([...k.keys(), ...o.keys()])) {
        const more = (k.get(x) ?? 0) - (o.get(x) ?? 0)
        if (more) (more > 0 ? onlyKosit : onlyOurs).push(`sch${i}:${x}${Math.abs(more) > 1 ? ` ×${Math.abs(more)}` : ""}`)
      }
    }
    if (processing.length) out.processing = processing
    if (ran.length) out.ran = ran
  }
  if (kosit.accept !== ours.accept) out.accept = { kosit: kosit.accept, ours: ours.accept }
  // Engine problems matter only where KoSIT did not fail too; those show up in `processing`.
  return { ...out, onlyKosit, onlyOurs, problems: out.processing ? ours.problems : [] }
}

export const describe = (d: Diff): string =>
  [
    d.wellFormed ? `well-formed: KoSIT=${d.wellFormed.kosit} ours=${d.wellFormed.ours}` : "",
    d.scenario ? `scenario: KoSIT=${d.scenario.kosit ?? "none"} ours=${d.scenario.ours ?? "none"}` : "",
    d.xsd ? `xsd: KoSIT=${d.xsd.kosit} ours=${d.xsd.ours}` : "",
    d.onlyKosit.length ? `more in KoSIT: ${d.onlyKosit.join(", ")}` : "",
    d.onlyOurs.length ? `more in beleglint: ${d.onlyOurs.join(", ")}` : "",
    d.ran ? `ran: ${d.ran.map((p) => `sch${p.step} KoSIT=${p.kosit} ours=${p.ours}`).join(", ")}` : "",
    d.processing ? `processing error: ${d.processing.map((p) => `sch${p.step} KoSIT=${p.kosit} ours=${p.ours}`).join(", ")}` : "",
    d.accept ? `accept: KoSIT=${d.accept.kosit} ours=${d.accept.ours}` : "",
    d.problems.length ? `engine problems: ${d.problems.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join(" | ")
