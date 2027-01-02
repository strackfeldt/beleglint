// Writes what the Worker serves or loads to ./public: the rules, and the description of the API.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describeApi } from "./openapi.ts"

const target = join(import.meta.dirname, "../public")
rmSync(target, { recursive: true, force: true })
mkdirSync(target)
const rules = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
cpSync(join(rules, "manifest.json"), join(target, "rules/manifest.json"))
cpSync(join(rules, "data"), join(target, "rules/data"), { recursive: true })

writeFileSync(join(target, "openapi.json"), JSON.stringify(describeApi(".")))
