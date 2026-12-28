import { basename, dirname, extname, join } from "node:path"
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, session, shell } from "electron"
import { webAddress } from "@beleglint/docs/src/components/viewer/untrusted.ts"
import type { Locale } from "../shared/decimal.ts"
import type { CheckResult, Design, Draft, FileResult, Format, LogoResult, Opened, PreparedPdf, SaveResult, ValidateOptions } from "../shared/types.ts"
import { createDesignStore } from "./design.ts"
import { engine } from "./engine-client.ts"
import { expand, readInvoice, readLogo, readPdf } from "./files.ts"
import { createMcp } from "./mcp.ts"
import type { PageSource } from "./pdf.ts"
import { preview } from "./preview.ts"
import { saveAs } from "./save.ts"
import { createUpdates } from "./updates.ts"

const WEBSITE = "https://beleglint.com/"

let window: BrowserWindow | undefined
let offered: Draft | null = null

const send = (channel: string, value?: unknown) => window?.webContents.send(channel, value)

/** Height of the header, which is the title bar. As in title-bar.ts. */
const TITLE_BAR = 44

/** What the system draws: the area a resize uncovers, and the window buttons on Windows and Linux. As --chrome and --foreground in index.css. */
const windowColors = () => (nativeTheme.shouldUseDarkColors ? { chrome: "#070909", symbols: "#eef1f0" } : { chrome: "#f4f6f6", symbols: "#171c1b" })

const titleBarOverlay = () => {
  const { chrome, symbols } = windowColors()
  // One less, so that the buttons do not touch the panel below.
  return { color: chrome, symbolColor: symbols, height: TITLE_BAR - 1 }
}

const openWindow = () => {
  window = new BrowserWindow({
    width: 1120,
    height: 820,
    minWidth: 900,
    minHeight: 520,
    title: "beleglint",
    show: false, // until there is something to see
    backgroundColor: windowColors().chrome,
    titleBarStyle: "hidden",
    titleBarOverlay: titleBarOverlay(),
    trafficLightPosition: { x: 16, y: TITLE_BAR / 2 - 7 },
    autoHideMenuBar: true,
    icon: join(import.meta.dirname, "../../build/icon.png"),
    webPreferences: { preload: join(import.meta.dirname, "../preload/index.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: true /* the PDF viewer, for the preview */ },
  })
  window.once("ready-to-show", () => window?.show())
  window.on("enter-full-screen", () => send("fullScreen", true))
  window.on("leave-full-screen", () => send("fullScreen", false))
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

const designs = createDesignStore(join(app.getPath("userData"), "design.json"), async (design) => {
  // If the check itself fails, the settings may still be fine.
  const problem = await engine.checkDesign(design).catch(() => undefined)
  return problem?.status !== "design"
})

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

const read = async (path: string): Promise<Opened> => {
  try {
    return await engine.read(await readInvoice(path))
  } catch (e) {
    return { ok: false, kind: "other", message: (e as Error).message }
  }
}

const linkTexts = {
  en: { ask: "Open this address in your browser?", about: "It is from the invoice, so its sender chose it.", open: "Open", cancel: "Cancel" },
  de: { ask: "Diese Adresse im Browser öffnen?", about: "Sie steht in der Rechnung, stammt also von deren Absender.", open: "Öffnen", cancel: "Abbrechen" },
} satisfies Record<Locale, unknown>

const openLink = async (text: string, locale: Locale) => {
  const url = webAddress(text)
  if (!window || !url) return
  const t = linkTexts[locale]
  const { response } = await dialog.showMessageBox(window, { type: "question", message: t.ask, detail: `${url.length > 500 ? `${url.slice(0, 500)}…` : url}\n\n${t.about}`, buttons: [t.cancel, t.open], defaultId: 0, cancelId: 0 })
  if (response === 1) await shell.openExternal(url)
}

const failed = (e: Error) => ({ status: "failed" as const, message: e.message })

const save = async (draft: Draft, format: Format, locale: Locale): Promise<SaveResult> => {
  const name = String(draft.number).replace(/[^\p{L}\p{N}._-]+/gu, "-")
  const ask = (extension: string, content: string | Uint8Array, sources?: ReadonlyArray<string>): Promise<FileResult> =>
    window ? saveAs(window, join(app.getPath("documents"), `${name}.${extension}`), content, locale, sources) : Promise.resolve({ status: "cancelled" })

  if ("syntax" in format) {
    const result = await engine.create(draft, format.syntax).catch(failed)
    if (result.status !== "created") return result
    const file = await ask("xml", result.xml)
    return file.status === "saved" ? { ...file, issues: result.issues, changes: [], warnings: [] } : file
  }
  let pages: PageSource
  try {
    pages = "pages" in format ? { pdf: await readPdf(format.pages) } : format
  } catch (e) {
    return { status: "unsuitable", reason: "read", message: (e as Error).message, problems: [] }
  }
  const result = await engine.createPdf(draft, pages).catch(failed)
  if (result.status !== "written") return result
  const file = await ask("pdf", result.pdf, "pages" in format ? [format.pages] : [])
  return file.status === "saved" ? { ...file, issues: result.issues, changes: result.changes, warnings: result.warnings } : file
}

const pickLogo = async (): Promise<LogoResult> => {
  if (!window) return { status: "cancelled" }
  const { filePaths } = await dialog.showOpenDialog(window, { properties: ["openFile"], filters: [{ name: "PNG, JPEG", extensions: ["png", "jpg", "jpeg"] }] })
  if (!filePaths[0]) return { status: "cancelled" }
  try {
    const logo = await readLogo(filePaths[0])
    return (await engine.checkDesign({ version: 1, layout: "letter", logo })) ?? { status: "picked", logo }
  } catch (e) {
    return failed(e as Error)
  }
}

/** Reads the file again: the PDF must be about what is on the disk now, not about what was checked before. */
const preparePdf = async (path: string, language: Locale): Promise<PreparedPdf> => {
  let bytes
  try {
    bytes = await readInvoice(path)
  } catch (e) {
    return { status: "unchecked", error: { kind: "ReadError", message: (e as Error).message } }
  }
  return engine.preparePdf(bytes, { language }).catch(failed)
}

const handlers = {
  pickFiles: async () => {
    if (!window) return []
    const { filePaths } = await dialog.showOpenDialog(window, { properties: ["openFile", "multiSelections"], filters: [{ name: "XML, PDF", extensions: ["xml", "pdf"] }] })
    return filePaths
  },
  expand,
  check,
  read,
  ruleSets: engine.ruleSets,
  preview,
  save,
  design: designs.get,
  setDesign: (design: Design) => designs.set(design),
  pickLogo,
  previewPages: engine.previewPages,
  pickPages: async () => {
    if (!window) return undefined
    const { filePaths } = await dialog.showOpenDialog(window, { properties: ["openFile"], filters: [{ name: "PDF", extensions: ["pdf"] }] })
    return filePaths[0]
  },
  preparePdf,
  savePdf: (path: string, pdf: Uint8Array, locale: Locale): FileResult | Promise<FileResult> =>
    window ? saveAs(window, join(dirname(path), `${basename(path, extname(path))}-zugferd.pdf`), pdf, locale, [path]) : { status: "cancelled" },
  saveFile: (name: string, content: string | Uint8Array, locale: Locale, sources: ReadonlyArray<string>): FileResult | Promise<FileResult> =>
    window ? saveAs(window, join(app.getPath("documents"), basename(name)), content, locale, sources) : { status: "cancelled" },
  openLink,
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
  app.on("before-quit", designs.flush)
  app.on("window-all-closed", () => process.platform !== "darwin" && app.quit())
  app.on("activate", () => window ?? openWindow())
  nativeTheme.on("updated", () => {
    window?.setBackgroundColor(windowColors().chrome)
    if (process.platform !== "darwin") window?.setTitleBarOverlay(titleBarOverlay())
  })
  void app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_, permission, decide) => decide(permission === "clipboard-sanitized-write"))
    for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, (_, ...args) => (handler as (...args: unknown[]) => unknown)(...args))
    openWindow()
    updates.start()
    send("mcp", await mcp.resume())
  })
}
