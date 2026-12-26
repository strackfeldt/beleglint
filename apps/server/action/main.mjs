// The GitHub Action (action.yml in the repository root). Plain JavaScript without dependencies, so
// that GitHub can run it straight from the repository.
import { spawn } from "node:child_process"
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, sep } from "node:path"
import { findFiles, realPath } from "./files.mjs"
import { command, findingsOf, lineFinder, summaryOf } from "./output.mjs"

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? "").trim()

/** @returns {Promise<{ code: number | null, signal: string | null, stdout: string }>} */
const run = (file, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ["ignore", "pipe", "inherit"], ...options })
    let stdout = ""
    child.stdout.setEncoding("utf8").on("data", (text) => (stdout += text))
    child.on("error", reject).on("close", (code, signal) => resolve({ code, signal, stdout }))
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

/**
 * Check the files with the command. Its exit code and the number of results must agree with each
 * other: if it ended early, a file nobody checked would not be missed otherwise.
 */
const check = async (cli, ruleSet, files) => {
  const results = new Map()
  let problem
  for (const batch of batches(files)) {
    const { code, signal, stdout } = await run(process.execPath, [...process.execArgv, cli, "--json", ...(ruleSet ? ["--rule-set", ruleSet] : []), "--", ...batch])
    let answer
    try {
      answer = JSON.parse(stdout).files
      for (const result of answer) if (batch.includes(result.file)) results.set(result.file, result)
    } catch {
      answer = undefined
    }
    const statuses = answer?.map(({ status }) => status) ?? []
    const expected = statuses.includes("error") ? 2 : statuses.every((status) => status === "valid") ? 0 : 1
    if (!answer) problem = "beleglint did not check the files."
    else if (answer.length !== batch.length || batch.some((file) => !results.has(file))) problem = `beleglint returned ${answer.length} results for ${batch.length} files.`
    else if (code !== expected) problem = "beleglint did not end as its results say."
    if (problem) {
      problem += ` It ended with ${signal ? `signal ${signal}` : `exit code ${code}`}; the log above may say why.`
      break
    }
  }
  return { results, problem }
}

const main = async () => {
  const lines = input("files").split("\n").map((line) => line.trim()).filter(Boolean)
  if (!lines.length) throw new Error('The input "files" is empty.')
  const { files, links } = findFiles(lines)
  if (links.length)
    console.log(command("warning", {}, `Symbolic links to directories are not followed. ${links.length} not searched, for example "${links[0]}". To check the invoices there, name the link in "files".`))
  // BELEGLINT_CLI is for the tests of this repository: the command of the checkout instead of npm.
  const cli = process.env.BELEGLINT_CLI || (await install(input("version") || "latest"))
  const { results, problem } = await check(cli, input("rule-set"), files)
  if (problem && !results.size) throw new Error(problem)

  const root = realPath(process.cwd())
  const checked = files.map((path) => {
    const file = relative(root, path).replaceAll(sep, "/")
    const result = results.get(path) ?? { status: "error", error: { message: "beleglint returned no result for this file." } }
    const place = result.status !== "error" && result.report.document.source === "xml" && result.report.findings.length ? lineFinder(textOf(readFileSync(path))) : () => undefined
    const { omittedFindings = 0, omittedProblems = 0 } = result.report ?? {}
    return { file, status: result.status, findings: findingsOf(result, place), omitted: omittedFindings + omittedProblems }
  })
  for (const { file, status, findings, omitted } of checked) {
    // Not a command, whatever the file is called
    console.log(`${JSON.stringify(file)}: ${status}`)
    for (const { severity, title, message, line } of findings) console.log(command(severity, { file, line, title }, message))
    if (omitted) console.log(`${omitted} more are not listed`)
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryOf(checked))
  if (problem) throw new Error(problem)
  if (checked.some(({ status }) => status !== "valid")) process.exitCode = 1
}

try {
  await main()
} catch (e) {
  console.log(command("error", {}, e instanceof Error ? e.message : String(e)))
  process.exitCode = 1
}
