// The release script against a pretended GitHub and a pretended docker. The workflow also runs it
// against a real registry (test/release-dry-run.sh).
import { spawn } from "node:child_process"
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { once } from "node:events"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, expect, it } from "vitest"
import { startGitHub, type GitHub } from "./helpers/github.ts"

let dir: string
let github: GitHub
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "beleglint-release-test-"))
  mkdirSync(join(dir, "app"))
  mkdirSync(join(dir, "bin"))
  cpSync(fileURLToPath(new URL("../release.mjs", import.meta.url)), join(dir, "app/release.mjs"))
  writeFileSync(join(dir, "registry.json"), JSON.stringify({ builds: 0, tags: {}, fail: "" }))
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

const registry = () => JSON.parse(readFileSync(join(dir, "registry.json"), "utf8")) as { builds: number; tags: Record<string, string>; fail: string }
const failAt = (fail: string) => writeFileSync(join(dir, "registry.json"), JSON.stringify({ ...registry(), fail }))
const digest = (build: number) => `sha256:${String(build).padStart(64, "0")}`
const release = async (version: string) => {
  writeFileSync(join(dir, "app/package.json"), JSON.stringify({ version }))
  writeFileSync(join(dir, "app/CHANGELOG.md"), `# @beleglint/server\n\n## ${version}\n\n- What is new in ${version}\n\n## 0.0.1\n\n- Old\n`)
  const child = spawn(process.execPath, [join(dir, "app/release.mjs")], {
    env: { ...process.env, PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}`, IMAGE: "example.org/server", GITHUB_API_URL: github.url, GITHUB_REPOSITORY: "a/b", GITHUB_SHA: `commit-of-${version}`, GH_TOKEN: "x" },
  })
  let output = ""
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => (output += text))
  const [code] = await once(child, "close")
  return { code, output }
}
const published = () => github.releases.filter((r) => !r.draft).map((r) => r.tag_name)

it.skipIf(process.platform === "win32")("releases a version once", async () => {
  expect((await release("0.0.0")).code).toBe(0)
  expect(registry().builds).toBe(0)
  for (let i = 0; i < 2; i++) expect(await release("0.1.0")).toMatchObject({ code: 0 })
  expect(registry()).toMatchObject({ builds: 1, tags: { "0.1.0": digest(1), latest: digest(1) } })
  expect(github.releases).toMatchObject([{ tag_name: "server-v0.1.0", draft: false, target_commitish: "commit-of-0.1.0", make_latest: "false", body: `- What is new in 0.1.0\n\nImage: \`example.org/server:0.1.0@${digest(1)}\`` }])
})

it.skipIf(process.platform === "win32")("continues with the same image, wherever it failed", async () => {
  for (const [i, step] of ["inspect", "create", "latest", "publish"].entries()) {
    const version = `0.${i + 1}.0`
    if (step === "publish") github.fail = "PATCH"
    else failAt(step === "latest" ? "create latest" : `${step} ${version}`)
    expect((await release(version)).code, step).toBe(1)
    expect(published()).not.toContain(`server-v${version}`)
    github.fail = ""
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
  // The workflow of an old commit is run again
  expect((await release("0.10.1")).code).toBe(0)
  expect(registry().tags).toMatchObject({ "0.10.1": digest(4), latest: digest(3) })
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
