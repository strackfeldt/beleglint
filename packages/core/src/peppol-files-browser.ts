// Everywhere but in Node there are no directories to read from.
import { publicError } from "./public-errors.ts"
import type { CustomRuleSet } from "./types.ts"

export const readPeppolRules = async (path: string): Promise<CustomRuleSet[]> => {
  throw publicError("RuleFileError", "readPeppolRules needs Node.js. Elsewhere, pass the content of the files to peppolRules", { path })
}
