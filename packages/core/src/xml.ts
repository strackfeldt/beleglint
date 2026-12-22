// The full XML parser: reads everything and says what is wrong with malformed input. fast/tree.ts
// reads ordinary documents, so this one (and Effect with it) is loaded only for the others.
import { Effect, Stream } from "effect"
import { Xml } from "effect/encoding"
import { attach, CharacterData, Document, Element, type Node } from "./dom.ts"

export * from "./dom.ts"

export const parseXmlDocument = (xml: string): Document => {
  // The input is already buffered. Allow a single base64 attachment up to its
  // length instead of imposing the decoder's default 10 MiB token limit.
  const events = Stream.make(xml).pipe(
    Stream.pipeThroughChannel(Xml.decodeString({ namespaces: "strict", maxTokenSize: Math.max(1, xml.length) })),
    Stream.runCollect,
    Effect.runSync,
  )
  const doc = new Document()
  let parent: Node = doc
  for (const event of events) {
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
  return doc
}

/** Why parseXmlDocument failed, e.g. "Unsupported". */
export const errorKind = (e: unknown) => (Xml.isXmlError(e) ? e.kind : undefined)
