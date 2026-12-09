import type { Interface } from "./rule-files.ts"
import { fromRulesPackage } from "./rule-files-node.ts"

export const defaultRuleFiles = (): Interface => fromRulesPackage()
