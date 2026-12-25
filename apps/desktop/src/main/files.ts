import { readdir, readFile, stat, writeFile } from "node:fs/promises"
import { extname, isAbsolute, join } from "node:path"

const isInvoice = (path: string) => [".xml", ".pdf"].includes(extname(path).toLowerCase())
const MAX_BYTES = 100 * 1024 * 1024

export const readInvoice = async (path: string): Promise<Uint8Array> => {
  if (!isAbsolute(path)) throw new Error("Give an absolute path.")
  if (!isInvoice(path)) throw new Error("Only .xml and .pdf files can be checked.")
  const { size, isFile } = await stat(path).then((s) => ({ size: s.size, isFile: s.isFile() }))
  if (!isFile) throw new Error("This is not a regular file.") // reading a named pipe could wait forever
  if (size > MAX_BYTES) throw new Error("The file is larger than 100 MB.")
  return new Uint8Array(await readFile(path))
}

/** Never replaces a file: an assistant chooses the path, and nobody has confirmed it. */
export const writeNewInvoice = async (path: string, xml: string) => {
  if (!isAbsolute(path) || extname(path).toLowerCase() !== ".xml") throw new Error("Give an absolute path that ends in .xml.")
  await writeFile(path, xml, { flag: "wx" })
}

export const expand = async (paths: ReadonlyArray<string>): Promise<string[]> => {
  const files = await Promise.all(
    paths.map(async (path) => {
      const isDirectory = await stat(path).then((s) => s.isDirectory(), () => false)
      if (!isDirectory) return [path] // whatever is wrong with it is reported when it is checked
      const entries = await readdir(path, { recursive: true, withFileTypes: true })
      return entries.filter((e) => e.isFile() && isInvoice(e.name)).map((e) => join(e.parentPath, e.name)).sort()
    }),
  )
  return [...new Set(files.flat())]
}
