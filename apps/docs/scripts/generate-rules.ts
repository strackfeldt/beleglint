// Builds src/generated/rules.json for the rule reference from the rule files beleglint runs, with the
// compiler beleglint uses, so the reference cannot drift from what the validator checks. The examples of the rule
// pages go into src/generated/examples.json.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Severity, Syntax } from "beleglint"
import { compileRuleSet, decodeManifest, filesOf } from "../../../packages/core/src/internals.ts"
import { buildExample, examples, schemaExamples } from "./rule-examples.ts"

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
const manifest = decodeManifest(JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")))
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()
const add = <T>(list: Array<T>, item: T) => void (list.includes(item) || list.push(item))

/** The code list of a ZUGFeRD test: `document('….xml')/codedb/cl[@id=2]/enumeration[…]`. */
const codesOf = (test: string, files: ReadonlyMap<string, Uint8Array>): Rule["codes"] => {
  const [, file, id] = /document\('([^']+)'\)\/codedb\/cl\[@id=(\d+)\]/.exec(test) ?? []
  if (!file) return undefined
  const path = [...files.keys()].find((name) => name.endsWith(`/${file}`))
  const list = new RegExp(`<cl id="${id}">([^]*?)</cl>`).exec(new TextDecoder().decode(files.get(path ?? "")))?.[1]
  const values = [...(list ?? "").matchAll(/value="([^"]*)"/g)].map((m) => m[1]!)
  if (!values.length) throw new Error(`no code list ${id} in ${file}`)
  return { count: values.length, ...(values.length <= 13 ? { values } : {}) }
}

const rules = new Map<string, Rule>()
for (const rs of manifest.ruleSets) {
  const key = `${rs.id}@${rs.version}`
  const files = new Map(filesOf(rs).map((path) => [path, new Uint8Array(readFileSync(join(root, "data", path)))]))
  for (const step of compileRuleSet(rs, files).steps) {
    if (step.kind !== "schematron") continue
    for (const pattern of step.schema.patterns)
      for (const { context, asserts } of pattern.rules)
        for (const a of asserts) {
          const id = a.id
          const rule = rules.get(id) ?? { id, messages: [], severities: [], implementations: [] }
          rules.set(id, rule)
          const codes = codesOf(a.test, files)
          if (codes) rule.codes = codes

          const text = oneLine(a.message.map((part) => (part.kind === "text" ? part.text : "…")).join(""))
          // The ID is repeated in most messages, as "[BR-01]-An Invoice shall …".
          add(rule.messages, text.replace(/^\[[^\]]+\]\s*-?\s*/, ""))

          const severity = rs.severityOverrides[id] ?? (a.flag === "fatal" ? "error" : a.flag)
          let s = rule.severities.find((x) => x.severity === severity)
          if (!s) rule.severities.push((s = { severity, ruleSets: [] }))
          add(s.ruleSets, key)

          const same = { context: oneLine(context), test: oneLine(a.test), kind: a.kind }
          let impl = rule.implementations.find((x) => x.context === same.context && x.test === same.test && x.kind === same.kind)
          if (!impl) rule.implementations.push((impl = { syntaxes: [], ...same, ruleSets: [] }))
          add(impl.syntaxes, rs.syntax)
          add(impl.ruleSets, key)
        }
  }
}

const data: RuleData = {
  syncedAt: manifest.syncedAt,
  rules: [...rules.values()].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true })),
}
const out = join(import.meta.dirname, "../src/generated")
mkdirSync(out, { recursive: true })
writeFileSync(join(out, "rules.json"), JSON.stringify(data))
console.log(`src/generated/rules.json: ${data.rules.length} rules`)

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
