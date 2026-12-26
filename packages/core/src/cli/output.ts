// What all commands share: untrusted text for the terminal, colours, errors, and files that are written
// completely or not at all.
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { fstatSync, rmSync } from "node:fs"
import { access, chmod, constants, link, lstat, open, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { dirname, join, sep } from "node:path"
import { isatty } from "node:tty"
import { isWhole } from "../fast/text.ts"

/** Invoices and file names are untrusted: keep them on one line, without terminal control or bidi characters. */
export const clean = (text: string) => text.replace(/[\t\n\r\u2028\u2029]\s*/g, " ").replace(/[\p{Cc}\p{Bidi_Control}]/gu, "")

/** The same characters written as references of the format, where the text must stay as it is. */
export const escape = (text: string, reference: (hex: string) => string) =>
  text.replace(/[\x7f-\x9f\u2028\u2029\p{Bidi_Control}]/gu, (c) => reference(c.charCodeAt(0).toString(16).padStart(4, "0")))

const LONG = 1_000_000
/**
 * What JSON.stringify(value, null, 2) gives, in pieces: one text of everything can be too long for JavaScript.
 * @param leaf turns what is not an array or object of its own into something that JSON has
 */
export function* jsonOf(value: unknown, leaf = (v: unknown): unknown => v, indent = ""): Generator<string> {
  const v = leaf(value)
  if (typeof v === "string" && v.length > LONG) {
    // JSON and `escape` can make it six times as long, which can be too long as well.
    yield '"'
    for (let at = 0, end = LONG; at < v.length; at = end, end += LONG) {
      while (end < v.length && !isWhole(v, end)) end++
      yield JSON.stringify(v.slice(at, end)).slice(1, -1)
    }
    return yield '"'
  }
  if (typeof v !== "object" || v === null) return yield JSON.stringify(v) ?? "null"
  const inner = `${indent}  `
  const isArray = Array.isArray(v)
  let before = isArray ? "[\n" : "{\n"
  for (const [key, item] of isArray ? v.entries() : Object.entries(v)) {
    if (item === undefined && !isArray) continue
    yield `${before}${inner}${isArray ? "" : `${JSON.stringify(key)}: `}`
    yield* jsonOf(item, leaf, inner)
    before = ",\n"
  }
  yield before === ",\n" ? `\n${indent}${isArray ? "]" : "}"}` : isArray ? "[]" : "{}"
}

/** Joined to pieces of a useful size. */
export function* chunks(pieces: Iterable<string>): Generator<string> {
  let text: string[] = []
  let length = 0
  for (const piece of pieces) {
    text.push(piece)
    length += piece.length
    if (length < 1_000_000) continue
    yield text.join("")
    text = []
    length = 0
  }
  if (length) yield text.join("")
}

export const print = async (stream: NodeJS.WriteStream, pieces: Iterable<string>): Promise<void> => {
  for (const text of chunks(pieces)) if (!stream.write(text)) await once(stream, "drain")
}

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

const CHECKING = ["--rule-set", "--date", "--peppol", "--download"]
const [ALL, WRITING] = ["read, create and convert", "create and convert"]
const COMMANDS: Readonly<Record<string, string>> = { "--output": ALL, "-o": ALL, "--force": ALL, "--syntax": "create", "--to": "convert", "--allow-differences": "convert", "--max-tags": "read, convert and checking", "--profile": WRITING, "--language": WRITING, "--pages": WRITING }
/** The option that chooses the format has another name in each command. */
const FORMAT: Readonly<Record<string, string>> = { create: "--syntax", convert: "--to" }
/** What parseArgs found wrong. An option that exists elsewhere gets a hint. @param command if there is one */
export const optionError = (e: unknown, command?: string): string => {
  const { message } = e as Error
  const option = /^Unknown option '(--?[\w-]+)'/.exec(message)?.[1] ?? ""
  if (command !== undefined && CHECKING.includes(option)) return `${option} is only for checking, not for "${command}"; use it without a command: beleglint ${option} … <file>`
  if (!Object.hasOwn(COMMANDS, option)) return message
  const owners = COMMANDS[option]!
  if (command === undefined) return `${option} is only for ${owners}; the command must be the first word: beleglint ${owners.split(/,? /)[0]} … <file>`
  const format = Object.values(FORMAT).includes(option) ? FORMAT[command] : undefined
  return `${option} is only for ${owners}, not for "${command}"${format ? `; use ${format} here` : ""}`
}

export const maxTagsError = (value: unknown) => (value === undefined || /^[1-9]\d*$/.test(String(value)) ? undefined : `"${String(value)}" is not a number like 3000000`)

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

/** Whether what is written there appears in a terminal. "-" is standard output. */
export const isTerminal = async (path: string): Promise<boolean> => {
  if (path === "-") return process.stdout.isTTY
  if (!(await stat(path).catch(() => undefined))?.isCharacterDevice()) return false
  const device = await open(path, "w")
  try {
    return isatty(device.fd)
  } finally {
    await device.close()
  }
}

/** Whether both are the same file, whatever links lead to it. "-" is standard output or input. */
export const isSameFile = async (path: string, input: string): Promise<boolean> => {
  const bigint = true
  try {
    const [a, b] = [path === "-" ? fstatSync(1, { bigint }) : await stat(path, { bigint }), input === "-" ? fstatSync(0, { bigint }) : await stat(input, { bigint })]
    return a.isFile() && a.dev === b.dev && a.ino === b.ino
  } catch {
    return false // one of them does not exist
  }
}

/** Writes the whole file or leaves everything as it was. @param result text in pieces, not a single one, or a file */
export const writeTarget = async (path: string, result: Iterable<string> | Uint8Array, force: boolean): Promise<void> => {
  const kind = await checkTarget(path, force)
  const content = result instanceof Uint8Array ? result : chunks(result)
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
