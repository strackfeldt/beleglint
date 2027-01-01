// Shows the rules that official releases have changed since someone last read their pages, and notes that they were read.
//
//   node --conditions=source scripts/review-rules.ts                 what has changed, with the texts to compare
//   node --conditions=source scripts/review-rules.ts --done BR-01 …  the texts of these rules are right again
//   node --conditions=source scripts/review-rules.ts --done all
//
// Run `pnpm run generate` first. check-rules.ts fails until nothing is left.
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ruleHelp } from "../src/lib/rule-texts.ts"
import { officialPage } from "../src/lib/peppol.ts"
import { isSyntaxRule, syntaxHelp } from "../src/lib/syntax-help.ts"
import type { Rule, RuleData } from "./generate-rules.ts"

const file = join(import.meta.dirname, "reviewed-rules.json")
const generated = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, "../src/generated", name), "utf8")) as unknown
const current = generated("fingerprints.json") as Record<string, string>
const reviewed = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>

/** Rules that are new, or that say something else than when their page was last read. */
export const unreviewed = Object.keys(current).filter((id) => current[id] !== reviewed[id])
/** Rules that are gone. */
export const gone = Object.keys(reviewed).filter((id) => !(id in current))

/** The text of a syntax rule. A new kind of rule has none yet, and must not keep the rest from being shown. */
const explained = (r: Rule) => {
  if (!isSyntaxRule(r)) return undefined
  try {
    return syntaxHelp(r)
  } catch {
    return undefined
  }
}

if (import.meta.main) {
  const [flag, ...ids] = process.argv.slice(2)
  if (flag === "--done") {
    const done = ids.includes("all") ? unreviewed : ids
    const unknown = done.filter((id) => !(id in current))
    if (unknown.length || !ids.length) throw new Error(`--done needs rule IDs or all${unknown.length ? `; there is no ${unknown.join(", ")}` : ""}`)
    // In the order of the rules, without those that are gone.
    const entries = Object.keys(current).flatMap((id) => (done.includes(id) ? [[id, current[id]!]] : id in reviewed ? [[id, reviewed[id]!]] : []))
    writeFileSync(file, `{\n${entries.map(([id, print]) => `  ${JSON.stringify(id)}: ${JSON.stringify(print)}`).join(",\n")}\n}\n`)
    console.log(`${done.length} rules reviewed`)
  } else {
    const { rules } = generated("rules.json") as RuleData
    for (const r of rules.filter((r) => unreviewed.includes(r.id))) {
      const help = ruleHelp[r.id] ?? explained(r)
      console.log(`\n${r.id in reviewed ? "CHANGED" : "NEW"} ${r.id} (${r.severities.map((s) => s.severity).join(", ")})`)
      for (const m of r.messages) console.log(`  Official: ${m}`)
      if (officialPage(r.id)) console.log(`  Peppol: ${officialPage(r.id)}`)
      for (const i of r.implementations) console.log(`  ${i.ruleSets.join(", ")}\n    ${i.kind} on ${i.context}\n    ${i.test}`)
      console.log(help ? `  Our text: ${help.why.en} ${help.fix.en}\n  Unser Text: ${help.why.de} ${help.fix.de}` : "  No text yet")
    }
    console.log(`\n${unreviewed.length} rules to review${gone.length ? `, ${gone.length} gone: ${gone.join(", ")}` : ""}`)
  }
}
