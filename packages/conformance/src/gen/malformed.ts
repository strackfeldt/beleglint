// Files that are not well-formed, or nearly not: whether both sides agree on what XML is.
import type { CorpusItem } from "../corpus.ts"

const enc = (s: string) => new TextEncoder().encode(s)

// As software in these countries names its own data.
const NATIONAL: Readonly<Record<string, readonly [prefix: string, element: string, attribute: string]>> = {
  czech: ["účetnictví", "ČísloObjednávky", "řádek"],
  polish: ["księgowość", "NumerZamówienia", "źródło"],
  hungarian: ["könyvelés", "RendelésSzám", "űrlapőr"],
  greek: ["λογιστήριο", "ΑριθμόςΤιμολογίου", "σειρά"],
  russian: ["бухгалтерия", "НомерЗаказа", "объём"],
  ukrainian: ["облік", "НомерРахунку", "їхній"],
  turkish: ["muhasebe", "SiparişNumarası", "satır"],
  // Letters that XML 1.0 does not know.
  romanian: ["contabilitate", "NumărComandă", "secțiune"],
}

/** Names of other languages in processing instructions, and in extensions, which only UBL has. */
export const nationalVariants = (ubl: string, cii: string): CorpusItem[] =>
  Object.entries(NATIONAL).flatMap(([language, [prefix, element, attribute]]) =>
    (["1.0", "1.1"] as const).flatMap((version) => {
      const instruction = (xml: string) => xml.replace(/<(?:\w+:)?(?:Invoice|CrossIndustryInvoice)\b/, (root) => `<?${element} ${attribute}="1"?>${root}`)
      const extension = (uri: string) =>
        ubl.replace(
          /<(?:\w+:)?Invoice\b[^>]*>/,
          (root) =>
            `${root}<e:UBLExtensions xmlns:e="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><e:UBLExtension><e:ExtensionContent><${prefix}:${element} xmlns:${prefix}="${uri}" ${prefix}:${attribute}="1" ${attribute}="2"><${prefix}:${attribute}>3</${prefix}:${attribute}></${prefix}:${element}></e:ExtensionContent></e:UBLExtension></e:UBLExtensions>`,
        )
      const files = { "instruction-ubl": instruction(ubl), "instruction-cii": instruction(cii), extension: extension("urn:example:erp"), "extension-iri": extension(`http://example.com/${element}`) }
      return Object.entries(files).map(([name, xml]) => ({ name: `malformed/${language}-${name}-${version}`, origin: "malformed" as const, bytes: enc(xml.replace('version="1.0"', `version="${version}"`)) }))
    }),
  )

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
  const utf16 = (s: string, big = false) => {
    const bytes = Buffer.from("\ufeff" + encoding("UTF-16", s), "utf16le")
    return new Uint8Array(big ? bytes.swap16() : bytes)
  }
  const inside = (field: string, change: (v: string) => string, s = xml) => s.replace(new RegExp(`(<cbc:${field}(?: [^>]*)?>)([^<]*)`), (_, tag: string, v: string) => tag + change(v))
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
    "name-romanian": extension('num\u0103r\u0219="1"'),
    "name-1.1-newer-letter": version("1.1", extension('\u0370="1"')),
    "name-1.1-beyond-16-bits": version("1.1", extension('\u{10000}="1"')),
    "target-with-colon": before("<?a:b c?>"),
    "two-byte-order-marks": "\ufeff\ufeff" + xml,
    ...Object.fromEntries(
      (["1.0", "1.1", "1.2"] as const).flatMap((v) =>
        [["", xml], ["-delete", note("a\u007fb")]].flatMap(([label, s]) => [
          [`mark-version-${v}${label}`, "\ufeff" + version(v, s)],
          [`utf-16le-version-${v}${label}`, utf16(version(v, s))],
          [`utf-16be-version-${v}${label}`, utf16(version(v, s), true)],
          [`latin-1-version-${v}${label}`, new Uint8Array(Buffer.from(encoding("ISO-8859-1", version(v, s)).replace(/[^\0-\xff]/g, "?"), "latin1"))],
        ]),
      ),
    ),
    ...Object.fromEntries(
      Object.entries({ "line-separator": "\u2028", "next-line": "\u0085", return: "\r", "return-next-line": "\r\u0085", "reference-to-next-line": "&#x85;", "reference-to-line-separator": "&#x2028;" }).flatMap(([label, end]) => [
        [`version-1.1-date-${label}`, version("1.1", inside("IssueDate", (v) => end + v))],
        [`version-1.1-amount-${label}`, version("1.1", inside("PayableAmount", (v) => end + v))],
        [`version-1.1-tag-${label}`, version("1.1", before(`<cbc:Note${end}>x</cbc:Note>`))],
      ]),
    ),
    "namespace-no-uri": extension('xmlns:a="u v"'),
    "namespace-bad-host": extension('xmlns:a="http://[x"'),
    "namespace-in-text": before('<!-- xmlns="a b" --><cbc:Note>x xmlns="a b" ></cbc:Note>').replace("<x ", '<x xmlns="a b" '),
    "xml-id-no-name": extension('xml:id="1 2"'),
    "xml-id-twice": extension('xml:id="a"').replace(/(<x xml:id="a"\/>)/, "<x>$1$1</x>"),
    ...Object.fromEntries(
      Object.entries({ "cdata-end": "]]&gt;", ampersand: "&amp;", "less-than": "&lt;", "greater-than": "&gt;", quote: "&quot;", apostrophe: "&apos;", tab: "&#9;", return: "&#13;", delete: "&#127;", reference: "&amp;lt;", element: "&lt;/v>" }).flatMap(([label, text]) => [
        [`date-${label}`, inside("IssueDate", (v) => ` ${v}${text} `)],
        [`currency-${label}`, inside("DocumentCurrencyCode", (v) => ` ${v}${text} `)],
        [`uri-${label}`, xml.replace("<cbc:ID>", () => `<cbc:ID schemeURI=" http://example.com/${text} ">`)],
      ]),
    ),
  }
  return Object.entries(files).map(([name, content]) => ({ name: `malformed/${name}`, origin: "malformed", bytes: typeof content === "string" ? enc(content) : content }))
}
