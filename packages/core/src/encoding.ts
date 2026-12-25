// The encoding of XML, and its root element without parsing it all.

/** The encoding in the XML declaration, not in <?xml-stylesheet …?>, which may have one of its own. */
export const declaredEncoding = (xml: string) => /^<\?xml\s[^>]*\sencoding\s*=\s*["']([A-Za-z0-9._:-]+)["']/.exec(xml)?.[1]
export const isUtf8 = (encoding: string | undefined) => encoding === undefined || /^utf-?8$/i.test(encoding)
// Names that only browsers, and so TextDecoder, know.
const BROWSER_NAME =
  /^(?:x-(?!sjis$|euc-jp$).*|unicode[12][01]utf8|iso8859\d\d?|iso-?8859-1[04]|iso8859-11|iso-8859-[68]-[ei]|csiso885.*|csisolatin6|latin6|l6|iso-ir-(?:58|157)|logical|visual|koi|koi8-ru|(?:cs)?macintosh|mac|dos-874|chinese|gb_2312-80|csiso58gb231280|cn-big5)$/i

/**
 * Decode XML bytes honouring the BOM and the XML declaration's encoding. Bytes that the declared encoding does
 * not have are an error, and so is a declaration that cannot be true. Otherwise the BOM counts more.
 */
export const decodeXml = (bytes: Uint8Array): string => {
  const [a, b, c, d] = bytes
  const marked = a === 0xef && b === 0xbb && c === 0xbf
  // Without a BOM, UTF-16 must begin with "<?".
  const wide = (a === 0xff && b === 0xfe) || (a === 60 && b === 0 && c === 63 && d === 0) ? "utf-16le" : (a === 0xfe && b === 0xff) || (a === 0 && b === 60 && c === 0 && d === 63) ? "utf-16be" : undefined
  // Only one mark is no part of the document.
  const read = (encoding: string, start = 0) => new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes.subarray(start))
  if (wide) {
    const text = read(wide, a === 60 || a === 0 ? 0 : 2)
    const declared = declaredEncoding(text)?.toLowerCase()
    if (declared && declared !== "utf-16" && declared !== wide) throw new TypeError(`The document is ${wide.toUpperCase()}, but declares ${declared.toUpperCase()}`)
    return text
  }
  const start = marked ? 3 : 0
  // Up to the first ">".
  const declared = bytes[start] === 60 && bytes[start + 1] === 63 ? declaredEncoding(new TextDecoder("latin1").decode(bytes.subarray(start, bytes.indexOf(62) + 1))) : undefined
  if (declared === undefined || isUtf8(declared)) return read("utf-8", start)
  if (BROWSER_NAME.test(declared)) throw new RangeError(`The "${declared}" encoding is not supported`)
  const { encoding } = new TextDecoder(declared)
  if (/^utf-16/.test(encoding)) throw new TypeError(`The document declares ${declared}, but is not`)
  let text = read(declared, start)
  // To browsers, ASCII and ISO-8859-1 are other names of windows-1252.
  if (encoding === "windows-1252" && !/1252/.test(declared)) {
    if (/ascii|x3\.4|646/i.test(declared) && bytes.subarray(start).some((b) => b > 0x7f)) throw new TypeError(`The encoded data was not valid for encoding ${declared}`)
    if (bytes.some((b) => b >= 0x80 && b < 0xa0)) text = text.replace(/[^\0-\x7f\xa0-\xff]/g, (_, i: number) => String.fromCharCode(bytes[start + i]!))
  }
  return marked ? read("utf-8", start) : text
}

/** The encoding that the BOM or the XML declaration says, and the length of the BOM. */
const encodingOf = (bytes: Uint8Array): readonly [string, number] => {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return ["utf-8", 3]
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return ["utf-16le", 2]
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return ["utf-16be", 2]
  if (bytes[0] === 0x3c && bytes[1] === 0) return ["utf-16le", 0]
  if (bytes[0] === 0 && bytes[1] === 0x3c) return ["utf-16be", 0]
  return [declaredEncoding(new TextDecoder("latin1").decode(bytes.subarray(0, 200))) ?? "utf-8", 0]
}

export interface Root {
  /** As written, with its prefix. */
  readonly tag: string
  readonly local: string
  readonly namespace: string
}

/** Decode a part of the XML as well as possible: it may be cut off, or its encoding unknown. */
export const decodePart = (bytes: Uint8Array, end?: number): string => {
  const [encoding, bom] = encodingOf(bytes)
  const part = bytes.subarray(bom, end)
  try {
    return new TextDecoder(encoding).decode(part)
  } catch {
    return new TextDecoder().decode(part) // the parser reports the encoding
  }
}

/** The root element, after any comments, processing instructions and DOCTYPE. Undefined if there is none. */
export const rootOf = (bytes: Uint8Array): Root | undefined => {
  // Enough almost always, and much faster for large files.
  const HEAD = 65536
  return scanRoot(decodePart(bytes, HEAD)) ?? (bytes.length > HEAD ? scanRoot(decodePart(bytes)) : undefined)
}

const ENTITIES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" }
const unescape = (s: string) =>
  s.replace(/&(?:#(\d{1,7})|#x([\da-fA-F]{1,6})|amp|lt|gt|quot|apos);/g, (all, decimal?: string, hex?: string) => {
    const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : undefined
    return code === undefined ? ENTITIES[all]! : code <= 0x10ffff ? String.fromCodePoint(code) : all
  })

const TAG = /<([^\s<>/!?="'&]+)/y
const ATTRIBUTE = /\s+([^\s<>/="']+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y
const TAG_END = /\s*\/?>/y

const scanRoot = (xml: string): Root | undefined => {
  let at = 0
  const skipTo = (end: string, from: number) => {
    const i = xml.indexOf(end, from)
    at = i < 0 ? xml.length : i + end.length
  }
  const matchAt = (re: RegExp) => {
    re.lastIndex = at
    const m = re.exec(xml)
    if (m) at = re.lastIndex
    return m
  }
  for (;;) {
    while (/\s/.test(xml[at] ?? "")) at++
    if (xml.startsWith("<?", at)) skipTo("?>", at + 2)
    else if (xml.startsWith("<!--", at)) skipTo("-->", at + 4)
    else if (xml.startsWith("<!DOCTYPE", at)) {
      // Its own declarations are in brackets; quotes and comments may contain anything.
      let inside = false
      for (at += 9; at < xml.length; ) {
        const c = xml[at]!
        if (c === '"' || c === "'") skipTo(c, at + 1)
        else if (xml.startsWith("<!--", at)) skipTo("-->", at + 4)
        else if (xml.startsWith("<?", at)) skipTo("?>", at + 2)
        else {
          at++
          if (c === "[") inside = true
          else if (c === "]") inside = false
          else if (c === ">" && !inside) break
        }
      }
    } else break
  }
  const tag = matchAt(TAG)?.[1]
  if (tag === undefined) return undefined
  const colon = tag.indexOf(":")
  const declaration = colon < 0 ? "xmlns" : `xmlns:${tag.slice(0, colon)}`
  let namespace = ""
  for (let m = matchAt(ATTRIBUTE); m; m = matchAt(ATTRIBUTE)) if (m[1] === declaration) namespace = m[2] ?? m[3]!
  // Cut off within the tag, or not XML.
  if (!matchAt(TAG_END)) return undefined
  return { tag, local: tag.slice(colon + 1), namespace: unescape(namespace) }
}
