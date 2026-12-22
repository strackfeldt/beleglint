// Copy the rule files to public/rules, where Workers static assets serves them.
import { cpSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const rules = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
const target = join(import.meta.dirname, "../public/rules")
rmSync(target, { recursive: true, force: true })
cpSync(join(rules, "manifest.json"), join(target, "manifest.json"))
cpSync(join(rules, "data"), join(target, "data"), { recursive: true })
