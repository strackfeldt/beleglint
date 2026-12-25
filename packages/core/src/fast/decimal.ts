// Exact xs:decimal and xs:integer arithmetic on JS numbers.
//
// A decimal of up to 15 significant digits is represented by the double nearest to it, which no other
// such decimal shares. Every function here takes such numbers and returns either one that stands for
// the exact result or undefined, if the result needs more digits. ../exact.ts then calculates it.

/** Calibration fault of the conformance harness: compute in binary floating point. */
export let float = false
export const useFloats = (on: boolean) => {
  float = on
}

const LIMIT = 1e15
const POWERS = [1, 10, 100, 1e3, 1e4, 1e5, 1e6]

/** The number of decimals of `x`, or -1 if `x` has more than six or too many digits. */
const scaleOf = (x: number): number => {
  for (let k = 0; k < POWERS.length; k++) {
    const p = POWERS[k]!
    const n = Math.round(x * p)
    if (n >= LIMIT || n <= -LIMIT) return -1
    if (n / p === x) return k
  }
  return -1
}

/** `digits` / 10^`scale` */
export type Parts = readonly [digits: bigint, scale: number]

/** The decimal that a number stands for. */
export const partsOf = (x: number): Parts => {
  if (Number.isInteger(x) && x < LIMIT && x > -LIMIT) return [BigInt(x), 0]
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(x))!
  const fraction = m[3] ?? ""
  return [BigInt(m[1]! + m[2]! + fraction), fraction.length - Number(m[4] ?? 0)]
}

/** Without zeros at the end. Not with /0+$/, which looks at all zeros inside again and again. */
export const withoutZeros = (digits: string): string => {
  let end = digits.length
  while (end > 0 && digits.charCodeAt(end - 1) === 48) end--
  return digits.slice(0, end)
}

/** The digits without zeros at the end. */
export const strip = (parts: Parts): Parts => {
  const [digits, scale] = parts
  if (digits % 10n !== 0n) return parts
  if (digits === 0n) return [0n, 0]
  const text = digits.toString()
  const zeros = text.length - withoutZeros(text).length
  return [digits / 10n ** BigInt(zeros), scale - zeros]
}

/** The number that stands for a decimal, if there is one. The digits must not end with a zero. */
export const numberOf = ([digits, scale]: Parts): number | undefined => {
  if (digits >= 1000000000000000n || digits <= -1000000000000000n || scale > 100 || scale < -15) return undefined
  const x = Number(`${digits}e${-scale}`)
  return x < LIMIT && x > -LIMIT ? x : undefined
}

const PLAIN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

/** The decimal that a text without surrounding white space denotes; undefined also if it denotes none. */
export const parseDecimal = (s: string): number | undefined => {
  if (!PLAIN.test(s)) return undefined
  // `+ 0` turns -0 into 0.
  if (s.length <= 15) return parseFloat(s) + 0
  const digits = s.replace(/^[+-]?0*/, "")
  const point = digits.indexOf(".")
  const significant = point < 0 ? digits : withoutZeros(digits).replace(".", "").replace(/^0+/, "")
  return significant.length <= 15 && s.length <= 100 ? parseFloat(s) + 0 : undefined
}

/** The decimal that is exactly the value of a double, not its shortest notation: 0.5, but not 0.1. */
export const fromDouble = (x: number): number | undefined => {
  if (float) return x
  // With at most six binary digits after the point there are as many decimal ones.
  return x < 1e9 && x > -1e9 && Number.isInteger(x * 64) ? x + 0 : Number.isInteger(x) && x < LIMIT && x > -LIMIT ? x : undefined
}

const align = (a: Parts, b: Parts): readonly [bigint, bigint, number] => {
  const scale = Math.max(a[1], b[1])
  return [a[0] * 10n ** BigInt(scale - a[1]), b[0] * 10n ** BigInt(scale - b[1]), scale]
}
export const addParts = (a: Parts, b: Parts): Parts => {
  const [x, y, scale] = align(a, b)
  return strip([x + y, scale])
}
export const multiplyParts = (a: Parts, b: Parts): Parts => strip([a[0] * b[0], a[1] + b[1]])
export const compareParts = (a: Parts, b: Parts): number => {
  const [x, y] = align(a, b)
  return x < y ? -1 : x > y ? 1 : 0
}

export const add = (x: number, y: number): number | undefined => {
  if (float) return x + y
  const p = scaleOf(x)
  const q = scaleOf(y)
  if (p >= 0 && q >= 0) {
    const s = POWERS[p > q ? p : q]!
    const a = Math.round(x * s)
    const b = Math.round(y * s)
    const n = a + b
    if (a < LIMIT && a > -LIMIT && b < LIMIT && b > -LIMIT && n < LIMIT && n > -LIMIT) return n / s + 0
  }
  return numberOf(addParts(partsOf(x), partsOf(y)))
}

export const subtract = (x: number, y: number): number | undefined => (float ? x - y : add(x, -y))

export const multiply = (x: number, y: number): number | undefined => {
  if (float) return x * y
  const p = scaleOf(x)
  const q = scaleOf(y)
  if (p >= 0 && q >= 0) {
    const n = Math.round(x * POWERS[p]!) * Math.round(y * POWERS[q]!)
    if (n < LIMIT && n > -LIMIT) return n / (POWERS[p]! * POWERS[q]!) + 0
  }
  return numberOf(multiplyParts(partsOf(x), partsOf(y)))
}

/** Undefined also for a division by zero and for every quotient that is rounded. */
export const divide = (x: number, y: number): number | undefined => {
  if (float) return x / y
  if (y === 0) return undefined
  if (y === 1 || y === 10 || y === 100 || y === 1000) {
    const p = scaleOf(x)
    if (p >= 0) return Math.round(x * POWERS[p]!) / (POWERS[p]! * y) + 0
  }
  // Of decimals with few digits, the quotient is exact if it gives the dividend again.
  const q = x / y + 0
  return scaleOf(q) >= 0 && multiply(q, y) === x ? q : undefined
}
