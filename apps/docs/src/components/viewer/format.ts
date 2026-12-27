// Values of an invoice as a person writes them. All of them come from a stranger's file: what cannot be
// formatted is shown as it is, and no digit is rounded away.
import type { Locale } from "@/lib/i18n"

/** Day, month and year are never swapped: the month is a word. */
const region = { en: "en-GB", de: "de-DE" } satisfies Record<Locale, string>

/** Exact: Intl takes decimals as text, too, without turning them into a floating point number. */
const decimal = (value: string, locale: Locale, options: Intl.NumberFormatOptions = {}) => {
  if (!/^-?\d+(\.\d+)?$/.test(value)) return value
  const digits = value.split(".")[1]?.length ?? 0
  try {
    const least = new Intl.NumberFormat(region[locale], options).resolvedOptions().minimumFractionDigits ?? 0
    return new Intl.NumberFormat(region[locale], { ...options, minimumFractionDigits: least, maximumFractionDigits: Math.max(least, digits) }).format(value as Intl.StringNumericLiteral).replace("-", "−")
  } catch {
    return value // more decimals than the browser can write
  }
}

export const formats = (locale: Locale) => {
  const names = (type: "region" | "currency") => {
    const all = new Intl.DisplayNames(region[locale], { type })
    return (code: string) => {
      try {
        return all.of(code) ?? code
      } catch {
        return code // not even the form of a code
      }
    }
  }
  const isCurrency = (code: string | undefined) => code !== undefined && /^[A-Z]{3}$/.test(code)
  return {
    /** What follows the number of a percentage. */
    percent: locale === "de" ? "\u00a0%" : "%",
    number: (value: string) => decimal(value, locale),
    /** An amount in a table, where the currency is stated once. */
    amount: (value: string) => decimal(value, locale, { minimumFractionDigits: 2 }),
    money: (value: string, currency: string | undefined) =>
      isCurrency(currency) ? decimal(value, locale, { style: "currency", currency: currency! }) : `${decimal(value, locale, { minimumFractionDigits: 2 })}${currency ? ` ${currency}` : ""}`,
    date: (value: string) => {
      const date = new Date(`${value}T00:00:00Z`)
      // "2026-02-30" would become a day in March.
      const isReal = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
      return isReal ? new Intl.DateTimeFormat(region[locale], { dateStyle: "long", timeZone: "UTC" }).format(date) : value
    },
    country: names("region"),
    currency: names("currency"),
    bytes: (count: number) => {
      const [unit, size] = count < 1e3 ? ["byte", 1] : count < 1e6 ? ["kilobyte", 1e3] : ["megabyte", 1e6]
      return new Intl.NumberFormat(region[locale], { style: "unit", unit: unit as string, maximumFractionDigits: size === 1e6 ? 1 : 0 }).format(count / (size as number))
    },
  }
}
export type Formats = ReturnType<typeof formats>

export const daysAfter = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** In groups of four, as on a bank card. */
export const iban = (value: string) => value.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ")

export const isNegative = (value: string | undefined) => value !== undefined && /^-.*[1-9]/.test(value)
export const isPositive = (value: string | undefined) => value !== undefined && /^[^-]*[1-9]/.test(value)
export const opposite = (value: string) => (value.startsWith("-") ? value.slice(1) : `-${value}`)
/** The amount that a percentage gives, rounded to cents. The reader only has a percentage if the file states this very amount, too. */
export const percentage = (percent: string, base: string) => {
  const [a, b] = [percent, base].map((n) => ({ units: BigInt(n.replace(".", "")), scale: n.split(".")[1]?.length ?? 0 })) as [{ units: bigint; scale: number }, { units: bigint; scale: number }]
  const product = a.units * b.units
  const divisor = 10n ** BigInt(a.scale + b.scale)
  const size = ((product < 0n ? -product : product) * 2n + divisor) / (divisor * 2n)
  const digits = String(size).padStart(3, "0")
  return `${product < 0n && size ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`
}
/** 1.50 and 1.5 are the same amount. */
export const sameNumber = (a: string, b: string) => {
  const short = (value: string) => value.replace(/^(-?)0+(?=\d)/, "$1").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")
  return short(a) === short(b)
}
