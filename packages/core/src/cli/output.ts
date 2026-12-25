// What all commands share: untrusted text for the terminal, colours, errors, and files that are written
// completely or not at all.
import { randomUUID } from "node:crypto"
import { rmSync } from "node:fs"
import { access, chmod, constants, link, lstat, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { dirname, join, sep } from "node:path"

/** Invoices and file names are untrusted: keep them on one line, without terminal control or bidi characters. */
export const clean = (text: string) => text.replace(/[\t\n\r\u2028\u2029]\s*/g, " ").replace(/[\p{Cc}\p{Bidi_Control}]/gu, "")

/** The same characters written as references of the format, where the text must stay as it is. */
export const escape = (text: string, reference: (hex: string) => string) =>
  text.replace(/[\x7f-\x9f\u2028\u2029\p{Bidi_Control}]/gu, (c) => reference(c.charCodeAt(0).toString(16).padStart(4, "0")))

// Node's own check covers NO_COLOR and TERM=dumb.
export const colorsFor = (stream: NodeJS.WriteStream) => {
  const color = stream.isTTY && stream.hasColors()
  const paint = (code: number) => (text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
  return { bold: paint(1), dim: paint(2), red: paint(31), green: paint(32), yellow: paint(33) }
}

export const usageError = (message: string, command = "") => {
  process.stderr.write(`beleglint: ${clean(message)}\nRun "beleglint ${command && `${command} `}--help" for usage.\n`)
  return 2
}

/** @param fileError what to call an error of the file system */
export const errorOf = (e: unknown, fileError = "ReadError"): { readonly name: string; readonly message: string } => {
  const { _tag, code, name, message } = (e instanceof Error ? e : new Error(String(e))) as NodeJS.ErrnoException & { _tag?: string }
  // Node ends file errors with the system call and the path, which is printed already.
  if (code && !_tag) return { name: fileError, message: message.replace(/, \w+(?: '.*')?$/s, "") }
  return { name: _tag?.replace("beleglint/", "") ?? name, message }
}

const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code
const exists = () => Object.assign(new Error("the file already exists; use --force to replace it"), { code: "EEXIST" })

/** join() shortens link/../name to name, which is another file if "link" is a symbolic link. */
export const child = (dir: string, name: string) => {
  const parts = dir.split(sep === "/" ? "/" : /[\\/]/) // on Linux and macOS a name may contain "\\"
  return parts.includes("..") ? `${dir}${parts.at(-1) === "" ? "" : sep}${name}` : join(dir, name)
}

/** Fails if `path` cannot be written, so that nobody waits for a result that has no place. */
export const checkTarget = async (path: string, force: boolean): Promise<"new" | "file" | "special"> => {
  const found = await stat(path).catch((e: unknown) => {
    if (codeOf(e) !== "ENOENT") throw e
  })
  if (!found) {
    await access(dirname(path), constants.W_OK)
    return "new"
  }
  if (found.isDirectory()) throw Object.assign(new Error("this is a directory"), { code: "EISDIR" })
  if (!found.isFile()) return "special" // a pipe or a device such as /dev/null has nothing to lose
  if (!force) throw exists()
  await access(path, constants.W_OK) // replacing the file would not ask for it
  return "file"
}

/** Writes the whole file or leaves everything as it was. */
export const writeTarget = async (path: string, content: string, force: boolean): Promise<void> => {
  const kind = await checkTarget(path, force)
  if (kind === "special") return writeFile(path, content)
  // The file that a symbolic link leads to is replaced, not the link.
  const target = kind === "file" ? await realpath(path) : path
  const temporary = child(dirname(target), `.beleglint-${randomUUID()}.tmp`)
  const signals = ["SIGINT", "SIGTERM"] as const
  const interrupted = (signal: NodeJS.Signals) => {
    try {
      rmSync(temporary, { force: true })
    } finally {
      for (const s of signals) process.off(s, interrupted)
      process.kill(process.pid, signal) // now it ends the run, as it would have without us
    }
  }
  for (const s of signals) process.on(s, interrupted)
  try {
    // Nobody else may read it before it has the permissions of the result.
    await writeFile(temporary, content, { flag: "wx", mode: 0o600, flush: true })
    if (kind === "file") {
      await chmod(temporary, (await stat(target)).mode)
      return await rename(temporary, target)
    }
    await chmod(temporary, 0o666 & ~process.umask()).catch(() => {}) // not every file system has permissions
    try {
      await link(temporary, target)
    } catch (e) {
      if (codeOf(e) === "EEXIST") throw exists()
      // Not every file system has links. A file that another program creates between these two steps is replaced.
      const found = await lstat(target).catch((e: unknown) => {
        if (codeOf(e) !== "ENOENT") throw e
      })
      if (found) throw exists()
      await rename(temporary, target)
    }
  } finally {
    await rm(temporary, { force: true })
    for (const s of signals) process.off(s, interrupted)
  }
}
