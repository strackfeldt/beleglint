export type Locale = "en" | "de"

const separators = { en: { group: ",", decimal: "." }, de: { group: ".", decimal: "," } } as const

/**
 * Turns what people type into the decimal text beleglint reads. "1.234" is 1234 in German and 1.234
 * in English. What is not clearly a number stays as it is, so that the check reports it.
 */
export const parseDecimal = (text: string, locale: Locale): string => {
  const { group, decimal } = separators[locale]
  const plain = text.replace(/[\s\u00a0\u202f]/g, "")
  const [whole = "", fraction, ...more] = plain.split(decimal)
  if (!more.length && new RegExp(`^-?\\d{1,3}(\\${group}\\d{3})+$`).test(whole) && (fraction === undefined || /^\d+$/.test(fraction)))
    return whole.replaceAll(group, "") + (fraction === undefined ? "" : `.${fraction}`)
  const simple = plain.replace(",", ".")
  return /^-?\d+(\.\d+)?$/.test(simple) ? simple : text.trim()
}

export const showDecimal = (value: unknown, locale: Locale): string => {
  const text = value === undefined || value === null ? "" : String(value)
  return /^-?\d+\.\d+$/.test(text) ? text.replace(".", separators[locale].decimal) : text
}
