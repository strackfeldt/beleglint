// What Saxon, which the KoSIT validator uses, takes for a digit, a word character and an upper-case
// letter, for every code point. Its tables are older than those of JavaScript, which also change with
// the browser and the version of Node.
//
//   node --conditions=source src/characters.ts           compares all code points (exit code 1 if one differs)
//   node --conditions=source src/characters.ts --write   writes packages/core/src/fast/characters.ts
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { fetchAsset, CACHE, KOSIT_VALIDATOR } from "./kosit.ts"

const DIR = join(CACHE, "characters")
const TARGET = fileURLToPath(new URL("../../core/src/fast/characters.ts", import.meta.url))
const CLASSES = ["d", "D", "w", "W", "s", "S", "i", "I", "c", "C"]
const CASES = ["upper-case", "lower-case"]

type Range = readonly [from: number, to: number]
/** Without surrogates and what XML does not allow. */
const ALL: ReadonlyArray<Range> = [[9, 10], [13, 13], [32, 0xd7ff], [0xe000, 0xfffd], [0x10000, 0x10ffff]]

const saxon = async (): Promise<ReadonlyMap<string, ReadonlyArray<string>>> => {
  mkdirSync(DIR, { recursive: true })
  writeFileSync(join(DIR, "a.xml"), "<a/>")
  const line = (name: string, value: string) => `<xsl:text>&#10;${name} </xsl:text><xsl:value-of select="${value}" separator=" "/>`
  writeFileSync(
    join(DIR, "characters.xsl"),
    `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="text"/>
<xsl:variable name="all" select="${ALL.map(([a, b]) => `${a} to ${b}`).join(", ")}"/>
<xsl:template match="/">${CLASSES.map((c) => line(c, `$all[matches(codepoints-to-string(.), '^\\${c}$')]`)).join("")}${CASES.map((f) =>
      line(f, `for $c in $all, $s in codepoints-to-string($c) return if (codepoint-equal(${f}($s), $s)) then () else $c || ':' || string-join(string-to-codepoints(${f}($s)) ! string(.), '+')`),
    ).join("")}</xsl:template></xsl:stylesheet>`,
  )
  const jar = await fetchAsset(KOSIT_VALIDATOR.repo, KOSIT_VALIDATOR.tag, /-standalone\.jar$/)
  const java = process.env.JAVA ?? (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin/java") : "java")
  execFileSync(java, ["-cp", jar, "net.sf.saxon.Transform", `-s:${join(DIR, "a.xml")}`, `-xsl:${join(DIR, "characters.xsl")}`, `-o:${join(DIR, "out.txt")}`], { stdio: ["ignore", "ignore", "inherit"] })
  return new Map(
    readFileSync(join(DIR, "out.txt"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => [l.slice(0, l.indexOf(" ")), l.slice(l.indexOf(" ") + 1).split(" ")]),
  )
}

const found = await saxon()
const mapped = new Map(CASES.map((f) => [f, new Map(found.get(f)!.map((x) => [Number(x.split(":")[0]), String.fromCodePoint(...x.split(":")[1]!.split("+").map(Number))]))]))

if (process.argv.includes("--write")) {
  const ranges = (points: ReadonlyArray<number>, joins: (between: number) => boolean = () => false): Range[] => {
    const out: Array<[number, number]> = []
    for (const c of points) {
      const last = out.at(-1)
      if (last && (c === last[1] + 1 || (c === last[1] + 2 && joins(c - 1)))) last[1] = c
      else out.push([c, c])
    }
    return out
  }
  const encode = (list: ReadonlyArray<Range>): string => {
    let end = 0
    return list
      .flatMap(([a, b]) => {
        const pair = [a - end, b - a]
        end = b
        return pair
      })
      .map((n) => n.toString(36))
      .join(" ")
      .replace(/ 0(?= |$)/g, " ")
  }
  const [upper, lower] = CASES.map((f) => mapped.get(f)!) as [Map<number, string>, Map<number, string>]
  for (const [m, js] of [[upper, (s: string) => s.toUpperCase()], [lower, (s: string) => s.toLowerCase()]] as const)
    for (const [c, to] of m) if (js(String.fromCodePoint(c)) !== to) throw new Error(`U+${c.toString(16)}: JavaScript maps it otherwise`)
  const digits = ranges(found.get("d")!.map(Number))
  const words = ranges(found.get("w")!.map(Number))
  writeFileSync(
    TARGET,
    `// Written by packages/conformance/src/characters.ts from what Saxon does, for every code point.
// Ranges in base 36: how far each begins after the end of the one before, and how much longer than 1 it is.
export const DIGITS = "${encode(digits)}"
export const WORDS = "${encode(words)}"
/** What fn:upper-case changes. JavaScript changes more, but these in the same way. Upper-case letters between them are in it, too. */
export const TO_UPPER = "${encode(ranges([...upper.keys()], (c) => lower.has(c)))}"
/** What fn:lower-case changes; with lower-case letters between them. */
export const TO_LOWER = "${encode(ranges([...lower.keys()], (c) => upper.has(c)))}"
`,
  )
  console.log(`${digits.length} ranges of digits, ${words.length} of word characters: ${TARGET}`)
  process.exit(0)
}

const { lowerCase, translatePattern, upperCase } = await import("../../core/src/fast/text.ts")
let wrong = 0
const report = (what: string, points: ReadonlyArray<number>) => {
  wrong += points.length
  if (points.length) console.log(`${what}: ${points.length} different: ${points.slice(0, 10).map((c) => `U+${c.toString(16).toUpperCase()}`).join(" ")}`)
}
const all = ALL.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i))
for (const c of CLASSES)
  // Alone and in a class; a complement cannot always be written there.
  for (const pattern of [`^\\${c}$`, `^[\\${c}]$`, `^[^\\${c}]$`]) {
    const re = translatePattern(pattern)
    if (!re) {
      console.log(`${pattern} is not translated`)
      continue
    }
    const expected = new Set(found.get(c)!.map(Number))
    report(pattern, all.filter((p) => re.test(String.fromCodePoint(p)) === (expected.has(p) === pattern.startsWith("^[^"))))
  }
for (const [name, f] of [["upper-case", upperCase], ["lower-case", lowerCase]] as const) {
  const expected = mapped.get(name)!
  report(name, all.filter((p) => f(String.fromCodePoint(p)) !== (expected.get(p) ?? String.fromCodePoint(p))))
}
console.log(`characters: ${all.length} code points compared with Saxon, ${wrong} different`)
process.exit(wrong ? 1 : 0)
