// Asks where to save a file. An existing one is only replaced if the user says so, and the invoice or the PDF
// that the new file was made from never is.
import { realpath } from "node:fs/promises"
import { basename, extname } from "node:path"
import { dialog, type BrowserWindow } from "electron"
import type { Locale } from "../shared/decimal.ts"
import type { FileResult } from "../shared/types.ts"
import { isSameFile, replaceFile, writeNew } from "./files.ts"

const texts = {
  en: { exists: (name: string) => `“${name}” already exists. Replace it?`, lost: "Its content will be lost.", replace: "Replace", cancel: "Cancel", source: (name: string) => `“${name}” is the file this one was made from. Choose another name.` },
  de: { exists: (name: string) => `„${name}“ gibt es schon. Ersetzen?`, lost: "Der bisherige Inhalt geht verloren.", replace: "Ersetzen", cancel: "Abbrechen", source: (name: string) => `Aus „${name}“ ist diese Datei entstanden. Wähl einen anderen Namen.` },
} satisfies Record<Locale, unknown>

export const saveAs = async (window: BrowserWindow, defaultPath: string, content: string | Uint8Array, locale: Locale, sources: ReadonlyArray<string> = []): Promise<FileResult> => {
  const t = texts[locale]
  const extension = extname(defaultPath).slice(1)
  const { canceled, filePath } = await dialog.showSaveDialog(window, { defaultPath, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] })
  if (canceled || !filePath) return { status: "cancelled" }
  const name = basename(filePath)
  const isSource = async () => (await Promise.all(sources.map((source) => isSameFile(source, filePath)))).includes(true)
  try {
    if (await isSource()) return { status: "failed", message: t.source(name) }
    try {
      await writeNew(filePath, content)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
      const target = await realpath(filePath) // a link stays a link, and the answer is about the file it leads to now
      // The dialogs of Windows and macOS have asked already. Those of Linux may not have.
      if (process.platform === "linux") {
        const { response } = await dialog.showMessageBox(window, { type: "warning", message: t.exists(name), detail: t.lost, buttons: [t.cancel, t.replace], defaultId: 0, cancelId: 0 })
        if (response !== 1) return { status: "cancelled" }
        if (await isSource()) return { status: "failed", message: t.source(name) } // now, while the question was open
      }
      await replaceFile(target, content)
    }
  } catch (e) {
    return { status: "failed", message: `${name}: ${(e as Error).message}` }
  }
  return { status: "saved", path: filePath }
}
