// Runs the examples of the guide, in both languages, as a reader would.
import { spawnSync } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { openapi } from "../src/openapi.ts"
import { errorCodes } from "../src/errors.ts"
import { readConfig } from "../src/config.ts"
import { start, type Running } from "./helpers/server.ts"

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
const has = (command: string) => process.env.CI !== undefined || spawnSync(command, ["--version"]).status === 0 // in CI they must be there

let server: Running
let dir: string
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "beleglint-guide-"))
  copyFileSync(path("../../docs/public/samples/broken.xml"), join(dir, "broken.xml"))
  writeFileSync(join(dir, "text.txt"), "hello")
  server = await start()
})
afterAll(async () => {
  await server.stop()
  rmSync(dir, { recursive: true })
})

describe.each([
  ["server.mdx", "not valid"],
  ["server.de.mdx", "nicht gültig"],
])("%s", (file, notValid) => {
  const guide = readFileSync(path(`../../docs/content/docs/${file}`), "utf8")
  const here = (text: string) => text.replaceAll("http://127.0.0.1:8080", server.url)
  const save = (name: string) => {
    const code = new RegExp(`\`\`\`\\w+ title="${name}"\n([^\`]*)\`\`\``).exec(guide)?.[1]
    if (!code) throw new Error(`no ${name} in ${file}`)
    writeFileSync(join(dir, name), here(code))
  }
  const run = (command: string, ...args: string[]) => {
    const { stdout, stderr, error } = spawnSync(command, args, { cwd: dir, encoding: "utf8" })
    if (error) throw error
    return stdout + stderr
  }

  it("curl", () => {
    save("invoice.json")
    const commands = [...guide.matchAll(/^curl .*$/gm)].map(([line]) => here(line!).split(" "))
    const [report, created] = commands.map(([command, ...args]) => JSON.parse(run(command!, "-sS", ...args)))
    expect(report).toMatchObject({ valid: false, complete: true })
    expect(created).toMatchObject({ totals: { due: "1356.60" }, report: { valid: true } })
  })

  it.each([
    ["php", "check.php"],
    ["python3", "check.py"],
  ])("%s", (command, name) => {
    save(name)
    if (!has(command)) return void console.warn(`${command} is not installed: ${name} was not run`)
    expect(run(command, name, "broken.xml")).toMatch(new RegExp(`^${notValid}\nerror BR-CO-16 `))
    expect(run(command, name, "text.txt")).toMatch(/^not well-formed XML/)
  })

  it("names every error, setting and address", () => {
    for (const code of Object.keys(errorCodes)) expect(guide).toContain(`\`${code}\``)
    for (const path of Object.keys(openapi.paths).filter((p) => p !== "/health")) expect(guide).toContain(path)
    const settings = new Set<string>()
    readConfig(new Proxy({}, { get: (_, name) => void settings.add(String(name)) }))
    for (const name of settings) expect(guide).toContain(`\`${name}\``)
  })
})
