// Text as XPath sees it, where JavaScript has other rules: what counts as white space, how strings
// are ordered, regular expressions, and how a double is written.

/** Whether white space in XML: space, tab, carriage return and line feed, and nothing else. */
export const isBlank = (s: string): boolean => !/[^ \t\n\r]/.test(s)

export const trim = (s: string): string => s.replace(/^[ \t\n\r]+/, "").replace(/[ \t\n\r]+$/, "")

export const normalizeSpace = (s: string): string => {
  // Nothing to do for a value without white space other than single inner spaces.
  let previous = 32
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 32 || (c === 32 && previous === 32)) {
      const words = s.replace(/[ \t\n\r]+/g, " ")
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
  return /[\ud800-\udfff]/.test(s) ? [...s].slice(start, end - 1).join("") : s.slice(start, end - 1)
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
const ESCAPES: Readonly<Record<string, string>> = { s: " \\t\\n\\r", d: "\\p{Nd}", w: "\\p{L}\\p{M}\\p{N}\\p{S}" }
/** What \w leaves out. It is not the same as what \W is in JavaScript. */
const NOT_W = "\\p{P}\\p{Z}\\p{C}"

/** Undefined if it is not certain that JavaScript understands the pattern as XPath does. */
export const translatePattern = (pattern: string, flags = ""): RegExp | undefined => {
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
    if (inClass && c === "-" && !(start === i || pattern[i + 1] === "]" || (single && pattern[i + 1] !== "-" && !/^\\[sdwSDW]/.test(pattern.slice(i + 1))))) return undefined
    if (!(c >= "\udc00" && c <= "\udfff")) single = inClass && c !== "-" && (pattern[i - 1] !== "-" || i - 1 === start)
    if (c === "\\") {
      const e = pattern[++i]
      if (e === undefined) return undefined
      const set = ESCAPES[e]
      if (set) {
        single = false
        out += inClass ? set : `[${set}]`
      } else if (e === "S" || e === "D" || e === "W") {
        // The complement cannot be written inside a class.
        if (inClass && e !== "W") return undefined
        out += e === "W" ? (inClass ? NOT_W : `[${NOT_W}]`) : `[^${ESCAPES[e.toLowerCase()]}]`
        single = false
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

/** The parts of a text between the matches of a pattern that does not match nothing. */
export const split = (s: string, pattern: RegExp): string[] => {
  const out: string[] = []
  let at = 0
  for (const m of s.matchAll(pattern)) {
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
  try {
    return new URL(`http://${address}/`).hostname !== ""
  } catch {
    return false
  }
}
