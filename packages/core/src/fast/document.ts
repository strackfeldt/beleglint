// Builds the full document from source that parseTree has accepted, so nothing is checked here.
import { attach, CharacterData, Document, Element, type Node } from "../dom.ts"
import { attributeValue, decodeText } from "./tree.ts"

const TAG = /[^\s/>]+/y
const ATTRIBUTE = /\s*([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y

/** The element that `xml` is, as a child of an element with the given start tag. */
export const fragment = (startTag: string, xml: string): Element => {
  const doc = new Document()
  fillDocument(doc, startTag + xml)
  return doc.documentElement!.children[0]!
}

export const fillDocument = (doc: Document, s: string) => {
  let parent: Node = doc
  let text = ""
  const flush = () => {
    if (text !== "" && parent !== doc) attach(parent, new CharacterData(3, "#text", text))
    text = ""
  }
  let i = s.startsWith("<?xml") && /\s/.test(s[5]!) ? s.indexOf("?>") + 2 : 0
  while (i < s.length) {
    const lt = s.indexOf("<", i)
    if (lt !== i) text += decodeText(lt < 0 ? s.slice(i) : s.slice(i, lt))
    if (lt < 0) break
    if (s.startsWith("<![CDATA[", lt)) {
      const end = s.indexOf("]]>", lt)
      text += s.slice(lt + 9, end)
      i = end + 3
      continue
    }
    flush()
    if (s.startsWith("<!--", lt)) {
      const end = s.indexOf("-->", lt + 4)
      attach(parent, new CharacterData(8, "#comment", s.slice(lt + 4, end)))
      i = end + 3
    } else if (s.startsWith("<?", lt)) {
      const end = s.indexOf("?>", lt)
      const [, target, data] = /^([^ \t\n]+)[ \t\n]*([^]*)$/.exec(s.slice(lt + 2, end))!
      attach(parent, new CharacterData(7, target!, data!))
      i = end + 2
    } else if (s.startsWith("</", lt)) {
      parent = parent.parentNode!
      i = s.indexOf(">", lt) + 1
    } else {
      TAG.lastIndex = lt + 1
      const name = TAG.exec(s)![0]
      const attributes: Record<string, string> = Object.create(null) // "__proto__" is a name like any other
      i = ATTRIBUTE.lastIndex = TAG.lastIndex
      for (let m = ATTRIBUTE.exec(s); m; m = ATTRIBUTE.exec(s)) {
        attributes[m[1]!] = attributeValue(m[2] ?? m[3]!)
        i = ATTRIBUTE.lastIndex
      }
      const colon = name.indexOf(":")
      const own = attributes[colon < 0 ? "xmlns" : "xmlns:" + name.slice(0, colon)]
      const namespace = own ?? parent.lookupNamespaceURI(colon < 0 ? null : name.slice(0, colon)) ?? undefined
      const element = new Element({ name, localName: name.slice(colon + 1), namespace, attributes })
      attach(parent, element)
      const end = s.indexOf(">", i)
      if (s[end - 1] !== "/") parent = element
      i = end + 1
    }
  }
}
