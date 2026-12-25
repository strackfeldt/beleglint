// Finds the files that the input "files" names. Whatever it cannot look at is an error or a warning:
// an invoice that nobody checked must not look like a valid one.
import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs"
import { isAbsolute, parse } from "node:path"

const windows = process.platform === "win32"
const separators = windows ? /[\\/]+/ : /\/+/
const endsInSeparator = windows ? /[\\/]$/ : /\/$/

/** Not path.join(): it shortens link/../name to name, which is another file if "link" is a symbolic link. */
const child = (dir, name) => (dir === "" || endsInSeparator.test(dir) ? dir + name : `${dir}/${name}`)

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

/**
 * "*", "?" and "[…]" in the name of a file or directory. All other characters stand for themselves, and
 * unlike in a shell, "*" also finds hidden files.
 */
const toRegExp = (pattern) => {
  const escaped = (character) => character.replace(/[\\\][^-]/, "\\$&")
  // A range that runs backwards, such as z-a, has no characters
  const setOf = (characters) => characters.replace(/(.)-(.)|./gsu, (text, from, to) => (from === undefined ? escaped(text) : from > to ? "" : `${escaped(from)}-${escaped(to)}`))
  const plain = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")
  // In brackets, a "]" that comes first is an ordinary character
  const source = pattern.replace(/(\*)|(\?)|\[([!^]?)(\]?[^\]]*)\]|[^*?[]+|\[/g, (text, any, one, not, characters) => {
    if (any) return ".*"
    if (one) return "."
    return characters ? `[${not && "^"}${setOf(characters)}]` : plain(text)
  })
  return new RegExp(`^${source}$`, process.platform === "linux" ? "su" : "sui")
}

/**
 * @param {string[]} lines One path or pattern each
 * @returns {{ files: string[], links: string[] }} The real path of every file, once, and the linked directories that were not searched
 */
export const findFiles = (lines) => {
  const files = new Set()
  /** Links that were not followed, with what was looked for behind them. */
  const links = new Map()
  /** The directories that were searched to the bottom, with what for. */
  const searched = new Set()
  const everything = "" // every .xml and .pdf file
  const key = (dir, wanted) => JSON.stringify([realPath(dir || "."), wanted])

  const read = (dir) => {
    try {
      return readdirSync(dir || ".", { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    } catch (e) {
      throw unreadable(dir || ".", e)
    }
  }
  /** While searching a directory, links are not followed, because they can lead in a circle. Those that a line or a "*" in it names are. */
  const isLinkedDirectory = (entry, path, wanted) => {
    if (!entry.isSymbolicLink() || !isDirectory(path)) return false
    links.set(key(path, wanted), { path, wanted })
    return true
  }

  const expand = (place, segments) => {
    const [segment, ...rest] = segments
    if (segment === undefined) return [place || "."]
    if (segment === "**") {
      if (rest[0] === "**") return expand(place, rest)
      if (!isDirectory(place)) return []
      const wanted = rest.join("/")
      searched.add(key(place, wanted))
      const deeper = read(place).flatMap((entry) => {
        const path = child(place, entry.name)
        if (entry.isDirectory()) return expand(path, segments)
        return isLinkedDirectory(entry, path, wanted) || rest.length ? [] : [path]
      })
      return [...expand(place, rest), ...deeper]
    }
    if (!/[*?[]/.test(segment)) {
      const path = child(place, segment)
      return exists(path) ? expand(path, rest) : []
    }
    if (!isDirectory(place)) return []
    const pattern = toRegExp(segment)
    // The name itself counts, too: it may look like a pattern.
    return read(place).flatMap(({ name }) => (name === segment || pattern.test(name) ? expand(child(place, name), rest) : []))
  }

  /** Like beleglint itself, but the action has to know how many results to expect. */
  const search = (dir) => {
    searched.add(key(dir, everything))
    return read(dir).flatMap((entry) => {
      const path = child(dir, entry.name)
      if (entry.isDirectory()) return search(path)
      return isLinkedDirectory(entry, path, everything) || !/\.(xml|pdf)$/i.test(entry.name) ? [] : [path]
    })
  }

  for (const line of lines) {
    const { root } = parse(line)
    const found = expand(root, line.slice(root.length).split(separators).filter(Boolean))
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
  // A search for everything also finds what is wanted, unless that is no invoice or ".." leads out of the directory.
  const isWithin = (wanted) => /\.(xml|pdf)$/i.test(wanted) && !wanted.split("/").includes("..")
  const isSearched = ([same, { path, wanted }]) => searched.has(same) || (isWithin(wanted) && searched.has(key(path, everything)))
  return { files: [...files], links: [...links].filter((link) => !isSearched(link)).map(([, { path }]) => path) }
}
