// Writes the description of the hosted API to public/openapi.json, where agents look for it first. The API has the same at
// https://api.beleglint.com/openapi.json, with an address relative to its own.
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { describeApi } from "../../api/scripts/openapi.ts"

writeFileSync(join(import.meta.dirname, "../public/openapi.json"), JSON.stringify(describeApi("https://api.beleglint.com")))
console.log("public/openapi.json updated")
