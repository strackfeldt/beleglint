// Builds src/generated/rules.json for the rule reference from the rule files beleglint runs, with the
// compiler beleglint uses, so the reference cannot drift from what the validator checks. The examples of the rule
// pages go into src/generated/examples.json.
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Severity, Syntax } from "beleglint"
import { Model, compileRuleSet, filesOf } from "beleglint/effect"
import { buildExample, examples, schemaExamples } from "./rule-examples.ts"
import { checksOf, definitionsIn, dependenciesOf } from "./rule-source.ts"

export interface Implementation {
  syntaxes: Array<Syntax>
  /** The elements the rule looks at. */
  context: string
  test: string
  /** `assert` fires when the test is false, `report` when it is true. */
  kind: "assert" | "report"
  ruleSets: Array<string>
}
export interface Rule {
  id: string
  messages: Array<string>
  /** Final severity, after the overrides of the KoSIT configuration. */
  severities: Array<{ severity: Severity; ruleSets: Array<string> }>
  implementations: Array<Implementation>
  /** The codes a ZUGFeRD rule allows. Of a long list only the length is kept. */
  codes?: { count: number; values?: Array<string> }
}
/** The part of an invoice around a mistake, and the same part without it. */
export interface RuleExample {
  wrong: string
  right: string
}
export interface RuleData {
  syncedAt: string
  rules: Array<Rule>
}

const root = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
const manifest = Model.decodeManifest(JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")))
const add = <T>(list: Array<T>, item: T) => void (list.includes(item) || list.push(item))

/** The code list of a ZUGFeRD test: `document('….xml')/codedb/cl[@id=2]/enumeration[…]`. */
const codesOf = (test: string, files: ReadonlyMap<string, Uint8Array>) => {
  const [, file, id] = /document\('([^']+)'\)\/codedb\/cl\[@id=(\d+)\]/.exec(test) ?? []
  if (!file) return undefined
  const path = [...files.keys()].find((name) => name.endsWith(`/${file}`))
  const list = new RegExp(`<cl id="${id}">([^]*?)</cl>`).exec(new TextDecoder().decode(files.get(path ?? "")))?.[1]
  const values = [...(list ?? "").matchAll(/value="([^"]*)"/g)].map((m) => m[1]!)
  if (!values.length) throw new Error(`no code list ${id} in ${file}`)
  return values
}

const rules = new Map<string, Rule>()
/** What the tests of a rule use from elsewhere in its file, and the codes that it allows. */
const details = new Map<string, Set<string>>()
for (const rs of manifest.ruleSets) {
  const key = `${rs.id}@${rs.version}`
  const files = new Map(filesOf(rs).map((path) => [path, new Uint8Array(readFileSync(join(root, "data", path)))]))
  compileRuleSet(rs, files).steps.forEach((step, n) => {
    const source = rs.steps[n]!
    if (step.kind !== "schematron" || source.kind !== "schematron") return
    const definitions = definitionsIn([source.file, ...source.includes].map((path) => new TextDecoder().decode(files.get(path))))
    for (const { id, flag, kind, context, test, message } of checksOf(step.schema)) {
      const rule = rules.get(id) ?? { id, messages: [], severities: [], implementations: [] }
      rules.set(id, rule)
      const found = details.get(id) ?? new Set()
      details.set(id, found)
      for (const definition of dependenciesOf(`${context} ${test}`, definitions)) found.add(definition)
      const list = codesOf(test, files)
      if (list) {
        rule.codes = { count: list.length, ...(list.length <= 13 ? { values: list } : {}) }
        found.add(list.join(" "))
      }

      add(rule.messages, message)

      const severity = rs.severityOverrides[id] ?? flag
      let s = rule.severities.find((x) => x.severity === severity)
      if (!s) rule.severities.push((s = { severity, ruleSets: [] }))
      add(s.ruleSets, key)

      let impl = rule.implementations.find((x) => x.context === context && x.test === test && x.kind === kind)
      if (!impl) rule.implementations.push((impl = { syntaxes: [], context, test, kind, ruleSets: [] }))
      add(impl.syntaxes, rs.syntax)
      add(impl.ruleSets, key)
    }
  })
}

const data: RuleData = {
  syncedAt: manifest.syncedAt,
  rules: [...rules.values()].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true })),
}
const out = join(import.meta.dirname, "../src/generated")
mkdirSync(out, { recursive: true })
writeFileSync(join(out, "rules.json"), JSON.stringify(data))
console.log(`src/generated/rules.json: ${data.rules.length} rules`)

// A fingerprint of everything that a page explains. It does not depend on the versions, so a new release that leaves a
// rule as it was changes nothing. check-rules.ts compares it with the one from the last time someone read the texts.
const fingerprints = data.rules.map(({ id, messages, severities, implementations }) => {
  const facts = [messages, severities.map((s) => s.severity), implementations.flatMap((i) => i.syntaxes.map((s) => [s, i.kind, i.context, i.test].join(" "))), [...details.get(id)!]]
  return [id, createHash("sha256").update(JSON.stringify(facts.map((list) => [...new Set(list)].sort()))).digest("hex").slice(0, 10)]
})
writeFileSync(join(out, "fingerprints.json"), JSON.stringify(Object.fromEntries(fingerprints)))

const excerptOf = (example: Parameters<typeof buildExample>[0]): RuleExample => {
  const { wrong, right } = buildExample(example)
  return { wrong, right }
}
const excerpts = Object.fromEntries(
  Object.entries(examples).map(([id, example]): [string, RuleExample] => {
    if (!rules.has(id)) throw new Error(`example for ${id}, which is no rule`)
    return [id, excerptOf(example)]
  }),
)
writeFileSync(join(out, "examples.json"), JSON.stringify(excerpts))
console.log(`src/generated/examples.json: ${Object.keys(excerpts).length} examples`)

writeFileSync(join(out, "schema-examples.json"), JSON.stringify(Object.fromEntries(Object.entries(schemaExamples).map(([id, list]) => [id, list.map(excerptOf)]))))
