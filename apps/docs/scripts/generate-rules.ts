// Builds src/generated/rules.json for the rule reference from the rule files beleglint runs, with the
// compiler beleglint uses, so the reference cannot drift from what the validator checks.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Severity, Syntax } from "beleglint"
import { compileRuleSet, decodeManifest, filesOf } from "../../../packages/core/src/internals.ts"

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
}
export interface RuleData {
  syncedAt: string
  rules: Array<Rule>
}

const root = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
const manifest = decodeManifest(JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")))
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()
const add = <T>(list: Array<T>, item: T) => void (list.includes(item) || list.push(item))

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
