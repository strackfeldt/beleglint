// Rule sets that go on where an official one ends. Their first step stands for all steps of the official
// one, so they need no copy of its files. For now only peppol-rules.ts uses this; it is not documented.
// It is a step like any other so that nothing gets lost if a rule set is copied, for example into a
// worker, and so that whoever does not know it finds no such file instead of leaving out the rules.
import type { RuleSet, Step } from "./types.ts"

const PREFIX = "rule-set:"

/** `version` is that of the rules, like "1.3.16"; without it, or if beleglint no longer has it, the newest is used. */
export const officialSteps = (id: string, version?: string): Step => ({ kind: "xsd", name: id, schema: `${PREFIX}${id}${version ? `@${version}` : ""}`, files: [] })

/** The rule set with the official steps in place, or the same one if it refers to none. */
export const withOfficialSteps = (rs: RuleSet, official: ReadonlyArray<RuleSet>): RuleSet => {
  if (!rs.steps.some((s) => s.kind === "xsd" && s.schema.startsWith(PREFIX))) return rs
  return {
    ...rs,
    steps: rs.steps.flatMap((step) => {
      if (step.kind !== "xsd" || !step.schema.startsWith(PREFIX)) return [step]
      const [id, version] = step.schema.slice(PREFIX.length).split("@")
      const newest = official.filter((r) => r.id === id).sort((a, b) => (a.releasedAt < b.releasedAt ? 1 : -1))
      // Without one, the step stays, and there is no such file.
      return (newest.find((r) => r.version.split("+")[0] === version) ?? newest[0])?.steps ?? [step]
    }),
  }
}
