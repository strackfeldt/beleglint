// The full XML parser: reads everything and says what is wrong with malformed input. fast/tree.ts
// reads ordinary documents, so this one (and Effect with it) is loaded only for the others.
import { Effect, Stream } from "effect"
import { Xml } from "effect/encoding"
import { attach, CharacterData, Document, Element, type Node } from "./dom.ts"
import { lineBreaks, withSpaces } from "./fast/text.ts"
import { checkLimits, MAX_DEPTH, tagEnd } from "./xml-limits.ts"

export * from "./dom.ts"

/** Read piece by piece, so that only the document takes up memory, and not also everything the parser reports. */
function* pieces(xml: string) {
  const SIZE = 65536
  for (let at = 0; at < xml.length || at === 0; ) {
    let end = at + SIZE
    if (xml.charCodeAt(end - 1) >= 0xd800 && xml.charCodeAt(end - 1) <= 0xdbff) end++ // keep surrogate pairs together
    yield xml.slice(at, end)
    at = end
  }
}

const LONG = 1_000_000
/**
 * Effect replaces every line break in an attribute at once, which takes gigabytes if there are very many (see
 * inParts). So very long ones get their spaces here. Nothing moves by that, but errors have to be counted anew.
 */
const withoutLongLines = (s: string): string => {
  const out: string[] = []
  let done = 0
  for (let at = s.indexOf("<"); at >= 0; at = s.indexOf("<", at)) {
    const close = s.startsWith("<!--", at) ? "-->" : s.startsWith("<![CDATA[", at) ? "]]>" : s.startsWith("<?", at) ? "?>" : undefined
    // In a tag that never ends, Effect still reads the attributes.
    const end = close ? s.indexOf(close, at + 2) + close.length : tagEnd(s, at) || s.length
    // Not well-formed.
    if (end <= at) break
    if (!close && end - at > LONG)
      for (const m of s.slice(at, end).matchAll(/"[^"]*"|'[^']*'/g)) {
        if (m[0].length < LONG) continue
        out.push(s.slice(done, at + m.index), withSpaces(m[0]))
        done = at + m.index + m[0].length
      }
    at = end
  }
  if (done === 0) return s
  out.push(s.slice(done))
  return out.join("")
}

/** Where line `line` begins. */
const startOf = (s: string, line: number): number => {
  let at = 0
  for (let n = 1; n < line; n++) at = s.indexOf("\n", at) + 1
  return at
}
/** The error with its place in the document itself instead of the one that was read. */
const placed = (e: unknown, read: string, xml: string): unknown => {
  if (!Xml.isXmlError(e) || e.line === undefined || e.column === undefined) return e
  const at = startOf(read, e.line) + e.column - 1
  let line = 1
  let start = 0
  for (let next = xml.indexOf("\n"); next >= 0 && next < at; next = xml.indexOf("\n", start)) {
    line++
    start = next + 1
  }
  const column = at - start + 1
  return new Xml.XmlError({ kind: e.kind, message: e.message.replace(/ at line \d+, column \d+$/, ` at line ${line}, column ${column}`), line, column })
}

export const parseXmlDocument = (source: string, maxTags = Infinity): Document => {
  checkLimits(source, maxTags)
  const xml = withoutLongLines(lineBreaks(source))
  const doc = new Document()
  let parent: Node = doc
  const read = (event: Xml.Event) => {
    switch (event._tag) {
      case "Doctype":
        // Effect skips DTD defaults. Never let XPath see a different set of
        // attributes from the schema validator, which parses the original bytes.
        throw new Xml.XmlError({ kind: "Unsupported", message: "DOCTYPE declarations are not supported" })
      case "StartElement": {
        const element = new Element(event)
        attach(parent, element)
        parent = element
        break
      }
      case "EndElement":
        parent = parent.parentNode!
        break
      case "Text":
        if (parent !== doc) attach(parent, new CharacterData(3, "#text", event.text))
        break
      case "Comment":
        attach(parent, new CharacterData(8, "#comment", event.text))
        break
      case "ProcessingInstruction":
        attach(parent, new CharacterData(7, event.target, event.data))
        break
    }
  }
  // The input is already buffered. Allow a single base64 attachment up to its
  // length instead of imposing the decoder's default 10 MiB token limit.
  // One piece at a time, so that no more than its events are in memory.
  try {
    Stream.fromIterable(pieces(xml), { chunkSize: 1 }).pipe(
      Stream.pipeThroughChannel(Xml.decodeString({ namespaces: "strict", maxDepth: MAX_DEPTH, maxTokenSize: Math.max(1, xml.length) })),
      Stream.runForEachArray((events) => Effect.sync(() => events.forEach(read))),
      Effect.runSync,
    )
  } catch (e) {
    throw placed(e, xml, lineBreaks(source))
  }
  return doc
}

/** Why parseXmlDocument failed, e.g. "Unsupported". */
export const errorKind = (e: unknown) => (Xml.isXmlError(e) ? e.kind : undefined)
