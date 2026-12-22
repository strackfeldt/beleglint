#!/usr/bin/env node
// Copies the rule files and the latest conformance summary into ./public of the app that runs it.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const rules = dirname(fileURLToPath(import.meta.resolve("@beleglint/rules/manifest.json")))
const pub = join(process.cwd(), "public")
rmSync(join(pub, "rules"), { recursive: true, force: true })
mkdirSync(join(pub, "rules"), { recursive: true })
cpSync(join(rules, "manifest.json"), join(pub, "rules/manifest.json"))
cpSync(join(rules, "data"), join(pub, "rules/data"), { recursive: true })
const summary = join(here, "../../conformance/results/summary.json")
if (existsSync(summary)) cpSync(summary, join(pub, "conformance.json"))
else writeFileSync(join(pub, "conformance.json"), JSON.stringify({ matchRate: null }) + "\n")
console.log("public/rules and public/conformance.json updated")
