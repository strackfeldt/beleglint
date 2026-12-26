// The rule files of this repository. The build replaces this module with its result
// (scripts/inline-shipped.ts), so only the tests and tools that run from source read the files.
import { readFileSync } from "node:fs"
import { checksumAt, matchKey, stepKey, syntaxKey } from "./checksum.ts"
import { readManifest } from "./manifest.ts"

const rules = new URL("../../rules/", import.meta.url)
const { ruleSets } = readManifest(JSON.parse(readFileSync(new URL("manifest.json", rules), "utf8")))!
const paths = new Set(ruleSets.flatMap((r) => r.steps.flatMap((s) => (s.kind === "xsd" ? [s.schema, ...s.files] : [s.file, ...s.includes]))))

/** `checksumAt` of every file, and of every step, `match` and `match` with its syntax as in shipped.ts. */
export const SHIPPED: ReadonlySet<number> = new Set([
  ...[...paths].map((p) => checksumAt(p, readFileSync(new URL(`data/${p}`, rules)))),
  ...ruleSets.map((r) => checksumAt("match", new TextEncoder().encode(matchKey(r.match)))),
  ...ruleSets.map((r) => checksumAt("syntax", new TextEncoder().encode(syntaxKey(r)))),
  ...ruleSets.flatMap((r) => r.steps.map((s) => checksumAt("step", new TextEncoder().encode(stepKey(s))))),
])
