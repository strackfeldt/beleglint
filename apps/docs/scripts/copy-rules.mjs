// Copies the rule files into public/rules, from where the checker on the home page loads them.
import { cpSync, mkdirSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const rules = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
const pub = join(import.meta.dirname, "../public")
rmSync(join(pub, "rules"), { recursive: true, force: true })
mkdirSync(join(pub, "rules"), { recursive: true })
cpSync(join(rules, "manifest.json"), join(pub, "rules/manifest.json"))
cpSync(join(rules, "data"), join(pub, "rules/data"), { recursive: true })
console.log("public/rules updated")
