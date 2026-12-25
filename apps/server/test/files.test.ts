// Which files the action checks. Random small directory trees are compared with a second, simple
// implementation that knows the tree from memory: no invoice may be left out without a word.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { findFiles } from "../action/files.mjs"

let base: string
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "beleglint-files-")))
})
afterAll(() => rmSync(base, { recursive: true }))

type Node = Directory | "file" | { readonly link: Directory }
interface Directory {
  readonly entries: Map<string, Node>
  readonly parent?: Directory
  readonly path: string
}
const isDirectory = (node: Node): node is Directory => typeof node === "object" && "entries" in node

/** The same numbers for the same seed. */
const randomOf = (seed: number) => {
  let state = seed
  const below = (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 2 ** 32) * n)
  }
  return { below, pick: <T>(all: readonly T[]) => all[below(all.length)]! }
}
type Random = ReturnType<typeof randomOf>

const characters = ["a", "a", "b", "b", "c", "\\", "[", "]", "{", "}", ",", ".", "!", "-", "(", ")", "*", "?"]
const randomName = ({ below, pick }: Random) => {
  const name = Array.from({ length: 1 + below(4) }, () => pick(characters)).join("")
  return /^\.*$/.test(name) ? `${name}a` : name
}
const grow = (random: Random, directory: Directory, all: Directory[], depth: number) => {
  mkdirSync(directory.path)
  all.push(directory)
  for (let i = random.below(5) + 1; i > 0; i--) {
    const what = random.below(10)
    const name = randomName(random) + (what < 5 ? random.pick([".xml", ".xml", ".pdf", ".txt"]) : what === 5 ? ".xml" : "")
    if (directory.entries.has(name)) continue
    const path = `${directory.path}/${name}`
    if (what < 5) {
      directory.entries.set(name, "file")
      writeFileSync(path, "")
    } else if (what < 8 && depth < 3) {
      const child: Directory = { entries: new Map(), parent: directory, path }
      directory.entries.set(name, child)
      grow(random, child, all, depth + 1)
    } else {
      const link = random.pick(all) // also a directory above, which is a circle
      directory.entries.set(name, { link })
      symlinkSync(link.path, path)
    }
  }
}

/** Character by character, unlike the action. */
const fits = (name: string, pattern: string): boolean => {
  if (pattern === "") return name === ""
  if (pattern[0] === "*") return fits(name, pattern.slice(1)) || (name !== "" && fits(name.slice(1), pattern))
  if (pattern[0] === "[") {
    const start = "!^".includes(pattern[1] ?? " ") ? 2 : 1
    const end = pattern.indexOf("]", start + 1) // a "]" that comes first belongs to the set
    if (end > 0) {
      const set = pattern.slice(start, end)
      let inside = false
      for (let i = 0; i < set.length; i++) {
        if (set[i + 1] === "-" && i + 2 < set.length) {
          inside ||= name !== "" && name[0]! >= set[i]! && name[0]! <= set[i + 2]!
          i += 2
        } else inside ||= name[0] === set[i]
      }
      return name !== "" && inside === (start === 1) && fits(name.slice(1), pattern.slice(end + 1))
    }
  }
  return name !== "" && (pattern[0] === "?" || pattern[0] === name[0]) && fits(name.slice(1), pattern.slice(1))
}

const isInvoice = (name: string) => /\.(xml|pdf)$/i.test(name)
/** A file, and the links that lead to it although no line names them. */
interface Wanted {
  readonly file: string
  readonly links: readonly string[]
}
const within = (directory: Directory, links: readonly string[], depth: number): Wanted[] =>
  [...directory.entries].flatMap(([name, node]) => {
    if (node === "file") return isInvoice(name) ? [{ file: `${directory.path}/${name}`, links }] : []
    if (isDirectory(node)) return within(node, links, depth)
    return depth ? within(node.link, [...links, node.link.path], depth - 1) : []
  })

class OutsideOfTree extends Error {}
/** Everything that a line can mean, also behind links that the action does not follow (two at most). */
const meant = (node: Node, file: string, segments: readonly string[], links: readonly string[], depth = 2): Wanted[] => {
  const [segment, ...rest] = segments
  const directory = node === "file" ? undefined : isDirectory(node) ? node : node.link
  if (segment === undefined) return directory ? within(directory, links, depth) : [{ file, links }]
  if (!directory) return []
  if (segment === "..") {
    if (!directory.parent) throw new OutsideOfTree()
    return meant(directory.parent, "", rest, links, depth)
  }
  const deeper = [...directory.entries]
  const into = (name: string, next: Node, left: readonly string[], more: readonly string[], d: number) => meant(next, `${directory.path}/${name}`, left, more, d)
  if (segment === "**")
    return [
      ...meant(directory, "", rest, links, depth),
      ...deeper.flatMap(([name, next]) => {
        if (next === "file") return rest.length ? [] : into(name, next, [], links, depth)
        if (isDirectory(next)) return into(name, next, segments, links, depth)
        return depth ? into(name, next, segments, [...links, next.link.path], depth - 1) : []
      }),
    ]
  return deeper.flatMap(([name, next]) => {
    if (name !== segment && !fits(name, segment)) return []
    // The action does not see this name if it is behind a link that was not followed, so either link may be in a warning.
    const more = links.length && typeof next === "object" && "link" in next ? [...links, next.link.path] : links
    return into(name, next, rest, more, depth)
  })
}

/** A line made from a path that exists, with some of its names turned into patterns. */
const randomLine = (random: Random, root: Directory): string => {
  const segments: string[] = []
  let place: Directory | undefined = root
  while (place && segments.length < 12 && random.below(5)) {
    if (!place.entries.size) break
    const [name, node]: [string, Node] = random.pick([...place.entries])
    const at = random.below(name.length)
    segments.push(
      random.pick([name, name, "*", "**", `*${name.slice(at)}`, `${name.slice(0, at)}*`, `${name.slice(0, at)}?${name.slice(at + 1)}`, `${name.slice(0, at)}[${name[at]}]${name.slice(at + 1)}`, `${name.slice(0, at)}[!z]${name.slice(at + 1)}`]),
    )
    place = node === "file" ? undefined : isDirectory(node) ? node : node.link
    if (place?.parent && place !== root && !random.below(8)) {
      segments.push("..")
      place = place.parent
    }
  }
  return segments.join("/")
}

/** Lines that meet at a link: one searches above it, the other where it leads. */
const linesAtLink = (random: Random, root: Directory, all: readonly Directory[]): string[] => {
  const links = all.flatMap((directory) => [...directory.entries.values()].flatMap((node) => (typeof node === "object" && "link" in node && node.link !== root ? [[directory.path, node.link.path]] : [])))
  if (!links.length) return []
  const [above, target] = random.pick(links).map((path) => path.slice(root.path.length + 1))
  const rest = () => random.pick(["", "/*.xml", "/**/*.xml", "/**/../*.xml", "/**/../*/*.xml"])
  return [`${above}${rest()}`, `${target}${rest()}`]
}

describe.skipIf(process.platform === "win32")("the files that the action checks", () => {
  it("are all that a simple reference finds, or a warning names the link", () => {
    let compared = 0
    let warned = 0
    for (let seed = 1; seed <= 2000; seed++) {
      const random = randomOf(seed)
      const root: Directory = { entries: new Map(), path: `${base}/${seed}` }
      const all: Directory[] = []
      grow(random, root, all, 0)
      const lines = random.below(3) ? [] : linesAtLink(random, root, all)
      if (!lines.length) lines.push(...Array.from({ length: 1 + random.below(3) }, () => randomLine(random, root)))
      const about = `seed ${seed}: ${JSON.stringify(lines)}`
      let wanted: Wanted[][]
      try {
        wanted = lines.map((line) => meant(root, "", line.split("/").filter(Boolean), []))
      } catch (e) {
        if (e instanceof OutsideOfTree) continue // a link to the top, and then ".."
        throw e
      }
      const expected = new Set(wanted.flat().filter(({ links }) => !links.length).map(({ file }) => file))
      const run = () => findFiles(lines.map((line) => `${root.path}/${line}`))
      if (wanted.some((all) => !all.some(({ links }) => !links.length))) {
        expect(run, about).toThrow(/^(No file matches|There are no \.xml)/)
        continue
      }
      const { files, links } = run()
      const reported = new Set(links.map((link: string) => realpathSync.native(link)))
      expect(files.toSorted(), about).toEqual([...expected].sort())
      // Behind a link, only .xml and .pdf count, as in a directory that a line names.
      for (const { file, links: through } of wanted.flat())
        if (!expected.has(file) && isInvoice(file)) expect(through.some((link) => reported.has(link)), `${about}: nothing says that ${file} is not checked`).toBe(true)
      compared++
      if (links.length) warned++
    }
    // Most trees must lead to files, and enough of them to links
    expect(compared).toBeGreaterThan(1000)
    expect(warned).toBeGreaterThan(100)
  })

  it("tells a backslash in a name from a separator", () => {
    mkdirSync(join(base, "slash/archive\\"), { recursive: true })
    for (const name of ["archive\\/invoice.xml", "archive\\invoice.xml"]) writeFileSync(`${base}/slash/${name}`, "")
    for (const line of ["archive\\", "archive*/invoice.xml", "archive\\/*"]) expect(findFiles([`${base}/slash/${line}`]).files, line).toEqual([`${base}/slash/archive\\/invoice.xml`])
  })

  it("takes braces for ordinary characters", () => {
    mkdirSync(join(base, "braces/mixed"), { recursive: true })
    for (const name of ["a", "{a,b}"]) writeFileSync(`${base}/braces/mixed/${name}.xml`, "")
    expect(findFiles([`${base}/braces/mix*/{a,b}.xml`]).files).toEqual([`${base}/braces/mixed/{a,b}.xml`])
    expect(() => findFiles([`${base}/braces/mixed/{a,c}.xml`])).toThrow("No file matches")
  })

  it("warns about a linked directory until all of it is searched", () => {
    mkdirSync(join(base, "warn/archive/deep"), { recursive: true })
    mkdirSync(join(base, "warn/invoices"))
    for (const name of ["archive/a.xml", "archive/deep/invalid.xml", "invoices/b.xml"]) writeFileSync(`${base}/warn/${name}`, "")
    symlinkSync("../archive", `${base}/warn/invoices/link`)
    const links = (...lines: string[]) => findFiles(lines.map((line) => `${base}/warn/${line}`)).links
    const link = [`${base}/warn/invoices/link`]
    for (const lines of [["invoices/"], ["invoices/", "archive/*.xml"], ["invoices/", "archive/**/a.xml"], ["invoices/**/*.xml", "archive/*.xml"]]) expect(links(...lines), String(lines)).toEqual(link)
    for (const lines of [["invoices/", "archive"], ["invoices/link", "invoices/"], ["invoices/**/*.xml", "invoices/link"], ["invoices/**/*.xml", "archive/**/*.xml"]]) expect(links(...lines), String(lines)).toEqual([])
    // Behind the link, ".." leads to files that a search of the directory itself does not find.
    mkdirSync(join(base, "warn/upwards"))
    for (const name of ["upwards/c.xml", "d.xml"]) writeFileSync(`${base}/warn/${name}`, "")
    symlinkSync("../archive/deep", `${base}/warn/upwards/link`)
    expect(links("upwards/**/../*.xml", "upwards/", "archive/deep")).toEqual([`${base}/warn/upwards/link`])
    expect(links("upwards/**/../*.xml", "upwards/", "archive/deep", "archive/deep/**/../*.xml")).toEqual([])
  })
})
