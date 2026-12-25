// Writes the results as CSV. File names and texts from invoices are untrusted: a spreadsheet would run
// a cell that starts like a formula, such as =HYPERLINK(…).

/** Excel cuts a cell at 32,767 characters. */
const MAX_CELL = 30_000

/**
 * Puts an apostrophe before anything a spreadsheet could take for a formula. Also after separators: opened
 * with other regional settings than it was written for, a file is split at different places.
 */
const FORMULA = /(^|[,;|])([\s"'\p{Cf}]*)(?=[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/gu

const cell = (value: string | number) => {
  if (typeof value === "number") return String(value)
  const line = value.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim()
  const cut = line.length > MAX_CELL ? `${line.slice(0, MAX_CELL)}…` : line
  return `"${cut.replace(FORMULA, "$1'$2").replaceAll('"', '""')}"`
}

/** `separator`: the one Excel expects in the language of the reader. */
export const toCsv = (rows: ReadonlyArray<ReadonlyArray<string | number>>, separator: "," | ";") =>
  // Excel only reads UTF-8 correctly if the file starts with a byte order mark.
  `\uFEFF${rows.map((row) => row.map(cell).join(separator)).join("\r\n")}\r\n`

export const download = (name: string, content: string) => {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }))
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
