// node scripts/release-exists.mjs <tag>
// Prints "true" if GitHub has a release for the tag, and "false" if GitHub says that it has none. Any
// other answer, such as a network or permission error, fails: it must not start a release.
import { spawnSync } from "node:child_process"

const tag = process.argv[2]
if (!tag) throw new Error("Usage: release-exists.mjs <tag>")
const { status, stderr, error } = spawnSync("gh", ["release", "view", tag, "--json", "tagName"], { encoding: "utf8" })
if (status === 0) console.log("true")
else if (status === 1 && stderr.trim() === "release not found") console.log("false")
else {
  console.error(`Could not find out whether ${tag} is released, so nothing is released. gh said: ${error?.message ?? (stderr.trim() || `exit code ${status}`)}`)
  process.exitCode = 1
}
