// Finds the invoices in what was dropped or chosen. Only handles to the files are kept here;
// use-batch.ts reads a file when it is its turn.

import { orAbort } from "./abort.ts"

/** Larger files are left out: a few of them at once could use up the memory of the tab. */
export const MAX_BYTES = 50 * 1024 * 1024

/** What the browser hands over: files, and on a drop also folders. */
export type Source = File | FileSystemEntry

export interface Picked {
  /** With the folders below the chosen one. */
  readonly path: string
  /** Missing if the browser could not open it. */
  readonly file?: File
}
export interface Selection {
  readonly files: ReadonlyArray<Picked>
  /** How many files are neither XML nor PDF. */
  readonly skipped: number
}

/** Must be called while the drop is handled; afterwards the browser empties `items`. */
export const sourcesOf = (transfer: DataTransfer): ReadonlyArray<Source> =>
  [...transfer.items].flatMap((item) => (item.kind === "file" ? (item.webkitGetAsEntry() ?? item.getAsFile() ?? []) : []))

const isHidden = (name: string) => name.startsWith(".") // .DS_Store, and ._invoice.xml from a Mac
const isInvoice = (name: string) => /\.(xml|pdf)$/i.test(name)

const byPath = new Intl.Collator("en", { numeric: true })

export const collect = async (sources: ReadonlyArray<Source>, signal: AbortSignal): Promise<Selection> => {
  const files: Picked[] = []
  let skipped = 0

  const add = (name: string, path: string, file?: File) => {
    if (isInvoice(name)) files.push({ path, ...(file ? { file } : {}) })
    else skipped++
  }
  const visit = async (entry: FileSystemEntry): Promise<void> => {
    signal.throwIfAborted()
    const path = entry.fullPath.replace(/^\//, "")
    if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      try {
        // Each call returns only some of the entries, and none at the end.
        for (;;) {
          const batch = await orAbort(new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject)), signal)
          if (!batch.length) return
          for (const child of batch) if (!isHidden(child.name)) await visit(child)
        }
      } catch {
        signal.throwIfAborted()
        files.push({ path: `${path}/` }) // shown as a folder that could not be opened
      }
    } else if (isInvoice(entry.name)) {
      const file = await orAbort(new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)), signal).catch(() => undefined)
      signal.throwIfAborted()
      add(entry.name, path, file)
    } else add(entry.name, path)
  }

  for (const source of sources) {
    // Hidden files and folders are left out, except those someone has chosen themselves.
    if (!(source instanceof File)) await visit(source)
    else if (!source.webkitRelativePath.split("/").slice(1).some(isHidden)) add(source.name, source.webkitRelativePath || source.name, source)
  }
  signal.throwIfAborted()
  return { files: files.sort((a, b) => byPath.compare(a.path, b.path)), skipped }
}

/** Unlike `file.arrayBuffer()`, this can be ended: a read from a network drive may never finish. */
export const readBytes = (file: File, signal: AbortSignal) =>
  new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    signal.throwIfAborted()
    const reader = new FileReader()
    const stop = () => {
      reject(signal.reason)
      reader.abort()
    }
    signal.addEventListener("abort", stop)
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error)
    reader.onloadend = () => signal.removeEventListener("abort", stop)
    reader.readAsArrayBuffer(file)
  })
