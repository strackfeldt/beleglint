// Finds the files that the input "files" names. Whatever it cannot look at is an error or a warning:
// an invoice that nobody checked must not look like a valid one.
import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs"
import { isAbsolute, matchesGlob, parse } from "node:path"

const windows = process.platform === "win32"
const separators = windows ? /[\\/]+/ : /\/+/

/** Not path.join(): it shortens link/../name to name, which is another file if "link" is a symbolic link. */
const child = (dir, name) => (dir === "" || /[\\/]$/.test(dir) ? dir + name : `${dir}/${name}`)

/** Where a file really is. If that cannot be found out, checking the file will say why. */
export const realPath = (file) => {
  try {
    return realpathSync.native(file)
  } catch {
    return isAbsolute(file) ? file : `${process.cwd()}/${file}`
  }
}

const unreadable = (path, e) => new Error(`"${path}" could not be read: ${e.code ?? e.message}`)

const exists = (path) => {
  try {
    lstatSync(path)
    return true
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return false
    throw unreadable(path, e)
  }
}

/** Follows links. Undefined for a link that leads nowhere. */
const statOf = (path) => {
  try {
    return statSync(path)
  } catch (e) {
    if (e.code === "ENOENT") return undefined
    throw unreadable(path, e)
  }
}
const isDirectory = (path) => statOf(path || ".")?.isDirectory() ?? false

/** a{b,c}d is abd and acd. Other braces, such as {1..3}, are left for matchesGlob. */
const withoutBraces = (pattern) => {
  const match = /\{([^{}]*,[^{}]*)\}/.exec(pattern)
  if (!match) return [pattern]
  return match[1].split(",").flatMap((part) => withoutBraces(pattern.slice(0, match.index) + part + pattern.slice(match.index + match[0].length)))
}

/** The name itself, or a pattern for it. Unlike in a shell, "*" also stands for hidden files and for a backslash. */
const matches = (name, pattern) => {
  if (name === pattern) return true
  const plain = (text) => (windows ? text : text.replaceAll("\\", "\u0001"))
  return [name, name.replace(/^\./, "\u0001")].some((text) => matchesGlob(plain(text), plain(pattern)))
}

/**
 * @param {string[]} lines One path or pattern each
 * @returns {{ files: string[], links: string[] }} The real path of every file, once, and the linked directories that were not searched
 */
export const findFiles = (lines) => {
  const files = new Set()
  const searched = new Set()
  const links = new Set()

  const read = (dir) => {
    searched.add(realPath(dir || "."))
    try {
      return readdirSync(dir || ".", { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    } catch (e) {
      throw unreadable(dir || ".", e)
    }
  }
  /** While searching a directory, links are not followed, because they can lead in a circle. Those that a line or a "*" in it names are. */
  const isLinkedDirectory = (entry, path) => {
    if (!entry.isSymbolicLink() || !isDirectory(path)) return false
    links.add(path)
    return true
  }

  const expand = (place, segments) => {
    const [segment, ...rest] = segments
    if (segment === undefined) return [place || "."]
    if (segment === "**") {
      if (rest[0] === "**") return expand(place, rest)
      if (!isDirectory(place)) return []
      const deeper = read(place).flatMap((entry) => {
        const path = child(place, entry.name)
        if (entry.isDirectory()) return expand(path, segments)
        return isLinkedDirectory(entry, path) || rest.length ? [] : [path]
      })
      return [...expand(place, rest), ...deeper]
    }
    if (!/[*?[\]{}()]/.test(segment)) {
      const path = child(place, segment)
      return exists(path) ? expand(path, rest) : []
    }
    if (!isDirectory(place)) return []
    return read(place).flatMap(({ name }) => (matches(name, segment) ? expand(child(place, name), rest) : []))
  }

  /** Like beleglint itself, but the action has to know how many results to expect. */
  const search = (dir) =>
    read(dir).flatMap((entry) => {
      const path = child(dir, entry.name)
      if (entry.isDirectory()) return search(path)
      return isLinkedDirectory(entry, path) || !/\.(xml|pdf)$/i.test(entry.name) ? [] : [path]
    })

  for (const line of lines) {
    const found = withoutBraces(line).flatMap((pattern) => {
      const { root } = parse(pattern)
      return expand(root, pattern.slice(root.length).split(separators).filter(Boolean))
    })
    if (exists(line)) found.push(line) // a name may look like a pattern
    if (!found.length) throw new Error(`No file matches "${line}".`)
    const all = found.flatMap((path) => (isDirectory(path) ? search(path) : [path]))
    if (!all.length) throw new Error(`There are no .xml or .pdf files in "${line}".`)
    for (const path of all) {
      const stat = statOf(path)
      // Reading a named pipe could wait forever
      if (stat && !stat.isFile()) throw new Error(`"${path}" is not a regular file.`)
      files.add(realPath(path))
    }
  }
  return { files: [...files], links: [...links].filter((link) => !searched.has(realPath(link))) }
}
