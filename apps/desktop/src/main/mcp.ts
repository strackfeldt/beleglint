// Turns the MCP server on and off and remembers the choice.
import { randomBytes } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import type { AddressInfo, Server } from "node:net"
import { dirname } from "node:path"
import type { McpCall, McpState } from "../shared/types.ts"
import { startMcp } from "./mcp-http.ts"
import type { McpHost } from "./mcp-tools.ts"

interface Settings {
  enabled: boolean
  port: number
  token: string
}

const load = (file: string): Settings => {
  const fresh: Settings = { enabled: false, port: 46931, token: randomBytes(24).toString("base64url") }
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<Settings>
    if (typeof saved.enabled === "boolean" && Number.isInteger(saved.port) && typeof saved.token === "string" && saved.token.length >= 32) return saved as Settings
  } catch {
    // first start, or the file is damaged
  }
  return fresh
}

export const createMcp = (file: string, host: Omit<McpHost, "onCall">, changed: (state: McpState) => void) => {
  const settings = load(file)
  let server: Server | undefined
  let error: McpState["error"]
  let calls: ReadonlyArray<McpCall> = []

  const state = (): McpState => ({ ...settings, running: server !== undefined, calls, ...(error ? { error } : {}) })
  const save = () => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(settings, null, 2), { mode: 0o600 }) // holds the token
  }
  const onCall = (tool: string, ok: boolean) => {
    calls = [{ at: Date.now(), tool, ok }, ...calls].slice(0, 20)
    changed(state())
  }
  const stop = async () => {
    const running = server
    server = undefined
    if (running) await new Promise<void>((done) => (running.close(() => done()), "closeAllConnections" in running && (running as import("node:http").Server).closeAllConnections()))
  }
  const start = async (port: number) => {
    error = undefined
    try {
      server = await startMcp({ ...host, onCall }, port, settings.token)
      settings.port = (server.address() as AddressInfo).port
    } catch (e) {
      error = (e as NodeJS.ErrnoException).code === "EADDRINUSE" ? "port-in-use" : "other"
    }
  }

  // One change at a time, so that quick clicks cannot start two servers.
  let queue: Promise<unknown> = Promise.resolve()
  const change = (apply: () => Promise<void>): Promise<McpState> => {
    const done = queue.then(async () => {
      await apply()
      save()
      return state()
    })
    queue = done.catch(() => {})
    return done
  }

  return {
    state,
    resume: () => change(async () => void (settings.enabled && (await start(settings.port)))),
    setEnabled: (enabled: boolean) =>
      change(async () => {
        await stop()
        error = undefined
        settings.enabled = enabled
        if (enabled) await start(settings.port)
      }),
    changePort: () =>
      change(async () => {
        await stop()
        await start(0)
      }),
  }
}
