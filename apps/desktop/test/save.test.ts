// Saving with the dialogs of Electron replaced, and real files. Content that ends with an error stands for a full disk.
import { chmod, link, lstat, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { BrowserWindow } from "electron"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { writeNewInvoice } from "../src/main/files.ts"
import { saveAs } from "../src/main/save.ts"

const dialog = vi.hoisted(() => ({ showSaveDialog: vi.fn(), showMessageBox: vi.fn() }))
vi.mock("electron", () => ({ dialog }))

const isWindows = process.platform === "win32"
const REPLACE = 1
const fullDisk = () =>
  (async function* () {
    yield "half of it"
    throw new Error("ENOSPC: no space left on device, write")
  })() as unknown as string

let dir: string
let path: string
const save = (content: string | Uint8Array, sources?: ReadonlyArray<string>) => saveAs({} as BrowserWindow, path, content, "en", sources)
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "beleglint-save-"))
  path = join(dir, "invoice.xml")
  dialog.showSaveDialog.mockReset().mockResolvedValue({ canceled: false, filePath: path })
  dialog.showMessageBox.mockReset().mockResolvedValue({ response: REPLACE })
})
afterEach(() => rm(dir, { recursive: true }))

describe("saveAs", () => {
  it("writes a new file without a question", async () => {
    expect(await save("new")).toEqual({ status: "saved", path })
    expect(await readFile(path, "utf8")).toBe("new")
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
  })

  it("replaces a file, and leaves nothing else behind", async () => {
    await writeFile(path, "a longer old text")
    expect(await save("new")).toEqual({ status: "saved", path })
    expect(await readFile(path, "utf8")).toBe("new")
    expect(await readdir(dir)).toEqual(["invoice.xml"])
    // The dialogs of the other systems ask themselves.
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(process.platform === "linux" ? 1 : 0)
  })

  it.runIf(process.platform === "linux")("keeps the file if the answer is no", async () => {
    await writeFile(path, "old")
    dialog.showMessageBox.mockResolvedValue({ response: 0 })
    expect(await save("new")).toEqual({ status: "cancelled" })
    expect(await readFile(path, "utf8")).toBe("old")
    expect(await readdir(dir)).toEqual(["invoice.xml"])
  })

  it("keeps the old file if writing fails halfway", async () => {
    await writeFile(path, "old")
    expect(await save(fullDisk())).toEqual({ status: "failed", message: "invoice.xml: ENOSPC: no space left on device, write" })
    expect(await readFile(path, "utf8")).toBe("old")
    expect(await readdir(dir)).toEqual(["invoice.xml"])
  })

  it("leaves no half of a new file", async () => {
    expect(await save(fullDisk())).toMatchObject({ status: "failed" })
    expect(await readdir(dir)).toEqual([])
  })

  it("never replaces the file it was made from, also under another name", async () => {
    const source = join(dir, "source.xml")
    await writeFile(source, "source")
    await link(source, path)
    expect(await save("new", [source])).toMatchObject({ status: "failed" })
    expect(await readFile(source, "utf8")).toBe("source")
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
  })

  it("does not replace a write-protected file", async () => {
    await writeFile(path, "old")
    await chmod(path, 0o444)
    // Everything is allowed to root.
    if (process.getuid?.() !== 0) expect(await save("new")).toMatchObject({ status: "failed" })
    expect(await readFile(path, "utf8")).toBe("old")
    expect(await readdir(dir)).toEqual(["invoice.xml"])
    await chmod(path, 0o644)
  })

  it.skipIf(isWindows)("keeps the permissions, and a link to the file", async () => {
    const target = join(dir, "target.xml")
    await writeFile(target, "old")
    await chmod(target, 0o600)
    await symlink(target, path)
    expect(await save("new")).toMatchObject({ status: "saved" })
    expect((await lstat(path)).isSymbolicLink()).toBe(true)
    expect(await readFile(target, "utf8")).toBe("new")
    expect((await stat(target)).mode & 0o777).toBe(0o600)
  })

  it.skipIf(isWindows)("lets nobody else read the new content while it is written", async () => {
    await writeFile(path, "old")
    await chmod(path, 0o644)
    let during: number | undefined
    const content = (async function* () {
      yield "new"
      const written = (await readdir(dir)).find((name) => name !== "invoice.xml")!
      during = (await stat(join(dir, written))).mode & 0o777
    })() as unknown as string
    expect(await save(content)).toMatchObject({ status: "saved" })
    expect(during).toBe(0o600)
    expect((await stat(path)).mode & 0o777).toBe(0o644)
  })
})

it("leaves no half of an invoice that an assistant writes", async () => {
  await expect(writeNewInvoice(join(dir, "invoice.pdf"), fullDisk())).rejects.toThrow("ENOSPC")
  expect(await readdir(dir)).toEqual([])
  await writeNewInvoice(path, "new")
  await expect(writeNewInvoice(path, "other")).rejects.toThrow("EEXIST")
  expect(await readFile(path, "utf8")).toBe("new")
})
