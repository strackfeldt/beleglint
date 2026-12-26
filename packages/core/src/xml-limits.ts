// How large an invoice may be. The size of the XML says little: attachments take up no more than their
// length, but every tag and attribute takes up many times its own. So these are counted, by both
// parsers while they read, and wherever the XML comes from.
//
// libxml2 runs without its own limits for depth, names and entities, because they come with one of 10 MB
// for a text, which attachments exceed. It only sees what our parsers have read, so they limit all that:
// names and depth here, and entities, as documents with a DOCTYPE are rejected.
import { type Explained, explained } from "./advice.ts"

/**
 * Elements, attributes, comments, processing instructions, CDATA sections and references such as `&amp;`.
 * A line usually has around 25, and a very detailed one 110, so 10,000 lines always fit. An invoice of this
 * size takes 1 to 1.5 GB.
 */
export const MAX_TAGS = 1_500_000

/**
 * Names of elements and attributes, and namespaces. They are keys of Maps, and from 16,384 characters on V8
 * only looks at the length of a text to find its place there: many such names would all be in the same one.
 */
const MAX_NAME = 10_000

/** In one tag. The full parser takes 0.2 seconds for so many, and 11 for 700,000. */
const MAX_ATTRIBUTES = 50_000
export const checkAttributes = (count: number) => {
  if (count > MAX_ATTRIBUTES) throw new XmlLimitError(`an element has more than ${MAX_ATTRIBUTES.toLocaleString("en")} attributes`)
}

/** libxml2 stops one level later. */
export const MAX_DEPTH = 256

/** The XML is well-formed as far as it was read, but has more of something than is allowed. */
export class XmlLimitError extends Error {}

export class TooManyTags extends XmlLimitError {
  readonly text: Explained
  constructor(max: number) {
    const text = explained(`it has more than ${max.toLocaleString("en")} tags and attributes.`, "raise-max-tags", "If you expect invoices this large, raise the limit with the option maxTags (--max-tags on the command line)")
    super(text.message)
    this.text = text
  }
}

export const checkTags = (count: number, max: number) => {
  if (count > max) throw new TooManyTags(max)
}

/** What has no references inside: there, "&" is only a character. */
const LITERAL = [["<!--", "-->"], ["<![CDATA[", "]]>"], ["<?", "?>"]] as const

/** The CDATA sections and references of a document: the parsers begin to count from here. */
export const countInText = (xml: string, max: number): number => {
  let count = 0
  const next = LITERAL.map(([open]) => xml.indexOf(open))
  let amp = xml.indexOf("&")
  let at = 0
  while (count <= max) {
    let first = -1
    for (let k = 0; k < LITERAL.length; k++) if (next[k]! >= 0 && (first < 0 || next[k]! < next[first]!)) first = k
    if (first >= 0) {
      for (let lt = xml.indexOf("<", at); lt >= 0 && lt < next[first]!; lt = xml.indexOf("<", at)) at = tagEnd(xml, lt) || xml.length
      // In an attribute, which is not well-formed, it must not hide the references behind it.
      if (at > next[first]!) first = -1
    }
    const from = first < 0 ? xml.length : next[first]!
    for (; amp >= 0 && amp < from && count <= max; amp = xml.indexOf("&", amp + 1)) count++
    if (first < 0) break
    const [open, close] = LITERAL[first]!
    if (open === "<![CDATA[") count++
    const end = xml.indexOf(close, from + open.length)
    // Not well-formed.
    if (end < 0) break
    at = end + close.length
    if (amp >= 0 && amp < at) amp = xml.indexOf("&", at)
    for (let k = 0; k < LITERAL.length; k++) if (next[k]! >= 0 && next[k]! < at) next[k] = xml.indexOf(LITERAL[k]![0], at)
  }
  checkTags(count, max)
  checkPieces(xml)
  return count
}

/** Characters that libxml2 may copy to join texts, which takes it up to 3 seconds. */
const MAX_JOINED = 3e10

/**
 * Comments and processing instructions cut a text into pieces. The schema check of libxml2 joins them one by
 * one, and goes through all it has so far each time. CDATA sections are part of the text around them.
 */
const checkPieces = (xml: string) => {
  let joined = 0
  /** Where the text began, and how far it was looked at. */
  let start = 0
  let at = 0
  let [comment, instruction] = [xml.indexOf("<!--"), xml.indexOf("<?", 1)]
  while (comment >= 0 || instruction >= 0) {
    const isComment = comment >= 0 && (instruction < 0 || comment < instruction)
    const next = isComment ? comment : instruction
    for (let lt = xml.indexOf("<", at); lt >= 0 && lt < next; lt = xml.indexOf("<", at)) {
      if (xml.startsWith("<![CDATA[", lt)) at = xml.indexOf("]]>", lt) + 3
      else at = start = tagEnd(xml, lt)
      // Not well-formed.
      if (at <= lt) return
    }
    // Otherwise it only looks like one, in a CDATA section or an attribute.
    if (at <= next) {
      joined += next - start
      if (joined > MAX_JOINED) throw new XmlLimitError("a long text has very many comments or processing instructions inside")
      const end = xml.indexOf(isComment ? "-->" : "?>", next + 2)
      if (end < 0) return
      at = end + (isComment ? 3 : 2)
    }
    if (comment >= 0 && comment < at) comment = xml.indexOf("<!--", at)
    if (instruction >= 0 && instruction < at) instruction = xml.indexOf("<?", at)
  }
}

/** Behind the tag that begins here; 0 if it never ends. */
export const tagEnd = (xml: string, at: number): number => {
  for (; at < xml.length; at++) {
    const c = xml.charCodeAt(at)
    if (c === 62 /* > */) return at + 1
    if (c === 34 || c === 39) {
      at = xml.indexOf(c === 34 ? '"' : "'", at + 1)
      if (at < 0) return 0
    }
  }
  return 0
}

/**
 * Bytes of XML, enough for attachments of 180 MB. libxml2 has at most 2 GB of memory, needs several times
 * the size of the file, and libxml2-wasm does not notice when there is none left.
 */
export const MAX_XML = 250 * 1024 * 1024

export const checkName = (length: number) => {
  if (length > MAX_NAME) throw new XmlLimitError(`a name or namespace has more than ${MAX_NAME.toLocaleString("en")} characters`)
}

const checkDepth = (depth: number) => {
  if (depth > MAX_DEPTH) throw new XmlLimitError(`elements are nested more than ${MAX_DEPTH} levels deep`)
}

/** What the caller has set, or else the default. */
export const maxTagsOf = ({ maxTags }: { readonly maxTags?: number | undefined }): number => {
  if (maxTags === undefined) return MAX_TAGS
  if (typeof maxTags !== "number" || !(maxTags >= 1 && (Number.isInteger(maxTags) || maxTags === Infinity))) throw new TypeError(`The option maxTags must be a whole number of at least 1, not ${typeof maxTags === "string" ? JSON.stringify(maxTags) : String(maxTags)}.`)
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
  let tags = countInText(xml, maxTags)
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
    let attributes = 0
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
        if (c === 61) {
          checkTags(++tags, maxTags)
          checkAttributes(++attributes)
        }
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
