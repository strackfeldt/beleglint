// Node, Bun, Deno: read the installed @beleglint/rules package.
import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { fromReader, type RuleSource } from "./rule-source.ts"

export const defaultRuleSource = (): RuleSource => {
  const dir = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
  return fromReader(async (path) => new Uint8Array(await readFile(join(dir, path))))
}
