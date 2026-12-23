// Exact xs:decimal arithmetic on JS numbers, with the same results as the patched fontoxpath
// (scripts/vendor-fontoxpath.mjs): compute on the shortest decimal notation of each operand and
// return the double nearest to the exact result. Amounts are small enough to do this on scaled
// integers; the rest takes the same BigInt route as fontoxpath.

/** Calibration fault of the conformance harness: compute in binary floating point. */
let float = false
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

type Parts = readonly [digits: bigint, scale: number]

const parts = (x: number): Parts | undefined => {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(x))
  if (!m) return undefined
  const fraction = m[3] ?? ""
  const scale = fraction.length - Number(m[4] ?? 0)
  const digits = BigInt(m[1]! + m[2]! + fraction)
  return scale < 0 ? [digits * 10n ** BigInt(-scale), 0] : [digits, scale]
}

const toNumber = (digits: bigint, scale: number): number => {
  const text = (digits < 0n ? -digits : digits).toString().padStart(scale + 1, "0")
  const whole = text.length - scale
  return parseFloat(`${digits < 0n ? "-" : ""}${text.slice(0, whole)}${scale ? "." + text.slice(whole) : ""}`)
}

const addExactly = (x: number, y: number): number => {
  const a = parts(x)
  const b = parts(y)
  if (!a || !b) return x + y
  const scale = Math.max(a[1], b[1])
  return toNumber(a[0] * 10n ** BigInt(scale - a[1]) + b[0] * 10n ** BigInt(scale - b[1]), scale)
}

export const add = (x: number, y: number): number => {
  if (float) return x + y
  const p = scaleOf(x)
  const q = scaleOf(y)
  if (p < 0 || q < 0) return addExactly(x, y)
  const s = POWERS[p > q ? p : q]!
  const a = Math.round(x * s)
  const b = Math.round(y * s)
  // `+ 0` turns -0 into 0.
  return a < LIMIT && a > -LIMIT && b < LIMIT && b > -LIMIT ? (a + b) / s + 0 : addExactly(x, y)
}

export const subtract = (x: number, y: number): number => (float ? x - y : add(x, -y))

export const multiply = (x: number, y: number): number => {
  if (float) return x * y
  const p = scaleOf(x)
  const q = scaleOf(y)
  if (p >= 0 && q >= 0) {
    const n = Math.round(x * POWERS[p]!) * Math.round(y * POWERS[q]!)
    if (n < LIMIT && n > -LIMIT) return n / (POWERS[p]! * POWERS[q]!) + 0
  }
  const a = parts(x)
  const b = parts(y)
  return a && b ? toNumber(a[0] * b[0], a[1] + b[1]) : x * y
}

const DIVISION_SCALE = 24

/** Undefined for a division by zero. */
export const divide = (x: number, y: number): number | undefined => {
  if (float) return x / y
  if (y === 0) return undefined
  if (y === 1 || y === 10 || y === 100 || y === 1000) {
    const p = scaleOf(x)
    if (p >= 0) return Math.round(x * POWERS[p]!) / (POWERS[p]! * y) + 0
  }
  const a = parts(x)
  const b = parts(y)
  if (!a || !b) return x / y
  return toNumber((a[0] * 10n ** BigInt(DIVISION_SCALE + b[1])) / (b[0] * 10n ** BigInt(a[1])), DIVISION_SCALE)
}
