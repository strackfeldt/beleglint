// Runs both scripts like a user. Uses the built package, so run `pnpm --filter beleglint build` first.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const root = join(import.meta.dirname, "..")
const run = (script, folder) => execFileSync(process.execPath, [join(root, "src", script), folder], { encoding: "utf8" })
const folder = mkdtempSync(join(tmpdir(), "beleglint-example-"))
try {
  assert.match(run("create.ts", folder), /RE-2026-0042\.pdf: 1356\.60 EUR due/)
  copyFileSync(join(root, "../../apps/docs/public/samples/broken.xml"), join(folder, "broken.xml"))
  writeFileSync(join(folder, "letter.pdf"), "%PDF-1.7\n")

  const output = run("check.ts", folder)
  assert.match(output, /RE-2026-0042\.pdf: valid\n  RE-2026-0042 from Muster GmbH, 1356\.60 EUR, due 2027-01-05/)
  assert.match(output, /broken\.xml: invalid\n  error BR-/)
  assert.match(output, /letter\.pdf: cannot be checked\. /)
  console.log("ok create and check")
} finally {
  rmSync(folder, { recursive: true, force: true })
}
