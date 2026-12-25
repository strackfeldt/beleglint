// The full XML parser: reads everything and says what is wrong with malformed input. fast/tree.ts
// reads ordinary documents, so this one (and Effect with it) is loaded only for the others.
import { Effect, Stream } from "effect"
import { Xml } from "effect/encoding"
import { attach, CharacterData, Document, Element, type Node } from "./dom.ts"
import { checkLimits, MAX_DEPTH } from "./xml-limits.ts"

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

export const parseXmlDocument = (xml: string, maxTags = Infinity): Document => {
  checkLimits(xml, maxTags)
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
  Stream.fromIterable(pieces(xml), { chunkSize: 1 }).pipe(
    Stream.pipeThroughChannel(Xml.decodeString({ namespaces: "strict", maxDepth: MAX_DEPTH, maxTokenSize: Math.max(1, xml.length) })),
    Stream.runForEachArray((events) => Effect.sync(() => events.forEach(read))),
    Effect.runSync,
  )
  return doc
}

/** Why parseXmlDocument failed, e.g. "Unsupported". */
export const errorKind = (e: unknown) => (Xml.isXmlError(e) ? e.kind : undefined)
