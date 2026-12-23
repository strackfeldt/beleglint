// Everywhere else there is no package directory to read from, so the caller has to say where the rules are.
import type { RuleSource } from "./rule-source.ts"

const missing = async (): Promise<never> => {
  throw new Error("No rule files configured. Outside Node.js, pass `rules`, e.g. rulesFromUrl('<URL where @beleglint/rules is served>').")
}

export const defaultImage = undefined

export const defaultRuleSource = (): RuleSource => ({ manifest: missing, file: missing })
