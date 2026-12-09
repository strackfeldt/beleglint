import { Effect } from "effect"
import { RuleFileError } from "./errors.ts"
import type { Interface } from "./rule-files.ts"

const missing = new RuleFileError({
  message: "No rule files configured. Outside Node, pass rules: RuleFiles.fromUrl('<url where @beleglint/rules is served>').",
  path: "manifest.json",
})

export const defaultRuleFiles = (): Interface => ({ manifest: Effect.fail(missing), file: () => Effect.fail(missing) })
