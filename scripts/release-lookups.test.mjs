// Nothing may be released because a lookup failed, or without tests. The scripts run with stand-ins for gh, npm, pnpm and git,
// which print what the real commands print. Run: node --test scripts/release-lookups.test.mjs
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { afterEach, beforeEach, test } from "node:test"
import { fileURLToPath } from "node:url"

let dir
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "beleglint-lookups-"))
  mkdirSync(join(dir, "bin"))
})
afterEach(() => rmSync(dir, { recursive: true }))

/** A command that notes its arguments in calls.txt and then runs this code. */
const standIn = (name, code) => {
  const file = join(dir, "bin", name)
  writeFileSync(
    file,
    `#!${process.execPath}
    const args = process.argv.slice(2)
    require("node:fs").appendFileSync(${JSON.stringify(join(dir, "calls.txt"))}, [${JSON.stringify(name)}, ...args].join(" ") + "\\n")
    const end = (code, out = "", err = "") => { process.stdout.write(out); process.stderr.write(err); process.exitCode = code }
    ${code}`,
  )
  chmodSync(file, 0o755)
}
const calls = () => (existsSync(join(dir, "calls.txt")) ? readFileSync(join(dir, "calls.txt"), "utf8").trim().split("\n") : [])
const run = (script, ...args) =>
  spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}` } })

const answered = (release) => JSON.stringify({ data: { repository: { release } } })

test("GitHub release: found", () => {
  standIn("gh", `end(0, ${JSON.stringify(answered({ tagName: "desktop-v1.0.0" }))})`)
  const { status, stdout } = run("./release-exists.mjs", "desktop-v1.0.0")
  assert.deepEqual([status, stdout], [0, "true\n"])
  assert.equal(calls().length, 1)
  assert.match(calls()[0], /^gh api graphql -F owner=\{owner\} -F name=\{repo\} -f tag=desktop-v1\.0\.0 -f query=query/)
})

test("GitHub release: not found", () => {
  standIn("gh", `end(0, ${JSON.stringify(answered(null))})`)
  const { status, stdout } = run("./release-exists.mjs", "desktop-v1.0.0")
  assert.deepEqual([status, stdout], [0, "false\n"])
})

test("GitHub release: any other answer", () => {
  const unresolved = "Could not resolve to a Repository with the name 'a/b'."
  const answers = [
    [1, "", 'Post "https://api.github.com/graphql": dial tcp: connect: connection refused\n'],
    [1, '{"message":"Bad credentials","status":"401"}', "gh: Bad credentials (HTTP 401)\n"],
    [1, "", "gh: HTTP 503\n"],
    [4, "", "To use GitHub CLI in a GitHub Actions workflow, set the GH_TOKEN environment variable.\n"],
    [1, JSON.stringify({ data: { repository: null }, errors: [{ type: "NOT_FOUND", message: unresolved }] }), `gh: ${unresolved}\n`],
    // Never "not released" because of the release alone: the query has to succeed, without errors.
    [1, answered(null), ""],
    [1, "", "release not found\n"],
    [0, JSON.stringify({ data: { repository: { release: null } }, errors: [{ message: "Something went wrong" }] }), ""],
    [0, '{"data":{"repository":null}}', ""],
    [0, '{"data":{"repository":{}}}', ""],
    [0, answered({ tagName: "desktop-v2.0.0" }), ""],
    [0, "<html>", ""],
    [0, "", ""],
    [1, "", ""],
  ]
  for (const answer of answers) {
    standIn("gh", `end(...${JSON.stringify(answer)})`)
    const { status, stdout, stderr } = run("./release-exists.mjs", "desktop-v1.0.0")
    assert.deepEqual([status, stdout], [1, ""], JSON.stringify(answer))
    assert.match(stderr, /^Could not find out whether desktop-v1\.0\.0 is released, so nothing is released\. gh said: ./)
    for (const said of answer.slice(1)) assert.ok(stderr.includes(said.trim()))
  }
})

/** Both packages in version 1.0.0; `answers` has what npm says about each. */
const publish = (answers, ...args) => {
  for (const [path, name] of [["rules", "@beleglint/rules"], ["core", "beleglint"]]) {
    mkdirSync(join(dir, "packages", path), { recursive: true })
    writeFileSync(join(dir, "packages", path, "package.json"), JSON.stringify({ name, version: "1.0.0" }))
  }
  standIn("npm", `if (args[0] === "view") end(...${JSON.stringify(answers)}[args[1]])`)
  standIn("pnpm", `end(0, "package.tgz\\n")`)
  standIn("git", "")
  return run("./publish.mjs", ...args)
}
const found = [0, '"1.0.0"\n']
const failed = (code) => [1, JSON.stringify({ error: { code, summary: "why", detail: "" } }), `npm error code ${code}\n`]
const changes = () => calls().filter((call) => !call.startsWith("npm view "))

test("npm: both found", () => {
  const { status, stdout } = publish({ "@beleglint/rules@1.0.0": found, "beleglint@1.0.0": found })
  assert.deepEqual([status, stdout], [0, "skip @beleglint/rules@1.0.0 (already published)\nskip beleglint@1.0.0 (already published)\n"])
  assert.deepEqual(changes(), [])
})

test("npm: one not found", () => {
  const { status, stdout } = publish({ "@beleglint/rules@1.0.0": found, "beleglint@1.0.0": failed("E404") })
  assert.deepEqual([status, stdout], [0, "skip @beleglint/rules@1.0.0 (already published)\nNew tag: beleglint@1.0.0\n"])
  assert.deepEqual(changes(), ["pnpm pack --pack-destination .", "npm publish package.tgz --access public --provenance", "git tag beleglint@1.0.0"])
})

test("npm: any other answer, also about the last package, publishes nothing", () => {
  for (const answer of [failed("ECONNREFUSED"), failed("E401"), failed("E503"), [1, "", "killed"], [1, "no JSON"], [0, ""], [0, '"2.0.0"']]) {
    const { status, stdout, stderr } = publish({ "@beleglint/rules@1.0.0": failed("E404"), "beleglint@1.0.0": answer })
    assert.deepEqual([status, stdout], [1, ""], JSON.stringify(answer))
    assert.match(stderr, /Could not find out whether beleglint@1\.0\.0 is on npm, so nothing is published\./)
    assert.deepEqual(changes(), [])
  }
})

test("npm: says whether there is something to publish, and publishes nothing", () => {
  const [rules, core] = ["@beleglint/rules@1.0.0", "beleglint@1.0.0"]
  mkdirSync(join(dir, ".changeset"))
  const check = (answers) => publish(answers, "--check")
  assert.equal(check({ [rules]: found, [core]: found }).stdout, "false\n")
  assert.equal(check({ [rules]: found, [core]: failed("E404") }).stdout, "true\n")
  const unclear = check({ [rules]: found, [core]: failed("E503") })
  assert.deepEqual([unclear.status, unclear.stdout], [1, ""])
  writeFileSync(join(dir, ".changeset/next.md"), "")
  assert.equal(check({ [rules]: found, [core]: failed("E404") }).stdout, "false\n")
  assert.deepEqual(changes(), [])
})

test("workflows: whatever publishes waits for all tests", () => {
  const publishers = { "release.yml": "node scripts/publish.mjs\n", "desktop-release.yml": "gh release create" }
  for (const [file, command] of Object.entries(publishers)) {
    const jobs = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8").split(/^(?=  [\w-]+:$)/m)
    const publishing = jobs.filter((job) => job.includes(command))
    assert.equal(publishing.length, 1, file)
    assert.match(publishing[0], /^    needs: \[.*\btests\b.*\]$/m, file)
    // With always() or the like, it would also run after a failure.
    assert.doesNotMatch(publishing[0], /^    if: .*(always|failure|cancelled)\(/m, file)
    // A newer commit must not cancel a release that is waiting.
    assert.match(readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8"), /queue: max/, file)
    assert.match(jobs.find((job) => job.startsWith("  tests:")), /^    uses: \.\/\.github\/workflows\/tests\.yml$/m, file)
  }
  // The names by which the test workflows tell their own runs from those of a release.
  const tests = readFileSync(new URL("../.github/workflows/tests.yml", import.meta.url), "utf8")
  const names = [...tests.matchAll(/^    uses: \.\/\.github\/workflows\/(.+)\.yml$/gm)].map(([, name]) => name)
  assert.deepEqual(names, ["core", "package", "conformance", "peppol", "performance", "verapdf"])
  for (const name of names) {
    const text = readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), "utf8")
    assert.match(text, new RegExp(`^name: ${name}$`, "m"))
    assert.ok(text.includes(`group: ${name}-\${{ github.workflow == '${name}' && github.ref || github.run_id }}`), name)
  }
})

const manifest = (version, content, testsuite = "1") => ({
  sources: [
    { repo: "ConnectingEurope/eInvoicing-EN16931", tag: `validation-${version}`, version },
    { repo: "itplr-kosit/xrechnung-schematron", tag: "v2.6.0", version: "2.6.0" },
    { repo: "itplr-kosit/xrechnung-testsuite", tag: testsuite, version: testsuite },
  ],
  files: [{ path: "a.sch", sha256: content, bytes: 1 }],
})
const rulesChangeset = (before, after) => {
  mkdirSync(join(dir, ".changeset"), { recursive: true })
  for (const [name, content] of Object.entries({ before, after })) writeFileSync(join(dir, `${name}.json`), JSON.stringify(content))
  const { status, stderr } = run("./rules-changeset.mjs", "before.json", "after.json")
  assert.equal(status, 0, stderr)
  return readdirSync(join(dir, ".changeset")).map((file) => [file, readFileSync(join(dir, ".changeset", file), "utf8")])
}

test("official rules: a changeset that names what is new", () => {
  const [[file, text], ...more] = rulesChangeset(manifest("1.3.17", "a"), manifest("1.3.18", "b"))
  assert.deepEqual(more, [])
  assert.match(file, /^official-rules-[0-9a-f]{8}\.md$/)
  assert.equal(text, '---\n"@beleglint/rules": patch\n---\n\n**New official rules.** Invoices are now checked with the EN 16931 rules 1.3.18.\n')
  // Every night until it is merged: the same file. For the update after that: another one.
  assert.equal(rulesChangeset(manifest("1.3.17", "a"), manifest("1.3.18", "b")).length, 1)
  assert.equal(rulesChangeset(manifest("1.3.18", "b"), manifest("1.3.19", "c")).length, 2)
})

test("official rules: no changeset for new test invoices", () => {
  assert.deepEqual(rulesChangeset(manifest("1.3.17", "a"), manifest("1.3.17", "a", "2")), [])
})
