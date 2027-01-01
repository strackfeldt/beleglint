import { contextBridge, ipcRenderer, webFrame, webUtils } from "electron"
import type { Api } from "../shared/types.ts"

const on = <A>(channel: string, listener: (value: A) => void) => {
  const handler = (_: unknown, value: A) => listener(value)
  ipcRenderer.on(channel, handler)
  return () => void ipcRenderer.off(channel, handler)
}

const api: Api = {
  isMac: process.platform === "darwin",
  zoom: () => webFrame.getZoomFactor(),
  onFullScreen: (listener) => on("fullScreen", listener),
  pathOf: (file) => webUtils.getPathForFile(file),
  pickFiles: () => ipcRenderer.invoke("pickFiles"),
  expand: (paths) => ipcRenderer.invoke("expand", paths),
  check: (path, options) => ipcRenderer.invoke("check", path, options),
  read: (path, fingerprint) => ipcRenderer.invoke("read", path, fingerprint),
  ruleSets: () => ipcRenderer.invoke("ruleSets"),
  preview: (draft) => ipcRenderer.invoke("preview", draft),
  save: (draft, format, locale) => ipcRenderer.invoke("save", draft, format, locale),
  design: () => ipcRenderer.invoke("design"),
  setDesign: (design) => ipcRenderer.invoke("setDesign", design),
  pickLogo: () => ipcRenderer.invoke("pickLogo"),
  previewPages: (draft, language, design) => ipcRenderer.invoke("previewPages", draft, language, design),
  pickPages: () => ipcRenderer.invoke("pickPages"),
  preparePdf: (path, language, fingerprint) => ipcRenderer.invoke("preparePdf", path, language, fingerprint),
  savePdf: (path, pdf, locale) => ipcRenderer.invoke("savePdf", path, pdf, locale),
  saveFile: (name, content, locale, sources) => ipcRenderer.invoke("saveFile", name, content, locale, sources),
  openLink: (url, locale) => ipcRenderer.invoke("openLink", url, locale),
  showInFolder: (path) => ipcRenderer.invoke("showInFolder", path),
  mcp: () => ipcRenderer.invoke("mcp"),
  setMcpEnabled: (enabled) => ipcRenderer.invoke("setMcpEnabled", enabled),
  changeMcpPort: () => ipcRenderer.invoke("changeMcpPort"),
  onMcp: (listener) => on("mcp", listener),
  takeDraft: () => ipcRenderer.invoke("takeDraft"),
  onDraft: (listener) => on("draft", listener),
  update: () => ipcRenderer.invoke("update"),
  onUpdate: (listener) => on("update", listener),
  applyUpdate: () => ipcRenderer.invoke("applyUpdate"),
}

contextBridge.exposeInMainWorld("api", api)
