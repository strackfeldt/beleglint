// Starts a packaged app as on its first day and lists the servers it asks for. The app may only look for updates
// on GitHub; Electron, for example, downloads spelling dictionaries from Google unless it is told not to.
// The privacy policy of the website names every server, so a new one needs a decision, not only a new line here.
//
// The app gets a proxy that notes the address and refuses it, so nothing leaves this computer.
// node scripts/check-requests.mjs <executable>
import { spawn } from "node:child_process"
import { mkdtempSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

const ALLOWED = ["api.github.com:443"]
/** For the first request; a computer in CI can be slow to start the app. */
const START_LIMIT_MS = 60_000
/** From then on. The dictionary is requested at about the same time as the list of releases. */
const WATCH_MS = 10_000

const asked = new Set()
let first
const started = new Promise((resolve) => (first = resolve))
const note = (address) => {
  asked.add(address)
  if (ALLOWED.includes(address)) first(true)
}
const proxy = createServer((req, res) => (note(new URL(req.url).host), res.writeHead(502).end()))
proxy.on("connect", (req, socket) => {
  socket.on("error", () => {})
  note(req.url)
  socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n")
})
await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve))

const [executable] = process.argv.slice(2)
const app = spawn(
  executable,
  [`--proxy-server=http://127.0.0.1:${proxy.address().port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "beleglint-"))}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
  { stdio: ["ignore", "inherit", "inherit"] },
)
app.on("error", (e) => (console.error(e.message), first(false)))
const ended = new Promise((resolve) => app.on("exit", (code, signal) => (first(false), resolve(code ?? signal))))
const after = (ms, value) => new Promise((resolve) => setTimeout(resolve, ms, value))
const running = await Promise.race([started, after(START_LIMIT_MS, false)])
/** Why the app ended by itself, if it did: then nobody knows what it would have asked for. */
const end = running ? await Promise.race([ended, after(WATCH_MS)]) : undefined
app.kill()

const unexpected = [...asked].filter((address) => !ALLOWED.includes(address))
console.log(`The app asked for: ${[...asked].join(", ") || "nothing"}`)
if (!running) console.error("It never looked for updates, so this check shows nothing.")
if (end !== undefined) console.error(`It ended too early (${end}), so this check is not complete.`)
if (unexpected.length) console.error(`Unexpected: ${unexpected.join(", ")}`)
process.exit(running && end === undefined && !unexpected.length ? 0 : 1)
