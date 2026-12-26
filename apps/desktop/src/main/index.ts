import { writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { app, BrowserWindow, dialog, ipcMain, session, shell } from "electron"
import type { CheckResult, Draft, SaveResult, Syntax, ValidateOptions } from "../shared/types.ts"
import { engine } from "./engine-client.ts"
import { expand, readInvoice } from "./files.ts"
import { createMcp } from "./mcp.ts"
import { preview } from "./preview.ts"
import { createUpdates } from "./updates.ts"

const WEBSITE = "https://beleglint.vercel.app/"

let window: BrowserWindow | undefined
let offered: Draft | null = null

const send = (channel: string, value?: unknown) => window?.webContents.send(channel, value)

const openWindow = () => {
  window = new BrowserWindow({
    width: 1120,
    height: 820,
    minWidth: 900,
    minHeight: 520,
    title: "beleglint",
    autoHideMenuBar: true,
    icon: join(import.meta.dirname, "../../build/icon.png"),
    webPreferences: { preload: join(import.meta.dirname, "../preload/index.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  window.on("closed", () => (window = undefined))
  // The window shows the app and nothing else. Links to the rule reference open in the browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(WEBSITE)) void shell.openExternal(url)
    return { action: "deny" }
  })
  window.webContents.on("will-navigate", (event) => event.preventDefault())
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(import.meta.dirname, "../renderer/index.html"))
}

const mcp = createMcp(
  join(app.getPath("userData"), "mcp.json"),
  {
    version: app.getVersion(),
    engine,
    openDraft: (draft) => {
      offered = draft
      if (!window) openWindow()
      window?.flashFrame(true) // ask for attention without taking the focus
      send("draft")
    },
  },
  (state) => send("mcp", state),
)

const updates = createUpdates((update) => send("update", update))

const check = async (path: string, options: ValidateOptions): Promise<CheckResult> => {
  let bytes
  try {
    bytes = await readInvoice(path)
  } catch (e) {
    return { ok: false, error: { kind: "ReadError", message: (e as Error).message } }
  }
  return engine.validate(bytes, options).catch((e: Error) => ({ ok: false, error: { kind: "other", message: e.message } }))
}

const save = async (draft: Draft, syntax: Syntax): Promise<SaveResult> => {
  const result = await engine.create(draft, syntax).catch((e: Error) => ({ status: "failed" as const, message: e.message }))
  if (result.status !== "created" || !window) return result.status === "created" ? { status: "cancelled" } : result
  const name = String(draft.number).replace(/[^\p{L}\p{N}._-]+/gu, "-")
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    defaultPath: join(app.getPath("documents"), `${name}.xml`),
    filters: [{ name: "XML", extensions: ["xml"] }],
  })
  if (canceled || !filePath) return { status: "cancelled" }
  try {
    await writeFile(filePath, result.xml)
  } catch (e) {
    return { status: "failed", message: `${basename(filePath)}: ${(e as Error).message}` }
  }
  return { status: "saved", path: filePath, issues: result.issues }
}

const handlers = {
  pickFiles: async () => {
    if (!window) return []
    const { filePaths } = await dialog.showOpenDialog(window, { properties: ["openFile", "multiSelections"], filters: [{ name: "XML, PDF", extensions: ["xml", "pdf"] }] })
    return filePaths
  },
  expand,
  check,
  ruleSets: engine.ruleSets,
  preview,
  save,
  showInFolder: (path: string) => shell.showItemInFolder(path),
  mcp: mcp.state,
  setMcpEnabled: mcp.setEnabled,
  changeMcpPort: mcp.changePort,
  takeDraft: () => {
    const draft = offered
    offered = null
    return draft
  },
  update: updates.current,
  applyUpdate: updates.apply,
}

// Otherwise Electron downloads a spelling dictionary from Google on Windows and Linux; turning the spell checker off
// does not stop that. For every session, because the updater has its own. macOS has a spell checker of its own and
// ignores this. scripts/check-requests.mjs watches over it.
app.on("session-created", (created) => created.setSpellCheckerLanguages([]))

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on("second-instance", () => {
    if (!window) return openWindow()
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.on("window-all-closed", () => process.platform !== "darwin" && app.quit())
  app.on("activate", () => window ?? openWindow())
  void app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_, permission, decide) => decide(permission === "clipboard-sanitized-write"))
    for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, (_, ...args) => (handler as (...args: unknown[]) => unknown)(...args))
    openWindow()
    updates.start()
    send("mcp", await mcp.resume())
  })
}
