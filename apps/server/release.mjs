// Publishes the version of package.json as a container image and a GitHub release. Run by the publish
// job of .github/workflows/server.yml, which is off until the user switches it on.
//
// The order makes sure that a version is built once, whatever fails in between:
//   1. Build and push the image without a tag. Nobody sees it yet.
//   2. Create a draft of the release that holds the digest of the image.
//   3. Give that digest the tag of the version, and "latest" if no version is newer.
//   4. Publish the draft.
// The next run continues every draft with the image it names. It never changes a published release.
//
// The image is built from the commit that brought the version to the branch, not from the current one:
// if that commit could not be released, a later one with other code must not take its version.
import { execFile, execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

const { GITHUB_API_URL, GITHUB_REPOSITORY, GH_TOKEN, IMAGE } = process.env
for (const [name, value] of Object.entries({ GITHUB_API_URL, GITHUB_REPOSITORY, GH_TOKEN, IMAGE })) if (!value) throw new Error(`${name} is missing`)
const here = import.meta.dirname

const git = (...args) => execFileSync("git", args, { cwd: here, encoding: "utf8" }).trim()
const docker = async (...args) => (await promisify(execFile)("docker", args, { maxBuffer: 64 * 1024 * 1024 })).stdout.trim()

/** The digest behind a tag, or undefined if there is no such tag. Any other failure ends the run. */
const digestOf = async (tag) => {
  try {
    return await docker("buildx", "imagetools", "inspect", `${IMAGE}:${tag}`, "--format", "{{.Manifest.Digest}}")
  } catch (e) {
    if (/: not found\s*$/.test(e.stderr ?? "")) return undefined
    throw e
  }
}
const setTag = async (tag, digest) => {
  await docker("buildx", "imagetools", "create", "--tag", `${IMAGE}:${tag}`, `${IMAGE}@${digest}`)
  const now = await digestOf(tag)
  if (now !== digest) throw new Error(`${IMAGE}:${tag} is ${now} instead of ${digest}`)
}

const github = async (method, path, body) => {
  const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/releases${path}`, {
    method,
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${GH_TOKEN}`, "x-github-api-version": "2022-11-28" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} /releases${path}`)
  return response.json()
}

const parse = (version) => {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" is not a version like 1.2.3`)
  return version.split(".").map(Number)
}
const compare = (a, b) => {
  const [x, y] = [parse(a), parse(b)]
  const at = x.findIndex((n, i) => n !== y[i])
  return at < 0 ? 0 : x[at] - y[at]
}

/** The last line of the notes. Only this line counts: a changelog may name other images. */
const imageLine = (version, digest) => `Image: \`${IMAGE}:${version}@${digest}\``
const digestIn = (notes, version) => {
  const last = notes.trimEnd().split("\n").at(-1)
  const digest = /sha256:[0-9a-f]{64}/.exec(last)?.[0]
  return last === imageLine(version, digest) ? digest : undefined
}

/** Every release of the server, drafts included, oldest version first. */
const releases = async () => {
  const all = []
  for (let page = 1; ; page++) {
    const some = await github("GET", `?per_page=100&page=${page}`)
    all.push(...some)
    if (some.length < 100) break
  }
  return all
    .filter(({ tag_name }) => tag_name.startsWith("server-v"))
    .map(({ id, tag_name, draft, body }) => ({ id, version: tag_name.slice("server-v".length), draft, notes: body ?? "" }))
    .sort((a, b) => compare(a.version, b.version))
}

const versionAt = (commit) => JSON.parse(git("show", `${commit}:./package.json`)).version

/** The commit of this branch that changed the version to the current one. */
const introduced = (version) => {
  if (git("rev-parse", "--is-shallow-repository") !== "false") throw new Error("The whole history is needed to find the commit of a version (fetch-depth: 0).")
  let commit
  for (const candidate of git("rev-list", "--first-parent", "HEAD", "--", "package.json").split("\n")) {
    if (versionAt(candidate) !== version) break
    commit = candidate
  }
  if (!commit) throw new Error(`No commit has version ${version}`)
  return commit
}

const build = async (server) => {
  const metadata = join(mkdtempSync(join(tmpdir(), "beleglint-release-")), "metadata.json")
  await docker("buildx", "build", "--platform", "linux/amd64,linux/arm64", "--output", `type=image,name=${IMAGE},push-by-digest=true,push=true`, "--metadata-file", metadata, "--file", join(server, "Dockerfile"), join(server, "../.."))
  const digest = JSON.parse(readFileSync(metadata, "utf8"))["containerimage.digest"]
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) throw new Error("the build returned no digest")
  return digest
}

/** The changes of the newest version, which is the first section of the changelog. */
const changes = (server) => readFileSync(join(server, "CHANGELOG.md"), "utf8").split(/^## .*$/m)[1]?.trim() ?? ""

const version = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).version
parse(version)
let all = await releases()
// 0.0.0: the first version is still waiting in the "Version packages" PR.
if (version !== "0.0.0" && !all.some((r) => r.version === version)) {
  const commit = introduced(version)
  const checkout = join(mkdtempSync(join(tmpdir(), "beleglint-release-")), "repo")
  git("worktree", "add", "--quiet", "--detach", checkout, commit)
  const server = join(checkout, "apps/server")
  const notes = changes(server)
  const digest = await build(server).finally(() => git("worktree", "remove", "--force", checkout))
  console.log(`${version}: built ${digest} from ${commit}`)
  await github("POST", "", {
    tag_name: `server-v${version}`,
    target_commitish: commit,
    name: `beleglint server ${version}`,
    body: `${notes}\n\n${imageLine(version, digest)}`,
    draft: true,
    make_latest: "false",
  })
  all = await releases()
  if (!all.some((r) => r.version === version)) throw new Error("GitHub does not list the new draft yet. Run this again.")
}

const newest = all.at(-1)?.version
for (const release of all.filter((r) => r.draft)) {
  const digest = digestIn(release.notes, release.version)
  const existing = await digestOf(release.version)
  if (!digest) {
    // A new build would be another image, which cannot have a tag that exists.
    const repair = existing ? `End it with this line again:\n${imageLine(release.version, existing)}` : "Delete the draft to build the version again."
    throw new Error(`The last line of the draft of ${release.version} does not name its image. ${repair}`)
  }
  if (existing === undefined) await setTag(release.version, digest)
  else if (existing !== digest) throw new Error(`${IMAGE}:${release.version} exists already and is another image (${existing}). It was not changed.`)
  if (release.version === newest) await setTag("latest", digest)
  await github("PATCH", `/${release.id}`, { draft: false, make_latest: "false" })
  console.log(`${release.version}: published ${digest}${release.version === newest ? ", also as latest" : ""}`)
}
