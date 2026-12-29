import { randomUUID } from "node:crypto"
import { access, chmod, constants, open, readdir, readFile, realpath, rename, rm, stat } from "node:fs/promises"
import { dirname, extname, isAbsolute, join } from "node:path"

const isInvoice = (path: string) => [".xml", ".pdf"].includes(extname(path).toLowerCase())
const MB = 1024 * 1024
const MAX_BYTES = 100 * MB
/** More is refused when it is drawn. */
const MAX_LOGO_BYTES = 5 * MB

export const readInvoice = (path: string) => read(path, isInvoice, "Only .xml and .pdf files can be checked.")
const isXml = (path: string) => extname(path).toLowerCase() === ".xml"
export const readXml = (path: string) => read(path, isXml, "The invoice must be an .xml file.")
const isPdf = (path: string) => extname(path).toLowerCase() === ".pdf"
export const readPdf = (path: string) => read(path, isPdf, "The pages must come from a .pdf file.")

const isPicture = (path: string) => [".png", ".jpg", ".jpeg"].includes(extname(path).toLowerCase())
/** As a data URL. Whether it really is a picture is checked when it is drawn. */
export const readLogo = async (path: string) => {
  const bytes = await read(path, isPicture, "The logo must be a .png or .jpg file.", MAX_LOGO_BYTES)
  return `data:image/${extname(path).toLowerCase() === ".png" ? "png" : "jpeg"};base64,${Buffer.from(bytes).toString("base64")}`
}

const read = async (path: string, isAllowed: (path: string) => boolean, otherwise: string, max = MAX_BYTES): Promise<Uint8Array> => {
  if (!isAbsolute(path)) throw new Error("Give an absolute path.")
  if (!isAllowed(path)) throw new Error(otherwise)
  const { size, isFile } = await stat(path).then((s) => ({ size: s.size, isFile: s.isFile() }))
  if (!isFile) throw new Error("This is not a regular file.") // reading a named pipe could wait forever
  if (size > max) throw new Error(`The file is larger than ${max / MB} MB.`)
  return new Uint8Array(await readFile(path))
}

/** Writes a file that does not exist yet (`EEXIST` if it does): all of it, or nothing. */
export const writeNew = async (path: string, content: string | Uint8Array, mode = 0o666) => {
  const file = await open(path, "wx", mode)
  try {
    try {
      await file.writeFile(content)
      await file.sync()
    } finally {
      await file.close()
    }
  } catch (e) {
    await rm(path, { force: true }).catch(() => {})
    throw e
  }
}

/** Writes beside the file first and then puts the new one in its place, so that the old one stays if anything fails. */
export const replaceFile = async (path: string, content: string | Uint8Array) => {
  const target = await realpath(path) // a link stays a link
  await access(target, constants.W_OK) // renaming would also replace a file that is write-protected
  const { mode } = await stat(target)
  const written = join(dirname(target), `.beleglint-${randomUUID()}.tmp`)
  await writeNew(written, content, 0o600) // until it is as readable as the old one, it is for nobody else
  try {
    await chmod(written, mode & 0o777)
    await rename(written, target)
  } catch (e) {
    await rm(written, { force: true }).catch(() => {})
    throw e
  }
}

/** Never replaces a file: an assistant chooses the path, and nobody has confirmed it. */
export const writeNewInvoice = async (path: string, content: string | Uint8Array) => {
  checkNewPath(path, typeof content === "string" ? ".xml" : ".pdf")
  await writeNew(path, content)
}
export const checkNewPath = (path: string, extension: ".xml" | ".pdf") => {
  if (!isAbsolute(path) || extname(path).toLowerCase() !== extension) throw new Error(`Give an absolute path that ends in ${extension}.`)
}

/** Also through links, and with other spellings where the file system does not tell them apart. */
export const isSameFile = async (a: string, b: string): Promise<boolean> => {
  const [one, other] = await Promise.all([a, b].map((path) => stat(path, { bigint: true }).catch(() => undefined)))
  return one !== undefined && other !== undefined && one.ino === other.ino && one.dev === other.dev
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
