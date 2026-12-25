// The file comes from someone else. React shows all of its text as text; this is about the rest.

/** Characters that nobody sees, but that could turn the digits of an account number around. */
const INVISIBLE = /[\p{Bidi_Control}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu

/** The same object without such characters in any text. Files stay as they are. */
export const withoutInvisible = <T>(value: T): T => {
  if (typeof value === "string") return value.replace(INVISIBLE, "") as T
  if (typeof value !== "object" || value === null || value instanceof Uint8Array) return value
  if (Array.isArray(value)) return value.map(withoutInvisible) as T
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(INVISIBLE, ""), withoutInvisible(item)])) as T
}

/** Only web addresses become links, and none that hides its host behind a user name. */
export const webAddress = (text: string): string | undefined => {
  const url = URL.canParse(text.trim()) ? new URL(text.trim()) : undefined
  return url && /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined
}

/** The types of files that EN 16931 and XRechnung allow in an invoice. The first extension is the usual one. */
const EXTENSIONS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "application/pdf": ["pdf"],
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "text/csv": ["csv"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
  "application/vnd.oasis.opendocument.spreadsheet": ["ods"],
  "application/xml": ["xml"],
  "text/xml": ["xml"],
}
const MAX_NAME = 100

/**
 * A name that is safe to save: no path, no reserved characters, and an extension that goes with the type,
 * so that a program does not pass for a PDF. Files of any other type get an extension that opens nothing.
 */
export const safeFileName = (name: string | undefined, mimeType: string | undefined): string => {
  const cleaned = (name ?? "")
    .replace(INVISIBLE, "")
    .replace(/[\\/:*?"<>|\s]+/g, " ")
    .replace(/^[\s.~-]+|[\s.]+$/g, "")
  const type = mimeType?.split(";")[0]!.trim().toLowerCase() ?? ""
  const allowed = Object.hasOwn(EXTENSIONS, type) ? EXTENSIONS[type]! : ["bin"]
  const dot = cleaned.lastIndexOf(".")
  const extension = dot > 0 ? cleaned.slice(dot + 1).toLowerCase() : ""
  const [stem, end] = allowed.includes(extension) ? [cleaned.slice(0, dot), extension] : [cleaned, allowed[0]!]
  // Windows reserves some names, with any extension.
  const usable = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem) ? `_${stem}` : stem
  return `${[...(usable || "attachment")].slice(0, MAX_NAME).join("").trim()}.${end}`
}

/** Always as an unknown type, so that no browser opens it on this site. */
export const save = (name: string, content: Uint8Array) => {
  const url = URL.createObjectURL(new Blob([content as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }))
  const link = Object.assign(document.createElement("a"), { href: url, download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
