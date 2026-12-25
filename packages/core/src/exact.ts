// What fontoxpath leaves to us: numbers as the reference calculates with them, and text as XPath sees
// it. scripts/vendor-fontoxpath.mjs makes fontoxpath call these functions.
//
// KoSIT's validator uses Saxon, whose xs:decimal and xs:integer have any number of digits. fontoxpath
// has doubles for them. Here a decimal is a number if that stands for it (fast/decimal.ts) and a Long
// otherwise. A Long refuses to become a number: whatever part of fontoxpath does not know it fails,
// and the report is incomplete instead of wrong.
import { addParts, compareParts, float, multiplyParts, numberOf, parseDecimal, partsOf, strip, withoutZeros, type Parts } from "./fast/decimal.ts"
import { compareText, doubleText, globalPattern, lowerCase, normalizeSpace, split, substring, translatePattern, trim, upperCase } from "./fast/text.ts"

/** Longer numbers would take too long to calculate with. */
const MAX_DIGITS = 5000

/** An error in a calculation, or one that is not supported. */
export class NumberError extends Error {}

export class Long {
  readonly parts: Parts
  constructor(parts: Parts) {
    this.parts = parts
  }
  toString() {
    return decimalText(this)
  }
  [Symbol.toPrimitive](hint: string): string {
    // As text it is exact.
    if (hint === "string") return decimalText(this)
    throw new NumberError("FOAR0002: this calculation does not support numbers with more than 15 digits")
  }
}
export type Decimal = number | Long

const make = (parts: Parts): Decimal => {
  const p = strip(parts)
  return numberOf(p) ?? new Long(p)
}
const partsFrom = (x: Decimal): Parts => (typeof x === "number" ? partsOf(x) : x.parts)

const decimalText = (x: Decimal): string => {
  const [digits, scale] = partsFrom(x)
  if (scale <= 0) return (digits * 10n ** BigInt(-scale)).toString()
  const text = (digits < 0n ? -digits : digits).toString().padStart(scale + 1, "0")
  return `${digits < 0n ? "-" : ""}${text.slice(0, -scale)}.${text.slice(-scale)}`
}

/** @param s text without surrounding white space */
const readDecimal = (s: string): Decimal | undefined => {
  const short = parseDecimal(s)
  if (short !== undefined) return short
  const m = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(s)
  if (!m) return undefined
  const whole = (m[2] ?? "").replace(/^0+/, "")
  const fraction = withoutZeros(m[3] ?? m[4] ?? "")
  if (whole.length + fraction.length > MAX_DIGITS) throw new NumberError("FOAR0002: number with too many digits")
  const digits = BigInt(whole + fraction || "0")
  return make([m[1] === "-" ? -digits : digits, fraction.length])
}

const DOUBLE = /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[+-]?INF|NaN)$/
/** @param s text without surrounding white space */
const readDouble = (s: string): number | undefined => {
  if (!DOUBLE.test(s)) return undefined
  return s === "NaN" ? NaN : s.endsWith("INF") ? (s[0] === "-" ? -Infinity : Infinity) : parseFloat(s)
}

/** Every binary digit of a double. */
const fromDouble = (x: number): Decimal => {
  if (float) return x
  let n = x
  let scale = 0
  while (!Number.isInteger(n)) {
    n *= 2
    scale++
  }
  return make([BigInt(n) * 5n ** BigInt(scale), scale])
}
const toDouble = (x: Decimal): number => (typeof x === "number" ? x : Number(`${x.parts[0]}e${-x.parts[1]}`))

/** A calculation for the calibration fault of the conformance harness. */
const floating = (op: (x: number, y: number) => number, x: Decimal, y: Decimal): number => op(toDouble(x), toDouble(y))

const zero = (): never => {
  throw new NumberError("FOAR0001: Division by 0")
}
const isZero = (x: Decimal) => x === 0
const checked = (x: Decimal): Decimal => {
  if (typeof x !== "number" && x.parts[0].toString().length > MAX_DIGITS) throw new NumberError("FOAR0002: number with too many digits")
  return x
}
const negative = (x: Decimal): Decimal => (typeof x === "number" ? 0 - x : new Long([-x.parts[0], x.parts[1]]))
const abs = (x: Decimal): Decimal => (typeof x === "number" ? Math.abs(x) : x.parts[0] < 0n ? negative(x) : x)
const add = (x: Decimal, y: Decimal): Decimal => (float ? floating((a, b) => a + b, x, y) : make(addParts(partsFrom(x), partsFrom(y))))
const subtract = (x: Decimal, y: Decimal): Decimal => (float ? floating((a, b) => a - b, x, y) : add(x, negative(y)))
const multiply = (x: Decimal, y: Decimal): Decimal => (float ? floating((a, b) => a * b, x, y) : checked(make(multiplyParts(partsFrom(x), partsFrom(y)))))

/** At least 18 decimals, as many as Saxon gives, which depends on whether an operand is an integer; rounded half down. */
const divide = (x: Decimal, y: Decimal, xInteger: boolean, yInteger: boolean): Decimal => {
  if (float) return floating((a, b) => a / b, x, y)
  if (isZero(y)) return zero()
  // Of two integers, Saxon counts zeros at the end as decimals unless both are short and positive.
  const short = (v: Decimal) => typeof v === "number" && v >= 0 && v < 2 ** 31
  if (xInteger && yInteger && !(short(x) && short(y))) xInteger = yInteger = false
  const parts = (v: Decimal, integer: boolean): Parts => {
    const [digits, scale] = strip(partsFrom(v))
    return integer ? [digits * 10n ** BigInt(-scale), 0] : [digits, scale]
  }
  const [a, p] = parts(x, xInteger)
  const [b, q] = parts(y, yInteger)
  const scale = Math.max(18, p - q + 18)
  // a / 10^p / (b / 10^q) * 10^scale
  const shift = scale - p + q
  const top = shift < 0 ? a : a * 10n ** BigInt(shift)
  const bottom = shift < 0 ? b * 10n ** BigInt(-shift) : b
  const quotient = top / bottom
  const rest = top % bottom
  const size = (n: bigint) => (n < 0n ? -n : n)
  const up = size(rest) * 2n > size(bottom) ? (top < 0n === bottom < 0n ? 1n : -1n) : 0n
  return make([quotient + up, scale])
}

const aligned = (x: Decimal, y: Decimal): readonly [bigint, bigint, number] => {
  const [a, p] = partsFrom(x)
  const [b, q] = partsFrom(y)
  const scale = Math.max(p, q)
  return [a * 10n ** BigInt(scale - p), b * 10n ** BigInt(scale - q), scale]
}
const mod = (x: Decimal, y: Decimal): Decimal => {
  if (isZero(y)) return zero()
  const [a, b, scale] = aligned(x, y)
  return make([a % b, scale])
}
const wholeQuotient = (x: Decimal, y: Decimal): Decimal => {
  if (isZero(y)) return zero()
  const [a, b] = aligned(x, y)
  return make([a / b, 0])
}

const RANGE = 10_000
/** To `precision` decimals. A half goes towards +∞, or to the even neighbour. */
const round = (x: Decimal, precision: number, even: boolean): Decimal => {
  const [digits, scale] = partsFrom(x)
  if (scale <= precision) return x
  if (scale - precision > RANGE) return 0
  const unit = 10n ** BigInt(scale - precision)
  let q = digits / unit
  let rest = digits % unit
  if (rest < 0n) {
    q -= 1n
    rest += unit
  }
  const twice = rest * 2n
  return make([twice > unit || (twice === unit && (!even || q % 2n !== 0n)) ? q + 1n : q, precision])
}
const floor = (x: Decimal): Decimal => {
  const [digits, scale] = partsFrom(x)
  if (scale <= 0) return x
  const unit = 10n ** BigInt(scale)
  return make([digits / unit - (digits % unit < 0n ? 1n : 0n), 0])
}
const ceiling = (x: Decimal): Decimal => negative(floor(negative(x)))
const truncate = (x: Decimal): Decimal => {
  const [digits, scale] = partsFrom(x)
  return scale <= 0 ? x : make([digits / 10n ** BigInt(scale), 0])
}

/**
 * A double or float in its shortest form. Of several that are as short, and at the limits of rounding,
 * Saxon chooses others than JavaScript does, down to 0.9999999999999999E23.
 */
const binaryText = (x: number, bits: 53 | 24): string => {
  if (x === 0 || !Number.isFinite(x)) return doubleText(x)
  const size = Math.abs(x)
  if (size < 1e-300) throw new NumberError("FOAR0002: number too small to be written")
  // size = m * 2^e
  let m = size
  let e = 0
  while (m >= 2 ** bits) {
    m /= 2
    e++
  }
  const least = bits === 53 ? -1074 : -149
  while (m < 2 ** (bits - 1) && e > least) {
    m *= 2
    e--
  }
  const power = 2n ** BigInt(Math.abs(e))
  // The remainder r / s, and half the distance to the next number. Below a power of two it is half as
  // much, but not for Saxon.
  let r = BigInt(m) * (e > 0 ? power : 1n) * 2n
  let s = (e > 0 ? 1n : power) * 2n
  let near = e > 0 ? power : 1n
  let exponent = Math.floor(Math.log10(size))
  if (exponent >= 0) s *= 10n ** BigInt(exponent)
  else {
    const f = 10n ** BigInt(-exponent)
    r *= f
    near *= f
  }
  if (r + near >= s * 10n) {
    s *= 10n
    exponent++
  }
  if (r + near < s) {
    r *= 10n
    near *= 10n
    exponent--
  }
  let digits = ""
  for (;;) {
    let digit = r / s
    r %= s
    const low = r < near
    const high = r + near > s
    if (low || high) {
      if (high && (!low || r * 2n > s)) digit++
      digits += digit
      break
    }
    digits += digit
    r *= 10n
    near *= 10n
  }
  const plain = size < 1e6 && size >= (bits === 53 ? 1e-6 : Math.fround(1e-6))
  const number = !plain
    ? `${digits[0]}.${digits.slice(1) || "0"}E${exponent}`
    : exponent < 0
      ? `0.${"0".repeat(-exponent - 1)}${digits}`
      : digits.length > exponent + 1
        ? `${digits.slice(0, exponent + 1)}.${digits.slice(exponent + 1)}`
        : digits.padEnd(exponent + 1, "0")
  return (x < 0 ? "-" : "") + number
}

// ---------------------------------------------------------------------------------------------
// The interface to fontoxpath, whose values are a type and what stands for the value in JavaScript.

/** fontoxpath's numbers for types: xs:double, xs:decimal, xs:integer, xs:float. */
type NumberType = 3 | 4 | 5 | 6
interface Numeric {
  readonly type: NumberType
  readonly value: Decimal
}
const isDecimal = (type: NumberType) => type === 4 || type === 5

const convert = (value: Decimal, from: NumberType, to: NumberType): Decimal => {
  if (to === 6) return Math.fround(toDouble(value))
  if (to === 3) return toDouble(value)
  if (isDecimal(from)) return to === 5 ? truncate(value) : value
  if (!Number.isFinite(value)) throw new Error(`FOCA0002: Can not cast ${value as number} to xs:decimal`)
  return to === 5 ? wholeOfDouble(value as number) : fromDouble(value as number)
}

/** Of a double: every digit up to 2^63, and then those that Saxon would write. */
const wholeOfDouble = (x: number): Decimal => {
  // The largest xs:long.
  if (x === 2 ** 63) return make([9223372036854775807n, 0])
  return truncate(x < 2 ** 63 && x >= -(2 ** 63) ? fromDouble(x) : make(partsOf(x)))
}

/** The type in which two numbers are compared and calculated with. */
const common = (a: NumberType, b: NumberType): NumberType => (a === 5 && b === 5 ? 5 : isDecimal(a) && isDecimal(b) ? 4 : a === 3 || b === 3 ? 3 : 6)

type Operator = "addOp" | "subtractOp" | "multiplyOp" | "divOp" | "modOp" | "idivOp"
const EXACT = { addOp: add, subtractOp: subtract, multiplyOp: multiply, modOp: mod, idivOp: wholeQuotient }
const BINARY: Readonly<Record<Exclude<Operator, "idivOp">, (x: number, y: number) => number>> = {
  addOp: (x, y) => x + y,
  subtractOp: (x, y) => x - y,
  multiplyOp: (x, y) => x * y,
  divOp: (x, y) => x / y,
  modOp: (x, y) => x % y,
}

const calculate = (op: Operator, a: Numeric, b: Numeric): Numeric => {
  const type = common(a.type, b.type)
  if (isDecimal(type)) return op === "divOp" ? { type: 4, value: divide(a.value, b.value, a.type === 5, b.type === 5) } : { type: op === "idivOp" ? 5 : type, value: EXACT[op](a.value, b.value) }
  const x = convert(a.value, a.type, type) as number
  const y = convert(b.value, b.type, type) as number
  if (op === "idivOp") {
    if (y === 0) return zero()
    if (Number.isNaN(x) || Number.isNaN(y) || !Number.isFinite(x)) throw new NumberError("FOAR0002: One of the operands of idiv is NaN or the first operand is (-)INF")
    const quotient = Number.isFinite(y) ? x / y : 0
    return { type: 5, value: wholeOfDouble(type === 6 ? Math.fround(quotient) : quotient) }
  }
  const value = BINARY[op](x, y)
  return { type, value: type === 6 ? Math.fround(value) : value }
}

type Value = Decimal | string | boolean
/** Less than 0, 0, more than 0, or NaN if the values cannot be ordered. */
const order = (a: { readonly type: number; readonly value: Value }, b: { readonly type: number; readonly value: Value }): number => {
  const x = a.value
  const y = b.value
  if (typeof x === "string" && typeof y === "string") return compareText(x, y)
  if (typeof x === "boolean" || typeof y === "boolean") return Number(x) - Number(y)
  if (isDecimal(a.type as NumberType) && isDecimal(b.type as NumberType)) return typeof x === "number" && typeof y === "number" ? x - y : compareParts(partsFrom(x as Decimal), partsFrom(y as Decimal))
  // Saxon does not make an integer on the left a float for that, but both doubles.
  const type = a.type === 5 && b.type === 6 ? 3 : common(a.type as NumberType, b.type as NumberType)
  const [p, q] = [convert(x as Decimal, a.type as NumberType, type) as number, convert(y as Decimal, b.type as NumberType, type) as number]
  return p < q ? -1 : p > q ? 1 : p === q ? 0 : NaN
}

/**
 * A general comparison of an untyped value with a number. Saxon orders these doubles like Java does:
 * -0 comes before 0, and NaN after everything else. Only a short integer is compared as such.
 */
const orderUntyped = (text: string, y: Numeric): number => {
  const s = trim(text)
  const n = convert(y.value, y.type, 3) as number
  // Saxon then does not even look at the text.
  if (Number.isNaN(n)) return NaN
  const x = readDouble(s)
  if (x === undefined) throw new Error(`FORG0001: Cannot cast ${text} to xs:double`)
  if (Number.isNaN(x)) return 1
  if (x === 0 && n === 0) return Object.is(x, n) || (y.type === 5 && /^-0{1,15}$/.test(s)) ? 0 : Object.is(x, -0) ? -1 : 1
  return x - n || (x > n ? 1 : 0)
}
const HOLDS: Readonly<Record<string, (order: number) => boolean>> = {
  eqOp: (o) => o === 0,
  neOp: (o) => o !== 0,
  ltOp: (o) => o < 0,
  leOp: (o) => o <= 0,
  gtOp: (o) => o > 0,
  geOp: (o) => o >= 0,
}

/** fn:round and fn:round-half-to-even */
const roundTo = (x: Numeric, places: Decimal, even: boolean): Decimal => {
  const precision = typeof places === "number" ? Math.max(-RANGE, Math.min(RANGE, places)) : places.parts[0] < 0n ? -RANGE : RANGE
  if (isDecimal(x.type)) return round(x.value, precision, even)
  const value = x.value as number
  if (!Number.isFinite(value) || value === 0) return value
  const rounded = toDouble(round(fromDouble(value), precision, even))
  return rounded === 0 && value < 0 ? -0 : x.type === 6 ? Math.fround(rounded) : rounded
}

/** The regular expression for fn:tokenize and fn:replace. */
const regex = (pattern: string): RegExp => {
  const re = globalPattern(pattern)
  if (!re) throw new Error(`FORX0002: the pattern ${pattern} is invalid or not supported`)
  re.lastIndex = 0
  if (re.test("")) throw new Error(`FORX0003: the pattern ${pattern} matches the zero length string`)
  re.lastIndex = 0
  return re
}

/** For fn:matches. `compile` is that of xspattern, for what translatePattern leaves out. */
const matcher = (pattern: string, compile: (pattern: string) => (s: string) => boolean): ((s: string) => boolean) => {
  const re = translatePattern(pattern)
  if (re) return (s) => re.test(s)
  const test = compile(pattern)
  if (!/\\[dDwWpP]/.test(pattern)) return test
  return (s) => {
    // It has the categories of a newer Unicode than Saxon. These are the same in both.
    if (/[^\0-\u036f\u2010-\u2027\u20ac]/.test(s)) throw new NumberError(`the pattern ${pattern} is not supported for all characters of this text`)
    return test(s)
  }
}

/** fn:replace: `$1` is a group, `$0` the whole match, and `\` stands before a literal `$` or `\`. */
const replace = (s: string, pattern: string, replacement: string): string => {
  const re = regex(pattern)
  const groups = new RegExp(`${re.source}|`, "u").exec("")!.length - 1
  const parts: Array<string | number> = []
  for (let i = 0; i < replacement.length; i++) {
    const c = replacement[i]!
    if (c === "\\") {
      const e = replacement[++i]
      if (e !== "\\" && e !== "$") throw new Error(`FORX0004: invalid replacement: ${replacement}`)
      parts.push(e)
    } else if (c === "$") {
      const digits = /^\d+/.exec(replacement.slice(i + 1))?.[0]
      if (!digits) throw new Error(`FORX0004: invalid replacement: ${replacement}`)
      // Of the digits, as many count as give the number of a group; the first one always does.
      let n = digits[0] === "0" ? 1 : digits.length
      while (n > 1 && Number(digits.slice(0, n)) > groups) n--
      parts.push(Number(digits.slice(0, n)))
      i += n
    } else parts.push(c)
  }
  return s.replace(re, (...match: unknown[]) => parts.map((p) => (typeof p === "string" ? p : p > groups ? "" : (match[p] ?? ""))).join(""))
}

const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** For the fast engine (fast/xpath.ts), for what is too long for fast/decimal.ts. */
export const numbers = {
  read: readDecimal,
  fromDouble,
  toDouble,
  text: decimalText,
  add,
  subtract,
  multiply,
  divide,
  abs,
  negative,
  round: (x: Decimal) => round(x, 0, false),
  compare: (x: Decimal, y: Decimal) => compareParts(partsFrom(x), partsFrom(y)),
  isWhole: (x: Decimal) => strip(partsFrom(x))[1] <= 0,
}

export const exact = {
  /** xs:decimal and xs:integer literals, and casts from text. */
  readDecimal,
  readDouble,
  convert,
  calculate,
  order,
  /** Whether a general comparison holds of which one side is untyped and the other one a number. */
  compareUntyped: (op: string, a: { readonly type: number; readonly value: Value }, b: { readonly type: number; readonly value: Value }) => {
    const order = typeof a.value === "string" ? orderUntyped(a.value, b as Numeric) : -orderUntyped(b.value as string, a as Numeric)
    return HOLDS[op]!(order)
  },
  equal: (a: Numeric, b: Numeric) => order(a, b) === 0,
  /** For fn:distinct-values and the like, where Saxon has other rules than anywhere else for a float or a long decimal. */
  same: (a: Numeric, b: Numeric) => {
    if (isDecimal(a.type) !== isDecimal(b.type) && (a.type === 6 || b.type === 6 || typeof a.value !== "number" || typeof b.value !== "number"))
      throw new NumberError("FOAR0002: xs:float, or a long number and xs:double, are not supported together with other numbers here")
    return order(a, b) === 0
  },
  isTrue: (x: Decimal) => typeof x !== "number" || (x !== 0 && !Number.isNaN(x)),
  negative: (x: Numeric): Decimal => (isDecimal(x.type) ? negative(x.value) : -(x.value as number)),
  abs: (x: Numeric): Decimal => abs(x.value),
  floor: (x: Numeric): Decimal => (isDecimal(x.type) ? floor(x.value) : Math.floor(x.value as number)),
  ceiling: (x: Numeric): Decimal => (isDecimal(x.type) ? ceiling(x.value) : Math.ceil(x.value as number)),
  round: roundTo,
  text: (x: Decimal, type: NumberType) => (isDecimal(type) ? decimalText(x) : binaryText(x as number, type === 6 ? 24 : 53)),
  /** Whether there is a day in a month; in February of which year does not matter without one. */
  isDay: (s: string) => {
    const m = /^(?:(-?\d+)|-)-(\d\d)-(\d\d)/.exec(s)
    if (!m || +m[3]! > DAYS[+m[2]! - 1]!) return false
    const year = BigInt(m[1] ?? 4)
    return m[2] !== "02" || m[3] !== "29" || (year % 4n === 0n && (year % 100n !== 0n || year % 400n === 0n))
  },
  /** Saxon counts nanoseconds. */
  fraction: (s: string): number => {
    if (s.length > 10) throw new NumberError("FODT0001: more than 9 digits of a second are not supported")
    return parseFloat(s)
  },
  // The addition makes up for the error of the double, as in 0.579 * 1000.
  milliseconds: (fraction: number): number => Math.floor(fraction * 1000 + 1e-6),
  isWhole: (...fractions: ReadonlyArray<number>): void => {
    if (fractions.some((f) => Math.abs(f * 1000 - Math.round(f * 1000)) > 1e-6)) throw new NumberError("FODT0002: the difference of times with more than milliseconds is not supported")
  },
  formatInteger: (x: Decimal, picture: string) => {
    const digits = /^#*(\d+)$/.exec(picture)?.[1]
    if (!digits) throw new Error(`fn:format-integer does not support the picture ${picture}`)
    if (compareParts(partsFrom(abs(x)), [9223372036854775807n, 0]) > 0) throw new NumberError("FOAR0002: fn:format-integer does not support numbers of this size")
    const text = decimalText(x)
    return text.startsWith("-") ? "-" + text.slice(1).padStart(digits.length, "0") : text.padStart(digits.length, "0")
  },
  compareText,
  normalizeSpace,
  upperCase,
  lowerCase,
  matcher,
  substring,
  tokenize: (s: string, pattern: string) => split(s, regex(pattern)),
  replace,
}
