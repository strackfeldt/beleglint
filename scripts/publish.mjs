// node scripts/publish.mjs [--check]
// Publish the public packages that are not on npm yet. pnpm packs (rewrites workspace:*
// versions), npm publishes (npm ≥ 11.5.1 does the trusted-publishing OIDC exchange and adds
// provenance; no token needed). For each one it creates the git tag and prints "New tag:
// name@version", which tells changesets/action to push that tag and create the GitHub release.
// --check only prints "true" if there is something to publish, else "false". Not while changesets are waiting: the
// code then has changes that its version and changelog do not name.
import { execFileSync, spawnSync } from "node:child_process"
import { readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"

const PACKAGES = ["packages/rules", "packages/core"] // dependencies first
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim()

/** Only E404 means that a package or version is not on npm. Any other failure, such as a network error, ends the run. */
const isPublished = (name, version, cwd) => {
  const { status, stdout, stderr, error } = spawnSync("npm", ["view", `${name}@${version}`, "version", "--json"], { cwd, encoding: "utf8" })
  let answer
  try {
    answer = JSON.parse(stdout)
  } catch {
    // reported below
  }
  if (status === 0 && answer === version) return true
  if (status !== 0 && answer?.error?.code === "E404") return false
  throw new Error(`Could not find out whether ${name}@${version} is on npm, so nothing is published. npm said: ${error?.message ?? (`${stdout}${stderr}`.trim() || `exit code ${status}`)}`)
}

// Look all of them up first, so that a failure cannot leave only some of them published.
const packages = PACKAGES.map((dir) => {
  const { name, version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
  return { dir, name, version, published: isPublished(name, version, dir) }
})

if (process.argv.includes("--check")) {
  const isWaiting = readdirSync(".changeset").some((file) => file.endsWith(".md") && file !== "README.md")
  console.log(!isWaiting && packages.some(({ published }) => !published))
  process.exit()
}

for (const { dir, name, version, published } of packages) {
  if (published) {
    console.log(`skip ${name}@${version} (already published)`)
    continue
  }
  const tgz = run("pnpm", ["pack", "--pack-destination", "."], dir).split("\n").pop()
  try {
    run("npm", ["publish", tgz, "--access", "public", "--provenance"], dir)
  } finally {
    rmSync(join(dir, tgz.split("/").pop()), { force: true })
  }
  run("git", ["tag", `${name}@${version}`])
  console.log(`New tag: ${name}@${version}`)
}
