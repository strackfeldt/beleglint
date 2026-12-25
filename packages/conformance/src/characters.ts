// What Saxon, which the KoSIT validator uses, takes for a digit, a word character and an upper-case
// letter, and what Xerces allows in names, for every code point. Their tables are older than those of JavaScript, which also change with
// the browser and the version of Node.
//
//   node --conditions=source src/characters.ts           compares all code points (exit code 1 if one differs)
//   node --conditions=source src/characters.ts --write   writes packages/core/src/fast/characters.ts
//
// Beyond U+FFFF, Xerces decides about a name by the first half of the pair, which 1024 characters share.
// Of these, the first, the last and one between are asked for; with --all, every one (some minutes).
import { execFile, execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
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

/** Characters that can begin a name, and those that can follow. */
type Names = readonly [starts: ReadonlySet<number>, parts: ReadonlySet<number>]
const VERSIONS = ["1.0", "1.1"] as const
const BLOCK = 1024
/** Of the characters beyond 16 bits, those that are asked for. */
const beyond = (block: number): number[] =>
  process.argv.includes("--all") ? Array.from({ length: BLOCK }, (_, i) => block + i) : [block, block + BLOCK / 2, block + BLOCK - 1]
const NAMES_ASKED = [...Array.from({ length: 0xd800 - 0x80 }, (_, i) => 0x80 + i), ...Array.from({ length: 0xfffe - 0xe000 }, (_, i) => 0xe000 + i), ...Array.from({ length: 1024 }, (_, i) => beyond(0x10000 + i * BLOCK)).flat()]

/** Asks the parser of Java, with which KoSIT's validator reads documents, by way of Saxon. */
const xerces = async (): Promise<ReadonlyMap<string, Names>> => {
  const jar = await fetchAsset(KOSIT_VALIDATOR.repo, KOSIT_VALIDATOR.tag, /-standalone\.jar$/)
  const java = process.env.JAVA ?? (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin/java") : "java")
  // Many at once; if a parser rejects them, halves of them, until it is clear which ones it means.
  writeFileSync(
    join(DIR, "names.xsl"),
    `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:f="urn:f"><xsl:output method="text"/>
<xsl:param name="version"/><xsl:param name="before"/><xsl:param name="file"/>
<xsl:function name="f:allowed" as="xs:string*"><xsl:param name="names" as="xs:string*"/>
<xsl:variable name="ok" as="xs:boolean"><xsl:try select="deep-equal(parse-xml('&lt;?xml version=&quot;' || $version || '&quot;?>&lt;a>' || string-join($names ! ('&lt;' || . || '/>')) || '&lt;/a>')/*/*/name(), $names)"><xsl:catch select="false()"/></xsl:try></xsl:variable>
<xsl:variable name="half" select="count($names) idiv 2"/>
<xsl:sequence select="if ($ok) then $names else if ($half = 0) then () else (f:allowed(subsequence($names, 1, $half)), f:allowed(subsequence($names, $half + 1)))"/></xsl:function>
<xsl:template match="/"><xsl:for-each-group select="tokenize(unparsed-text($file), ' ') ! ($before || codepoints-to-string(xs:integer(.)))" group-adjacent="(position() - 1) idiv 256">
<xsl:value-of select="f:allowed(current-group()) ! (string-to-codepoints(.)[last()] || ' ')" separator=""/></xsl:for-each-group></xsl:template></xsl:stylesheet>`,
  )
  // Four at a time.
  const size = Math.ceil(NAMES_ASKED.length / 4)
  const ask = async (version: string, before: string): Promise<ReadonlySet<number>> => {
    const parts = await Promise.all(
      [0, 1, 2, 3].map(async (i) => {
        const file = join(DIR, `names-${i}.txt`)
        writeFileSync(file, NAMES_ASKED.filter((_, n) => n % 4 === i && n < size * 4).join(" "))
        const run = await promisify(execFile)(java, ["-cp", jar, "net.sf.saxon.Transform", `-s:${join(DIR, "a.xml")}`, `-xsl:${join(DIR, "names.xsl")}`, `version=${version}`, `before=${before}`, `file=file://${file}`], { maxBuffer: 1 << 28 })
        return run.stdout.trim().split(/\s+/).filter(Boolean).map(Number)
      }),
    )
    return new Set(parts.flat())
  }
  const out = new Map<string, Names>()
  for (const v of VERSIONS) out.set(v, [await ask(v, ""), await ask(v, "a")])
  return out
}

const found = await saxon()
const names = await xerces()
const mapped = new Map(CASES.map((f) => [f, new Map(found.get(f)!.map((x) => [Number(x.split(":")[0]), String.fromCodePoint(...x.split(":")[1]!.split("+").map(Number))]))]))

if (process.argv.includes("--write")) {
  const ranges = (points: ReadonlyArray<number>): Range[] => {
    const out: Array<[number, number]> = []
    for (const c of points) {
      const last = out.at(-1)
      if (last && c === last[1] + 1) last[1] = c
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
  /** Runs of characters that change by the same distance: after how many, how many, how far apart, and by how much. */
  const changes = (f: string): string => {
    const runs: Array<{ from: number; count: number; step: number; by: number }> = []
    for (const [c, to] of mapped.get(f)!) {
      if ([...to].length > 1) continue
      const by = to.codePointAt(0)! - c
      const last = runs.at(-1)
      const step = last && c - (last.from + (last.count - 1) * last.step)
      if (last && last.by === by && (last.count === 1 ? step! <= 2 : step === last.step)) runs[runs.length - 1] = { ...last, step: step!, count: last.count + 1 }
      else runs.push({ from: c, count: 1, step: 1, by })
    }
    let end = 0
    return runs
      .map(({ from, count, step, by }) => {
        const run = [from - end, count, step, by].map((n) => n.toString(36)).join(",")
        end = from
        return run
      })
      .join(" ")
  }
  const longer = (f: string) => [...mapped.get(f)!].filter(([, to]) => [...to].length > 1).map(([c, to]) => [c, ...[...to].map((x) => x.codePointAt(0)!)].map((n) => n.toString(36)).join(",")).join(" ")
  const digits = ranges(found.get("d")!.map(Number))
  const words = ranges(found.get("w")!.map(Number))
  const [starts, parts] = names.get("1.0")!.map((s) => [...s].sort((a, b) => a - b)) as [number[], number[]]
  if (parts.some((c) => c > 0xffff)) throw new Error("Xerces allows names beyond U+FFFF in XML 1.0")
  writeFileSync(
    TARGET,
    `// Written by packages/conformance/src/characters.ts from what Saxon does, for every code point.
// Ranges in base 36: how far each begins after the end of the one before, and how much longer than 1 it is.
export const DIGITS = "${encode(digits)}"
export const WORDS = "${encode(words)}"
/** What fn:upper-case changes: how far a run begins after the one before, its length, its steps, and how far each character moves. */
export const TO_UPPER = "${changes("upper-case")}"
/** Characters that become several. */
export const TO_UPPER_LONGER = "${longer("upper-case")}"
export const TO_LOWER = "${changes("lower-case")}"
export const TO_LOWER_LONGER = "${longer("lower-case")}"
/** With what a name can begin in XML 1.0, apart from ASCII, and what else can follow. */
export const NAME_STARTS = "${encode(ranges(starts))}"
export const NAME_MORE = "${encode(ranges(parts.filter((c) => !names.get("1.0")![0].has(c))))}"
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
// Names, the way that a document is read.
const { parseInput } = await import("../../core/src/input.ts")
await import("../../core/src/eager.ts")
const isRead = (version: string, name: string) => {
  const r = parseInput(`<?xml version="${version}"?><${name}/>`)
  // A line end of XML 1.1 is no error, but ends the name.
  return r.ok && r.value.doc.documentElement?.nodeName === name
}
for (const [version, sets] of names)
  for (const [i, before] of ["", "a"].entries())
    report(
      `XML ${version}, ${i ? "inside" : "at the start of"} a name`,
      NAMES_ASKED.filter((c) => isRead(version, before + String.fromCodePoint(c)) !== sets[i]!.has(c)),
    )
console.log(`names: ${NAMES_ASKED.length} code points compared with Xerces, in XML 1.0 and 1.1`)
console.log(`characters: ${all.length} code points compared with Saxon, ${wrong} different`)
process.exit(wrong ? 1 : 0)
