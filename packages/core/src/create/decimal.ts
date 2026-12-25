// Exact decimals: units × 10^-scale. Amounts are plain bigints in cents.
import type { Decimal } from "./types.ts"

export interface Exact {
  readonly units: bigint
  readonly scale: number
}

const PATTERN = /^-?\d+(?:\.(\d+))?$/

/** Undefined if the value is not a plain decimal: exponents, "1,50", NaN, "". */
export const parseDecimal = (value: Decimal): Exact | undefined => {
  const text = String(value)
  const match = PATTERN.exec(text)
  return match ? { units: BigInt(text.replace(".", "")), scale: match[1]?.length ?? 0 } : undefined
}

/** For values that already passed the input checks. */
export const exact = (value: Decimal): Exact => {
  const parsed = parseDecimal(value)
  if (!parsed) throw new Error(`Not a decimal: ${value}`)
  return parsed
}

/** Divide and round half away from zero, so an invoice and its credit note give the same amounts. */
const divide = (n: bigint, d: bigint): bigint => {
  const [an, ad] = [n < 0n ? -n : n, d < 0n ? -d : d]
  const q = (2n * an + ad) / (2n * ad)
  return n < 0n === d < 0n ? q : -q
}

const pow10 = (n: number) => 10n ** BigInt(n)

/** a × b ÷ divisor in cents, rounded once. */
export const cents = (a: Exact, b: Exact = { units: 1n, scale: 0 }, divisor: Exact = { units: 1n, scale: 0 }): bigint =>
  divide(a.units * b.units * pow10(divisor.scale + 2), divisor.units * pow10(a.scale + b.scale))

/** a − b, without rounding. */
export const minus = (a: Exact, b: Exact): Exact => {
  const scale = Math.max(a.scale, b.scale)
  return { units: a.units * pow10(scale - a.scale) - b.units * pow10(scale - b.scale), scale }
}

export const fromCents = (amount: bigint): Exact => ({ units: amount, scale: 2 })

export const formatCents = (amount: bigint): string => {
  const digits = String(amount < 0n ? -amount : amount).padStart(3, "0")
  return `${amount < 0n ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`
}

/** An amount from the input with exactly two decimals. */
export const money = (value: Decimal): string => formatCents(cents(exact(value)))

/** Without trailing zeros, so that 19, "19.0" and "19.00" are one VAT rate. */
export const normalise = (value: Decimal): string => format(exact(value))

export const format = ({ units, scale }: Exact): string => {
  while (scale > 0 && units % 10n === 0n) [units, scale] = [units / 10n, scale - 1]
  const digits = String(units < 0n ? -units : units).padStart(scale + 1, "0")
  const cut = digits.length - scale
  return `${units < 0n ? "-" : ""}${digits.slice(0, cut)}${scale ? `.${digits.slice(cut)}` : ""}`
}
