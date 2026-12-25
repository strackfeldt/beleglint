// node scripts/release-exists.mjs <tag>
// Prints "true" if GitHub has a release for the tag, and "false" if GitHub says that it has none. Any
// other answer, such as a network or permission error, fails: it must not start a release.
// `gh release view` is no help here: it can also say "release not found" when GitHub is unavailable.
import { spawnSync } from "node:child_process"

const tag = process.argv[2]
if (!tag) throw new Error("Usage: release-exists.mjs <tag>")
const query = "query($owner: String!, $name: String!, $tag: String!) { repository(owner: $owner, name: $name) { release(tagName: $tag) { tagName } } }"
// gh fills in {owner} and {repo}.
const args = ["api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-f", `tag=${tag}`, "-f", `query=${query}`]
const { status, stdout, stderr, error } = spawnSync("gh", args, { encoding: "utf8" })

/** The release, null if GitHub says that there is none, or undefined without a clear answer. */
const answer = () => {
  if (status !== 0) return undefined
  try {
    const { data, errors } = JSON.parse(stdout)
    return errors ? undefined : data.repository.release
  } catch {
    return undefined
  }
}
const release = answer()
if (release === null) console.log("false")
else if (release?.tagName === tag) console.log("true")
else {
  const said = error?.message ?? ([stderr, stdout].map((text) => text?.trim()).filter(Boolean).join("\n") || `exit code ${status}`)
  console.error(`Could not find out whether ${tag} is released, so nothing is released. gh said: ${said}`)
  process.exitCode = 1
}
