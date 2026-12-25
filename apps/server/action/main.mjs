// The GitHub Action (action.yml in the repository root). Plain JavaScript without dependencies, so
// that GitHub can run it straight from the repository.
import { spawn } from "node:child_process"
import { appendFileSync, existsSync, globSync, mkdtempSync, readFileSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { command, findingsOf, lineFinder, summaryOf } from "./output.mjs"

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? "").trim()

/** @returns {Promise<{ code: number | null, stdout: string }>} */
const run = (file, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "inherit"], ...options })
    let stdout = ""
    child.stdout.setEncoding("utf8").on("data", (text) => (stdout += text))
    child.on("error", reject).on("close", (code) => resolve({ code, stdout }))
  })

/** Install the command outside of the checkout, where no configuration or package of it can interfere. */
const install = async (version) => {
  if (!/^[\w.^~-]+$/.test(version)) throw new Error(`"${version}" is not a version of beleglint.`)
  const dir = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "beleglint-"))
  const { code } = await run("npm", ["install", "--prefix", ".", "--ignore-scripts", "--no-audit", "--no-fund", `beleglint@${version}`], {
    cwd: dir,
    shell: process.platform === "win32", // npm is a .cmd file there
    stdio: ["ignore", "pipe", "inherit"],
  })
  if (code !== 0) throw new Error(`beleglint ${version} could not be installed from npm.`)
  return join(dir, "node_modules/beleglint/dist/cli.js")
}

/** One path or pattern per line. A line that finds nothing is an error: the invoices would go unchecked. */
const expand = (lines) =>
  lines.flatMap((line) => {
    if (existsSync(line)) return [line]
    const found = globSync(line).sort()
    if (!found.length) throw new Error(`No file matches "${line}".`)
    return found
  })

/** Windows allows about 32,000 characters for a command. */
const batches = (files) => {
  const all = [[]]
  let length = 0
  for (const file of files) {
    if (length + file.length > 20_000) {
      all.push([])
      length = 0
    }
    all.at(-1).push(file)
    length += file.length + 3
  }
  return all
}

/** Like beleglint, which reads UTF-16 by its byte order mark. In the other encodings tags look the same. */
const textOf = (bytes) => new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8").decode(bytes)

/** Where a file really is, for GitHub and to tell files apart: with symbolic links, a/../b need not be b. */
const realPath = (file) => {
  try {
    return realpathSync.native(file)
  } catch {
    return file // it could not be read, which its result says
  }
}

const main = async () => {
  const lines = input("files").split("\n").map((line) => line.trim()).filter(Boolean)
  if (!lines.length) throw new Error('The input "files" is empty.')
  const files = [...new Set(expand(lines))]
  const ruleSet = input("rule-set")
  // BELEGLINT_CLI is for the tests of this repository: the command of the checkout instead of npm.
  const cli = process.env.BELEGLINT_CLI || (await install(input("version") || "latest"))

  // By file: a pattern can find a directory and the files in it.
  const results = new Map()
  for (const batch of batches(files)) {
    const { stdout } = await run(process.execPath, [...process.execArgv, cli, "--json", ...(ruleSet ? ["--rule-set", ruleSet] : []), "--", ...batch])
    if (!stdout) throw new Error("beleglint did not check the files. The log above says why.")
    for (const result of JSON.parse(stdout).files) results.set(realPath(result.file), result)
  }

  const root = realPath(process.cwd())
  const checked = [...results].map(([path, result]) => {
    const file = relative(root, path).replaceAll("\\", "/")
    const place = result.status !== "error" && result.report.document.source === "xml" && result.report.findings.length ? lineFinder(textOf(readFileSync(result.file))) : () => undefined
    return { file, status: result.status, findings: findingsOf(result, place) }
  })
  for (const { file, status, findings } of checked) {
    // Not a command, whatever the file is called
    console.log(`${JSON.stringify(file)}: ${status}`)
    for (const { severity, title, message, line } of findings) console.log(command(severity, { file, line, title }, message))
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryOf(checked))
  if (checked.some(({ status }) => status !== "valid")) process.exitCode = 1
}

try {
  await main()
} catch (e) {
  console.log(command("error", {}, e instanceof Error ? e.message : String(e)))
  process.exitCode = 1
}
