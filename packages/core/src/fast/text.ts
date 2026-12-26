// Text as XPath sees it, where JavaScript has other rules: what counts as white space, how strings
// are ordered, regular expressions, and how a double is written.
import { DIGITS, NAME_MORE, NAME_STARTS, TO_LOWER, TO_LOWER_LONGER, TO_UPPER, TO_UPPER_LONGER, WORDS } from "./characters.ts"

/** Whether white space in XML: space, tab, carriage return and line feed, and nothing else. */
export const isBlank = (s: string): boolean => !/[^ \t\n\r]/.test(s)

const isBlankCode = (c: number) => c === 32 || c === 10 || c === 13 || c === 9
export const trim = (s: string): string => {
  // Not /\s+$/, which looks at all white space inside again and again.
  let end = s.length
  // The pattern takes a third of the time.
  while (end > 4096 && isBlank(s.slice(end - 4096, end))) end -= 4096
  while (end > 0 && isBlankCode(s.charCodeAt(end - 1))) end--
  let start = 0
  while (start < end && isBlankCode(s.charCodeAt(start))) start++
  return s.slice(start, end)
}

const PART = 65_536
/**
 * Changes a text part by part, which end where they may. For replacements that can be needed at every character:
 * V8 keeps the result of replace() with a pattern as a chain, with 27 bytes for each match, until it is read. A text
 * of 100 MB would take gigabytes. The result of split() and join() is one text.
 */
export const inParts = (s: string, change: (part: string) => string, mayEnd: (s: string, at: number) => boolean = () => true): string => {
  if (s.length <= PART) return change(s)
  const out: string[] = []
  for (let at = 0; at < s.length; ) {
    let end = Math.min(at + PART, s.length)
    while (end < s.length && !mayEnd(s, end)) end++
    out.push(change(s.slice(at, end)))
    at = end
  }
  return out.join("")
}

/** Not between the two halves of a character. */
export const isWhole = (s: string, at: number) => (s.charCodeAt(at) & 0xfc00) !== 0xdc00

/** With spaces instead of tabs and line breaks. */
export const withSpaces = (s: string): string => (/[\t\n]/.test(s) ? inParts(s, (part) => part.split("\t").join(" ").split("\n").join(" ")) : s)

/** Characters of a text that is being changed. */
let codes = new Uint16Array(0)
let ascii = new Uint8Array(0)
/** Only as large as needed, which is little for most invoices. */
const makeRoom = (length: number) => {
  if (length <= codes.length) return
  codes = new Uint16Array(Math.max(1000, 2 * length))
  ascii = new Uint8Array(codes.length)
}
const decoder = new TextDecoder()
/** At most about 10,000 at once. `...` would take far longer. */
export const fromCodes = (codes: Uint8Array | Uint16Array): string => String.fromCharCode.apply(null, codes as unknown as number[])
const textOf = (length: number): string => {
  if (length < 100) return fromCodes(codes.subarray(0, length))
  let all = 0
  for (let i = 0; i < length; i++) all |= ascii[i] = codes[i]!
  if (all < 128) return decoder.decode(ascii.subarray(0, length))
  const out: string[] = []
  for (let i = 0; i < length; i += 8192) out.push(fromCodes(codes.subarray(i, Math.min(i + 8192, length))))
  return out.join("")
}

/** Every line break as "\n", as XML wants it. */
export const lineBreaks = (s: string): string => (s.indexOf("\r") < 0 ? s : inParts(s, (part) => part.split("\r\n").join("\n").split("\r").join("\n"), (s, at) => s.charCodeAt(at) !== 10))

const singleSpaces = (s: string): string => {
  // A part may be longer, but only by white space, of which one is left.
  makeRoom(Math.min(s.length, PART + 1))
  let length = 0
  let wasBlank = false
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    const blank = isBlankCode(c)
    if (!blank || !wasBlank) codes[length++] = blank ? 32 : c
    wasBlank = blank
  }
  return textOf(length)
}

export const normalizeSpace = (s: string): string => {
  // In a long text, each search takes far less time than a look at every character.
  if (s.length > 1000 && s.indexOf("  ") < 0 && s.indexOf("\n") < 0 && s.indexOf("\t") < 0 && s.indexOf("\r") < 0) return s.slice(s.startsWith(" ") ? 1 : 0, s.endsWith(" ") ? -1 : undefined)
  // Nothing to do for a value without white space other than single inner spaces.
  let previous = 32
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 32 || (c === 32 && previous === 32)) {
      const words = inParts(s.length > 1000 ? trim(s) : s, singleSpaces, (s, at) => !isBlankCode(s.charCodeAt(at)))
      const start = words.startsWith(" ") ? 1 : 0
      return words.slice(start, words.length > start && words.endsWith(" ") ? -1 : undefined)
    }
    previous = c
  }
  return previous === 32 && s.length > 0 ? s.slice(0, -1) : s
}

/** By code point. JavaScript orders by UTF-16 units, which puts U+1F600 before U+FF21. */
export const compareText = (a: string, b: string): number => {
  const end = Math.min(a.length, b.length)
  for (let i = 0; i < end; i++) {
    const x = a.charCodeAt(i)
    const y = b.charCodeAt(i)
    if (x === y) continue
    // Units of a surrogate pair belong behind all others.
    const high = (c: number) => (c >= 0xd800 && c < 0xe000 ? c + 0x10000 : c)
    return high(x) < high(y) ? -1 : 1
  }
  return Math.sign(a.length - b.length)
}

/** fn:substring; both bounds are doubles that are rounded already. */
export const substring = (s: string, from: number, length?: number): string => {
  const end = length === undefined ? Infinity : from + length
  // Not a number: no position lies between the bounds.
  if (!(end > 1)) return ""
  const start = Math.max(from - 1, 0)
  if (!(start < s.length)) return ""
  if (!/[\ud800-\udfff]/.test(s)) return s.slice(start, end - 1)
  // Positions count characters, of which some have two halves.
  let at = 0
  let position = 0
  const move = (to: number) => {
    for (; position < to && at < s.length; position++) at += (s.charCodeAt(at) & 0xfc00) === 0xd800 && !isWhole(s, at + 1) ? 2 : 1
    return at
  }
  return s.slice(move(start), move(end - 1))
}

/** A double as text: plain from 0.000001 up to a million, and with an exponent otherwise. */
export const doubleText = (x: number): string => {
  if (Number.isNaN(x)) return "NaN"
  if (!Number.isFinite(x)) return x < 0 ? "-INF" : "INF"
  if (x === 0) return Object.is(x, -0) ? "-0" : "0"
  const digits = String(x)
  const size = Math.abs(x)
  if (size >= 1e-6 && size < 1e6) return digits
  const [, sign, whole, fraction = "", exponent = "0"] = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(digits)!
  const mantissa = (whole! + fraction).replace(/0+$/, "")
  return `${sign}${mantissa[0]}.${mantissa.slice(1) || "0"}E${Number(exponent) + whole!.length - 1}`
}

// XML Schema regular expressions to JavaScript, for the constructs both share. JavaScript also takes
// braces and brackets that mean nothing for themselves, which is an error in XPath.
type Range = readonly [from: number, to: number]
/** Reads what packages/conformance/src/characters.ts writes. */
const rangesOf = (data: string): Range[] => {
  const numbers = data.split(" ").map((n) => parseInt(n || "0", 36))
  const out: Range[] = []
  for (let i = 0, end = 0; i < numbers.length; i += 2) {
    const from = end + numbers[i]!
    end = from + numbers[i + 1]!
    out.push([from, end])
  }
  return out
}
const inside = (ranges: ReadonlyArray<Range>) => ranges.map(([a, b]) => `\\u{${a.toString(16)}}${a === b ? "" : `-\\u{${b.toString(16)}}`}`).join("")
const others = (ranges: ReadonlyArray<Range>): Range[] => {
  const out: Range[] = []
  let next = 0
  for (const [a, b] of ranges) {
    if (a > next) out.push([next, a - 1])
    next = b + 1
  }
  return next <= 0x10ffff ? [...out, [next, 0x10ffff]] : out
}
// The start of a name in XML, and all of a name.
const NAME_START: ReadonlyArray<Range> = [[0x3a, 0x3a], [0x41, 0x5a], [0x5f, 0x5f], [0x61, 0x7a], [0xc0, 0xd6], [0xd8, 0xf6], [0xf8, 0x2ff], [0x370, 0x37d], [0x37f, 0x1fff], [0x200c, 0x200d], [0x2070, 0x218f], [0x2c00, 0x2fef], [0x3001, 0xd7ff], [0xf900, 0xfdcf], [0xfdf0, 0xfffd], [0x10000, 0xeffff]]
const NAME: ReadonlyArray<Range> = [...NAME_START, [0x2d, 0x2e] as const, [0x30, 0x39] as const, [0xb7, 0xb7] as const, [0x300, 0x36f] as const, [0x203f, 0x2040] as const].sort((a, b) => a[0] - b[0])
const SETS: Readonly<Record<string, () => ReadonlyArray<Range>>> = { s: () => [[9, 10], [13, 13], [32, 32]], d: () => rangesOf(DIGITS), w: () => rangesOf(WORDS), i: () => NAME_START, c: () => NAME }
/** The same as far as ASCII goes, for the sets that take time to read. */
const ASCII_SETS: Readonly<Record<string, ReadonlyArray<Range>>> = { d: [[48, 57]], w: [[36, 36], [43, 43], [48, 57], [60, 62], [65, 90], [94, 94], [96, 122], [124, 124], [126, 126]] }
const sets = new Map<string, string>()
/** The characters of \s, \d, \w, \i and \c, and with a capital letter all others, to be put in brackets. */
const setOf = (letter: string, ascii: boolean): string | undefined => {
  const key = ascii ? `ascii ${letter}` : letter
  let set = sets.get(key)
  if (set === undefined) {
    const lower = letter.toLowerCase()
    const ranges = (ascii ? ASCII_SETS[lower] : undefined) ?? SETS[lower]?.()
    if (!ranges) return undefined
    sets.set(key, (set = inside(letter === letter.toLowerCase() ? ranges : others(ranges))))
  }
  return set
}

let xmlName: RegExp | undefined
/**
 * Whether Xerces, which the KoSIT validator uses, allows a name in XML 1.0. It knows the letters of an
 * old Unicode, those of the fourth edition of XML. Only to be asked about names of the fifth.
 */
export const isXmlName = (name: string): boolean => {
  if (/^[\0-\x7f]*$/.test(name)) return true
  if (!xmlName) {
    const start = `A-Z_a-z${inside(rangesOf(NAME_STARTS))}`
    const part = `[${start}][${start}\\-.0-9${inside(rangesOf(NAME_MORE))}]*`
    xmlName = new RegExp(`^${part}(?::${part})?$`, "u")
  }
  return xmlName.test(name)
}

const OTHER = 1
/** Only ASCII is left to JavaScript, whose tables change with its version. */
const mapping = (runs: string, longer: string, change: (s: string) => string) => {
  /** What becomes of a character: 0 if it stays, and OTHER if that takes more than one place. */
  let single: Uint16Array | undefined
  const others = new Map<number, string>()
  const read = () => {
    const out = new Uint16Array(0x10000)
    for (let c = 0; c < 128; c++) out[c] = change(String.fromCharCode(c)).charCodeAt(0)
    const numbers = (s: string) => s.split(" ").filter(Boolean).map((r) => r.split(",").map((n) => parseInt(n, 36)))
    let from = 0
    for (const [gap, count, step, by] of numbers(runs)) {
      from += gap!
      for (let i = 0, c = from; i < count!; i++, c += step!) {
        if (c < 128) continue
        if (c < 0x10000 && c + by! < 0x10000) out[c] = c + by!
        else others.set(c, String.fromCodePoint(c + by!))
        if (others.has(c) && c < 0x10000) out[c] = OTHER
      }
    }
    for (const [c, ...to] of numbers(longer)) {
      others.set(c!, String.fromCodePoint(...to))
      if (c! < 0x10000) out[c!] = OTHER
    }
    return out
  }
  const changed = (part: string): string => {
    // A character becomes up to three.
    makeRoom(3 * part.length)
    let length = 0
    for (let i = 0; i < part.length; i++) {
      const c = part.charCodeAt(i)
      const to = single![c]!
      if (to !== OTHER && (c & 0xfc00) !== 0xd800) {
        codes[length++] = to || c
        continue
      }
      const whole = part.codePointAt(i)!
      const other = others.get(whole)
      if (other !== undefined) for (let k = 0; k < other.length; k++) codes[length++] = other.charCodeAt(k)
      else {
        codes[length++] = c
        if (whole > 0xffff) codes[length++] = part.charCodeAt(i + 1)
      }
      if (whole > 0xffff) i++
    }
    return textOf(length)
  }
  return (s: string): string => {
    if (/^[\0-\x7f]*$/.test(s)) return change(s)
    single ??= read()
    return inParts(s, changed, isWhole)
  }
}
export const upperCase = mapping(TO_UPPER, TO_UPPER_LONGER, (s) => s.toUpperCase())
export const lowerCase = mapping(TO_LOWER, TO_LOWER_LONGER, (s) => s.toLowerCase())

/**
 * Undefined if it is not certain that JavaScript understands the pattern as XPath does. With `ascii`, the
 * result is only for texts in ASCII, and much faster to make if the pattern has a \d or \w.
 */
export const translatePattern = (pattern: string, flags = "", ascii = false): RegExp | undefined => {
  let out = ""
  let inClass = false
  /** Where the characters of the class begin. */
  let start = 0
  /** Whether a range may begin with the last character. */
  let single = false
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!
    // Characters that stand for themselves. A pair of surrogates is one, thanks to the flag `u`.
    if (c < " " && !/[\t\n\r]/.test(c)) return undefined
    // In a class, a hyphen is only clear at its start and end and between two single characters.
    if (inClass && c === "-" && !(start === i || pattern[i + 1] === "]" || (single && pattern[i + 1] !== "-" && !/^\\[sdwicSDWIC]/.test(pattern.slice(i + 1))))) return undefined
    if (!(c >= "\udc00" && c <= "\udfff")) single = inClass && c !== "-" && (pattern[i - 1] !== "-" || i - 1 === start)
    if (c === "\\") {
      const e = pattern[++i]
      if (e === undefined) return undefined
      const set = setOf(e, ascii)
      if (set) {
        single = false
        out += inClass ? set : `[${set}]`
      } else if (e === "-") out += inClass ? "\\-" : "-"
      else if (/[.\\?*+{}()[\]|^$nrt]/.test(e)) out += "\\" + e
      else return undefined
    } else if (inClass) {
      if (c === "[" || (c === "-" && pattern[i + 1] === "[")) return undefined
      if (c === "]") inClass = false
      // Characters that the flag `u` wants escaped are fine as they are in a class.
      out += c
    } else if (c === "[") {
      inClass = true
      out += c
      if (pattern[i + 1] === "^") out += pattern[++i]
      start = i + 1
      if (pattern[i + 1] === "]") return undefined
    } else if (c === ".") out += "[^\\n\\r]"
    else if (c === "{") {
      const quantifier = /^\{\d+(?:,\d*)?\}(?!\?)/.exec(pattern.slice(i, i + 24))?.[0]
      if (!quantifier) return undefined
      out += quantifier
      i += quantifier.length - 1
    } else if (c === "}" || c === "]") return undefined
    else if (c === "(" && pattern[i + 1] === "?") return undefined
    else if (/[?*+]/.test(c) && pattern[i + 1] === "?") return undefined
    else out += c
  }
  try {
    return inClass ? undefined : new RegExp(out, flags + "u")
  } catch {
    return undefined
  }
}

const compiled = new Map<string, RegExp | undefined>()
/** The pattern for finding all matches; undefined if it is not certain what it means. */
export const globalPattern = (pattern: string): RegExp | undefined => {
  if (!compiled.has(pattern)) compiled.set(pattern, translatePattern(pattern, "g"))
  return compiled.get(pattern)
}

/** Payment terms, the only text that official rules split, have a few lines. A list of 100 million would take gigabytes. */
const MAX_PARTS = 1_000_000
export class TooManyPartsError extends Error {
  constructor() {
    super(`the text has more than ${MAX_PARTS.toLocaleString("en")} lines or other parts that the rule looks at one by one`)
  }
}

/** The parts of a text between the matches of a pattern that does not match nothing. */
export const split = (s: string, pattern: RegExp): string[] => {
  const out: string[] = []
  let at = 0
  for (const m of s.matchAll(pattern)) {
    // This one and the last.
    if (out.length + 2 > MAX_PARTS) throw new TooManyPartsError()
    out.push(s.slice(at, m.index))
    at = m.index + m[0].length
  }
  out.push(s.slice(at))
  return out
}

/**
 * Whether a text is an xs:anyURI to KoSIT's validator (Xerces), which reads RFC 2396 and escapes other
 * characters itself. libxml2 decides a few cases differently, such as `http://` and `/?a=[1]`.
 */
export const isAnyURI = (text: string): boolean => {
  const s = trim(text)
  if (s === "") return true
  if (/%(?![0-9A-Fa-f]{2})/.test(s)) return false
  const [, scheme, rest = s] = /^([^:/?#]*):([^]*)$/.exec(s) ?? []
  if (scheme !== undefined && (!/^[A-Za-z][A-Za-z0-9+.-]*$/.test(scheme) || rest === "" || rest[0] === "#")) return false
  const [, authority, path = "", query = "", fragment = ""] = /^(?:\/\/([^/?#]*))?([^?#]*)(\?[^#]*)?(#[^]*)?$/.exec(rest)!
  if (authority === "" && path + query + fragment === "") return false
  if (authority !== undefined && /[[\]]/.test(authority) && !isBracketed(authority)) return false
  // What follows a scheme without a slash is not a path.
  if (/[[\]]/.test(path) && (scheme === undefined || rest[0] === "/")) return false
  return !fragment.includes("#", 1)
}
/** An IPv6 address, perhaps with a user and a port. */
const isBracketed = (authority: string): boolean => {
  const [, address, port = "0"] = /^(?:[^@[\]]*@)?(\[[0-9A-Fa-f:.]+\])(?::(\d*))?$/.exec(authority) ?? []
  if (!address || Number(port) > 65535) return false
  // At most eight groups, of which "::" stands for one or more; the last two can be an IPv4 address.
  const [before = "", after, more] = address.slice(1, -1).split("::")
  if (more !== undefined) return false
  const groups = (s: string) => (s === "" ? [] : s.split(":"))
  const last = after === undefined || after === "" ? before : after
  const all = [...groups(before), ...groups(after ?? "")]
  const ipv4 = last.includes(".") && !(after === "") ? all.pop() : undefined
  if (ipv4 !== undefined && !isIPv4(ipv4)) return false
  const count = all.length + (ipv4 === undefined ? 0 : 2)
  return all.every((g) => /^[0-9A-Fa-f]{1,4}$/.test(g)) && (after === undefined ? count === 8 : count < 8)
}
/** Zeros in front are fine, up to three digits. */
const isIPv4 = (s: string): boolean => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(s) && s.split(".").every((n) => Number(n) < 256)

/** Whether an error of libxml2 can be about a value. The patterns for that take long if a message is, and most are not. */
export const isAboutValue = (message: string): boolean => message.includes("' is not a valid value of ")
