// How large an invoice may be. The size of the XML says little: attachments take up no more than their
// length, but every tag and attribute takes up many times its own. So these are counted, by both
// parsers while they read, and wherever the XML comes from.
//
// libxml2 runs without its own limits for depth, names and entities, because they come with one of 10 MB
// for a text, which attachments exceed. It only sees what our parsers have read, so they limit all that:
// names and depth here, and entities, as documents with a DOCTYPE are rejected.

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

/** The CDATA sections and references of a document: the parsers begin to count from here. */
export const countInText = (xml: string, max: number): number => {
  let count = 0
  for (const start of ["&", "<![CDATA["]) for (let i = xml.indexOf(start); i >= 0 && count <= max; i = xml.indexOf(start, i + 1)) count++
  checkTags(count, max)
  checkPieces(xml)
  return count
}

/** Characters that libxml2 may copy to join texts, which takes it up to 3 seconds. */
const MAX_JOINED = 3e10

/**
 * Comments and processing instructions cut a text into pieces. The schema check of libxml2 joins them one by
 * one, and goes through all it has so far each time. What looks like a comment in a CDATA section counts, too.
 */
const checkPieces = (xml: string) => {
  let joined = 0
  /** Where the text began, and where its last piece did. */
  let start = 0
  let piece = 0
  let [comment, instruction] = [xml.indexOf("<!--"), xml.indexOf("<?", 1)]
  while (comment >= 0 || instruction >= 0) {
    const isComment = comment >= 0 && (instruction < 0 || comment < instruction)
    const at = isComment ? comment : instruction
    if (xml.indexOf("<", piece) < at) start = xml.lastIndexOf(">", at) + 1
    joined += at - start
    if (joined > MAX_JOINED) throw new XmlLimitError("a long text has very many comments or processing instructions inside")
    const end = xml.indexOf(isComment ? "-->" : "?>", at + 2)
    if (end < 0) return
    piece = end + (isComment ? 3 : 2)
    if (comment >= 0 && comment < piece) comment = xml.indexOf("<!--", piece)
    if (instruction >= 0 && instruction < piece) instruction = xml.indexOf("<?", piece)
  }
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
