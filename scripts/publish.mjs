// Publish the public packages that are not on npm yet. pnpm packs (rewrites workspace:*
// versions), npm publishes (npm ≥ 11.5.1 does the trusted-publishing OIDC exchange and adds
// provenance; no token needed). For each one it creates the git tag and prints "New tag:
// name@version", which tells changesets/action to push that tag and create the GitHub release.
import { execFileSync } from "node:child_process"
import { readFileSync, rmSync } from "node:fs"
import { join } from "node:path"

const PACKAGES = ["packages/rules", "packages/core"] // dependencies first
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim()

for (const dir of PACKAGES) {
  const { name, version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
  let published = ""
  try {
    published = run("npm", ["view", `${name}@${version}`, "version"], dir)
  } catch {
    // E404: package or version not on npm
  }
  if (published === version) {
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
