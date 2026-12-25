// How large an invoice may be. The size of the XML says little: attachments take up no more than their
// length, but every tag and attribute takes up many times its own. So these are counted, by both
// parsers while they read, and wherever the XML comes from.

/**
 * Elements, attributes, comments and processing instructions. A line usually has around 25, and a very
 * detailed one 110, so 10,000 lines always fit. An invoice of this size takes 1 to 1.5 GB.
 */
export const MAX_TAGS = 1_500_000

/**
 * Names of elements and attributes, and namespaces. They are keys of Maps, and from 16,384 characters on V8
 * only looks at the length of a text to find its place there: many such names would all be in the same one.
 */
const MAX_NAME = 10_000

/** libxml2 stops one level later. */
export const MAX_DEPTH = 256

/** The XML is well-formed as far as it was read, but has more of something than is allowed. */
export class XmlLimitError extends Error {}

export class TooManyTags extends XmlLimitError {
  constructor(max: number) {
    super(`it has more than ${max.toLocaleString("en")} tags and attributes. If you expect invoices this large, raise the limit with the option maxTags (--max-tags on the command line)`)
  }
}

export const checkTags = (count: number, max: number) => {
  if (count > max) throw new TooManyTags(max)
}

export const checkName = (length: number) => {
  if (length > MAX_NAME) throw new XmlLimitError(`a name or namespace has more than ${MAX_NAME.toLocaleString("en")} characters`)
}

const checkDepth = (depth: number) => {
  if (depth > MAX_DEPTH) throw new XmlLimitError(`elements are nested more than ${MAX_DEPTH} levels deep`)
}

/** What the caller has set, or else the default. */
export const maxTagsOf = ({ maxTags }: { readonly maxTags?: number | undefined }): number => {
  if (maxTags === undefined) return MAX_TAGS
  if (typeof maxTags !== "number" || !(maxTags >= 1)) throw new TypeError(`The option maxTags must be a number of at least 1, not ${typeof maxTags === "string" ? JSON.stringify(maxTags) : String(maxTags)}.`)
  return maxTags
}

/** Whether the attribute whose name begins here is "xmlns" or "xmlns:…", and not "xmlnsNote". */
const isDeclaration = (xml: string, at: number) => {
  if (!xml.startsWith("xmlns", at)) return false
  const c = xml.charCodeAt(at + 5)
  return c === 58 /* : */ || c === 61 /* = */ || c === 32 || c === 9 || c === 10 || c === 13
}

/**
 * All limits at once, for the full parser: it collects whatever is in a tag before it says anything about it.
 * Whether the XML is well-formed is not looked at. Stops at a DOCTYPE, which that parser rejects.
 */
export const checkLimits = (xml: string, maxTags: number) => {
  let tags = 0
  let depth = 0
  // The XML declaration is none of the processing instructions.
  const start = /^\uFEFF?<\?xml[ \t\r\n]/.test(xml) ? xml.indexOf("?>") : 0
  if (start < 0) return
  for (let i = xml.indexOf("<", start); i >= 0; i = xml.indexOf("<", i)) {
    const c = xml.charCodeAt(i + 1)
    if (c === 47 /* / */) {
      depth--
      i += 2
      continue
    }
    if (c === 33 /* ! */ || c === 63 /* ? */) {
      const cdata = xml.startsWith("<![CDATA[", i)
      const close = cdata ? "]]>" : c === 63 ? "?>" : xml.startsWith("<!--", i) ? "-->" : undefined
      if (!close) return
      if (!cdata) checkTags(++tags, maxTags)
      const end = xml.indexOf(close, i + (close === "-->" ? 4 : 2))
      if (end < 0) return
      i = end + close.length
      continue
    }
    // No name begins like this, so the parser stops here and says what is wrong.
    if (c < 128 && !/[A-Za-z_:]/.test(String.fromCharCode(c))) return
    checkTags(++tags, maxTags)
    /** Where the last name began. */
    let name = i + 1
    let inName = true
    let at = name
    for (; ; at++) {
      const c = xml.charCodeAt(at)
      if (c === 62 /* > */) break
      if (c === 34 || c === 39) {
        const end = xml.indexOf(c === 34 ? '"' : "'", at + 1)
        if (end < 0) return
        if (isDeclaration(xml, name)) checkName(end - at - 1)
        at = end
        inName = false
      } else if (c === 32 || c === 9 || c === 10 || c === 13 || c === 47 || c === 61 /* = */) {
        if (c === 61) checkTags(++tags, maxTags)
        inName = false
      } else if (c !== c) return // the end
      else if (!inName) {
        name = at
        inName = true
      } else checkName(at - name + 1)
    }
    checkDepth(depth + 1)
    if (xml.charCodeAt(at - 1) !== 47) depth++
    i = at
  }
}
