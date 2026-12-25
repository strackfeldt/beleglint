// Files that are not well-formed, or nearly not: whether both sides agree on what XML is.
import type { CorpusItem } from "../corpus.ts"

const enc = (s: string) => new TextEncoder().encode(s)

/** @param xml an accepted UBL invoice in UTF-8 that begins with an XML declaration */
export const malformedVariants = (xml: string): CorpusItem[] => {
  const before = (s: string) => xml.replace("<cbc:DocumentCurrencyCode", () => `${s}<cbc:DocumentCurrencyCode`)
  const note = (s: string) => before(`<cbc:Note>${s}</cbc:Note>`)
  const version = (v: string, s = xml) => s.replace('version="1.0"', `version="${v}"`)
  const encoding = (name: string, s = xml) => s.replace(/encoding="[^"]*"/, `encoding="${name}"`)
  const extension = (attribute: string) =>
    xml.replace(
      /<(?:\w+:)?Invoice\b[^>]*>/,
      (root) => `${root}<e:UBLExtensions xmlns:e="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><e:UBLExtension><e:ExtensionContent><x ${attribute}/></e:ExtensionContent></e:UBLExtension></e:UBLExtensions>`,
    )
  const files: Record<string, string | Uint8Array> = {
    "as-it-is": xml,
    truncated: xml.slice(0, -20),
    "two-roots": xml + "<a/>",
    "text-after": xml + "a",
    "blank-before": " " + xml,
    "only-a-blank": " ",
    "only-text": "hello",
    "other-root": "<a/>",
    "unknown-prefix": before("<zz:a/>"),
    "two-colons": before("<a:b:c/>"),
    "name-with-digit": before("<1a/>"),
    "same-attribute": before('<cbc:Note a="1" a="2">x</cbc:Note>'),
    "same-attribute-by-namespace": before('<cbc:Note xmlns:p="urn:a" xmlns:q="urn:a" p:a="1" q:a="2">x</cbc:Note>'),
    "attributes-without-space": before('<cbc:Note a="1"b="2">x</cbc:Note>'),
    "xml-prefix": before('<cbc:Note xmlns:xml="urn:a">x</cbc:Note>'),
    "empty-prefix": before('<a xmlns:p="">x</a>'),
    entity: note("&nbsp;"),
    ampersand: note("a & b"),
    "less-than": note("a < b"),
    "end-of-cdata": note("]]>"),
    "two-hyphens": note("<!-- a -- b -->"),
    "declaration-inside": note("<?xml a?>"),
    "control-character": note("\u0001"),
    "reference-to-control": note("&#1;"),
    "reference-too-high": note("&#x110000;"),
    "reference-to-surrogate": note("&#xD800;"),
    ffff: note("\uffff"),
    "next-line": note("a\u0085b"),
    "byte-order-mark": "\ufeff" + xml,
    "not-utf-8": new Uint8Array(Buffer.from(note("\xff\xfe"), "latin1")),
    "unknown-encoding": encoding("x-none"),
    "latin-1": new Uint8Array(Buffer.from(encoding("ISO-8859-1", note("ä")), "latin1")),
    "utf-16": new Uint8Array(Buffer.from("\ufeff" + encoding("UTF-16"), "utf16le")),
    standalone: xml.replace("?>", ' standalone="maybe"?>'),
    doctype: xml.replace("?>", "?><!DOCTYPE a>"),
    "doctype-with-entity": note("&e;").replace("?>", '?><!DOCTYPE a [<!ENTITY e "x">]>'),
    "version-1.1": version("1.1"),
    "version-1.1-next-line": version("1.1", note("a\u0085b")),
    "version-1.1-control": version("1.1", note("a\u0090b")),
    "version-1.1-delete": version("1.1", note("a\u007fb")),
    "version-1.2": version("1.2"),
    "version-1.00": version("1.00"),
    "version-2.0": version("2.0"),
    "name-umlaut": extension('ä="1"'),
    "name-greek": extension('α="1"'),
    "name-chinese": extension('\u4e00="1"'),
    "name-newer-letter": extension('\u0370="1"'),
    "name-ligature": extension('\u0132="1"'),
    "name-beyond-16-bits": extension('\u{10000}="1"'),
    "prefix-newer-letter": extension('xmlns:\u0370="urn:a"'),
    "target-newer-letter": note("<?\u0370 a?>"),
  }
  return Object.entries(files).map(([name, content]) => ({ name: `malformed/${name}`, origin: "malformed", bytes: typeof content === "string" ? enc(content) : content }))
}
