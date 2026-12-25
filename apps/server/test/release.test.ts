// The release script against a pretended GitHub and a pretended docker. The workflow also runs it
// against a real registry (test/release-dry-run.sh).
import { execFileSync, spawn } from "node:child_process"
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { once } from "node:events"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, it } from "vitest"
import { startGitHub, type GitHub } from "./helpers/github.ts"

let dir: string
let github: GitHub
const app = (name = "") => join(dir, "repo/apps/server", name)
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", ...args], { cwd: join(dir, "repo"), encoding: "utf8" }).trim()
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "beleglint-release-test-"))
  mkdirSync(app(), { recursive: true })
  mkdirSync(join(dir, "bin"))
  cpSync(fileURLToPath(new URL("../release.mjs", import.meta.url)), app("release.mjs"))
  git("init", "--quiet", "--initial-branch=main")
  writeFileSync(join(dir, "registry.json"), JSON.stringify({ builds: 0, code: [], tags: {}, fail: "" }))
  // Every build gives another image. `fail` is the command that fails.
  writeFileSync(
    join(dir, "bin/docker"),
    `#!${process.execPath}
    const fs = require("node:fs")
    const file = ${JSON.stringify(join(dir, "registry.json"))}
    const registry = JSON.parse(fs.readFileSync(file, "utf8"))
    const args = process.argv.slice(2)
    const end = (code, text) => { fs.writeFileSync(file, JSON.stringify(registry)); if (text) (code ? console.error : console.log)(text); process.exit(code) }
    const command = args[1] === "build" ? "build" : args[2] + " " + (args[2] === "create" ? args[4] : args[3]).split(":")[1]
    if (registry.fail === command) end(1, "ERROR: connection refused")
    if (command === "build") {
      registry.code.push(fs.readFileSync(args.at(-1) + "/apps/server/code.txt", "utf8"))
      const digest = "sha256:" + String(++registry.builds).padStart(64, "0")
      fs.writeFileSync(args[args.indexOf("--metadata-file") + 1], JSON.stringify({ "containerimage.digest": digest }))
    } else if (args[2] === "create") registry.tags[args[4].split(":")[1]] = args[5].split("@")[1]
    else { const digest = registry.tags[args[3].split(":")[1]]; digest ? end(0, digest) : end(1, "ERROR: " + args[3] + ": not found") }
    end(0)`,
  )
  chmodSync(join(dir, "bin/docker"), 0o755)
  github = await startGitHub()
})
afterEach(() => {
  github.close()
  rmSync(dir, { recursive: true })
})

const registry = () => JSON.parse(readFileSync(join(dir, "registry.json"), "utf8")) as { builds: number; code: string[]; tags: Record<string, string>; fail: string }
const failAt = (fail: string) => writeFileSync(join(dir, "registry.json"), JSON.stringify({ ...registry(), fail }))
const digest = (build: number) => `sha256:${String(build).padStart(64, "0")}`
/** Commit this version of the server, with this code. */
const commit = (version: string, { code = `code of ${version}`, changes = `- What is new in ${version}` } = {}) => {
  writeFileSync(app("package.json"), JSON.stringify({ version }))
  writeFileSync(app("CHANGELOG.md"), `# @beleglint/server\n\n## ${version}\n\n${changes}\n\n## 0.0.1\n\n- Old\n`)
  writeFileSync(app("code.txt"), code)
  git("add", "--all")
  git("commit", "--quiet", "--allow-empty", "--message", version)
  return git("rev-parse", "HEAD")
}
/** Run the release for the current commit. */
const run = async () => {
  const child = spawn(process.execPath, [app("release.mjs")], {
    env: { ...process.env, PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}`, IMAGE: "example.org/server", GITHUB_API_URL: github.url, GITHUB_REPOSITORY: "a/b", GH_TOKEN: "x" },
  })
  let output = ""
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => (output += text))
  const [code] = await once(child, "close")
  return { code, output }
}
const release = (version: string) => {
  commit(version)
  return run()
}
const published = () => github.releases.filter((r) => !r.draft).map((r) => r.tag_name)

it.skipIf(process.platform === "win32")("releases a version once", async () => {
  expect((await release("0.0.0")).code).toBe(0)
  expect(registry().builds).toBe(0)
  const introduced = commit("0.1.0")
  expect(await run()).toMatchObject({ code: 0 })
  expect(await release("0.1.0")).toMatchObject({ code: 0 })
  expect(registry()).toMatchObject({ builds: 1, tags: { "0.1.0": digest(1), latest: digest(1) } })
  expect(github.releases).toMatchObject([{ tag_name: "server-v0.1.0", draft: false, target_commitish: introduced, make_latest: "false", body: `- What is new in 0.1.0\n\nImage: \`example.org/server:0.1.0@${digest(1)}\`` }])
})

it.skipIf(process.platform === "win32")("continues with the same image, wherever it failed", async () => {
  for (const [i, step] of ["inspect", "create", "latest"].entries()) {
    const version = `0.${i + 1}.0`
    failAt(step === "latest" ? "create latest" : `${step} ${version}`)
    expect((await release(version)).code, step).toBe(1)
    expect(published()).not.toContain(`server-v${version}`)
    failAt("")
    expect((await release(version)).code, step).toBe(0)
    expect(registry()).toMatchObject({ builds: i + 1, tags: { [version]: digest(i + 1), latest: digest(i + 1) } })
    expect(published()).toContain(`server-v${version}`)
  }
})

it.skipIf(process.platform === "win32")("finishes an older version, and never moves latest back", async () => {
  await release("0.9.0")
  failAt("create 0.10.0")
  expect((await release("0.10.0")).code).toBe(1)
  failAt("")
  expect((await release("0.11.0")).code).toBe(0)
  expect(registry().tags).toEqual({ "0.9.0": digest(1), "0.10.0": digest(2), "0.11.0": digest(3), latest: digest(3) })
  expect(published()).toHaveLength(3)
})

it.skipIf(process.platform === "win32")("never gives a version to later code, and still completes it", async () => {
  await release("0.9.0")
  const introduced = commit("1.0.0", { code: "A" })
  github.fail = "POST"
  expect((await run()).code).toBe(1)
  github.fail = ""
  const later = commit("1.0.0", { code: "B" }) // the server changes, its version does not
  git("checkout", "--quiet", "-b", "feature")
  commit("1.0.0", { code: "C" })
  git("checkout", "--quiet", "main")
  git("merge", "--quiet", "--no-ff", "--message", "merge", "feature")
  expect((await run()).code).toBe(0)
  expect(registry().code).toEqual(["code of 0.9.0", "A", "A"])
  expect(github.releases.at(-1)).toMatchObject({ tag_name: "server-v1.0.0", draft: false, target_commitish: introduced })
  expect(git("worktree", "list").split("\n")).toHaveLength(1)
  // Running the failed workflow again, or the one after it, changes nothing.
  for (const at of [introduced, later]) {
    git("checkout", "--quiet", at)
    expect((await run()).code).toBe(0)
  }
  expect(registry().builds).toBe(3)
})

it.skipIf(process.platform === "win32")("releases nothing if it cannot see the whole history", async () => {
  commit("0.1.0")
  commit("0.1.0", { code: "later" })
  execFileSync("git", ["clone", "--quiet", "--depth", "1", `file://${join(dir, "repo")}`, join(dir, "shallow")])
  rmSync(join(dir, "repo"), { recursive: true })
  renameSync(join(dir, "shallow"), join(dir, "repo"))
  expect(await run()).toMatchObject({ code: 1, output: expect.stringContaining("fetch-depth: 0") })
  expect(registry().builds).toBe(0)
})

it.skipIf(process.platform === "win32")("takes the image from its own line only", async () => {
  await release("0.1.0")
  const others = [`- Image: \`example.org/server:0.1.0@${digest(1)}\``, `Image: \`example.org/server:0.1.0@${digest(1)}\``, `Image: \`example.org/other:0.2.0@${digest(1)}\``]
  commit("0.2.0", { changes: others.join("\n") })
  expect((await run()).code).toBe(0)
  expect(registry().tags).toEqual({ "0.1.0": digest(1), "0.2.0": digest(2), latest: digest(2) })
  // Someone added a line to the draft
  failAt("create 0.3.0")
  await release("0.3.0")
  failAt("")
  github.releases.at(-1)!.body += "\nThanks to everyone!"
  expect(await run()).toMatchObject({ code: 1, output: expect.stringContaining("Delete the draft to build the version again") })
  expect(registry().tags).not.toHaveProperty("0.3.0")
})

it.skipIf(process.platform === "win32")("says how to repair an edited draft whose image has its tag", async () => {
  github.fail = "PATCH"
  expect((await release("0.1.0")).code).toBe(1)
  github.fail = ""
  const draft = github.releases.at(-1)!
  draft.body += "\nThanks to everyone!"
  const { code, output } = await run()
  expect(code).toBe(1)
  // Deleted, it would be built again, and the new image would not get the tag.
  expect(output).not.toContain("Delete")
  draft.body += `\n\n${/^Image: .*$/m.exec(output)![0]}`
  expect((await run()).code).toBe(0)
  expect(published()).toEqual(["server-v0.1.0"])
  expect(registry()).toMatchObject({ builds: 1, tags: { "0.1.0": digest(1), latest: digest(1) } })
})

it.skipIf(process.platform === "win32")("changes no image that exists, and builds nothing if it cannot tell", async () => {
  await release("0.1.0")
  github.releases.length = 0 // someone deleted the release
  const again = await release("0.1.0")
  expect([again.code, again.output]).toEqual([1, expect.stringContaining("exists already and is another image")])
  expect(registry().tags["0.1.0"]).toBe(digest(1))
  const { builds } = registry()
  github.fail = "GET"
  expect((await release("0.2.0")).code).toBe(1)
  expect(registry().builds).toBe(builds)
})
