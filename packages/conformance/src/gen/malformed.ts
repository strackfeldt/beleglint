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
export const nationalVariants = (ubl: string, cii: string): CorpusItem[] => [
  ...Object.entries({ ubl, cii }).map(([syntax, xml]) => ({ name: `names/as-it-is-${syntax}`, origin: "names" as const, bytes: enc(xml) })),
  ...Object.entries(NATIONAL).flatMap(([language, [prefix, element, attribute]]) => {
    const instruction = (xml: string) => xml.replace(/<(?:\w+:)?(?:Invoice|CrossIndustryInvoice)\b/, (root) => `<?${element} ${attribute}="1"?>${root}`)
    const extension = (uri: string) =>
      ubl.replace(
        /<(?:\w+:)?Invoice\b[^>]*>/,
        (root) =>
          `${root}<e:UBLExtensions xmlns:e="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"><e:UBLExtension><e:ExtensionContent><${prefix}:${element} xmlns:${prefix}="${uri}" ${prefix}:${attribute}="1" ${attribute}="2"><${prefix}:${attribute}>3</${prefix}:${attribute}></${prefix}:${element}></e:ExtensionContent></e:UBLExtension></e:UBLExtensions>`,
      )
    const files = { "instruction-ubl": instruction(ubl), "instruction-cii": instruction(cii), extension: extension("urn:example:erp"), "extension-iri": extension(`http://example.com/${element}`) }
    return Object.entries(files).map(([name, xml]) => ({ name: `names/${language}-${name}`, origin: "names" as const, bytes: enc(xml) }))
  }),
]

/** CDATA sections between elements, where only white space may be, and beside text. */
export const cdataVariants = (ubl: string, cii: string): CorpusItem[] =>
  Object.entries({ ubl: [ubl, "cbc:DocumentCurrencyCode", "cac:PostalAddress", "cbc:IssueDate"], cii: [cii, "ram:InvoiceCurrencyCode", "ram:PostalTradeAddress", "ram:TypeCode"] } as const).flatMap(([syntax, [xml, top, nested, simple]]) => {
    const before = (tag: string, s: string) => xml.replace(`<${tag}`, () => `${s}<${tag}`)
    const inside = (change: (v: string) => string) => xml.replace(new RegExp(`(<${simple}(?: [^>]*)?>)([^<]*)`), (_, tag: string, v: string) => tag + change(v))
    const between = { empty: "<![CDATA[]]>", blank: "<![CDATA[ ]]>", line: "<![CDATA[\n]]>", lines: "<![CDATA[\r\n\t]]>", several: "<![CDATA[]]> <![CDATA[ ]]><!-- --><![CDATA[]]>", text: "<![CDATA[x]]>", "text-before": "x<![CDATA[]]>", "text-after": "<![CDATA[ ]]>x", "text-around": "x<![CDATA[ ]]>y", reference: "<![CDATA[&#32;]]>" }
    const files = {
      ...Object.fromEntries(Object.entries(between).flatMap(([label, s]) => [[label, before(top, s)], [`nested-${label}`, before(nested, s)]])),
      "value-empty-before": inside((v) => `<![CDATA[]]>${v}`),
      "value-empty-after": inside((v) => `${v}<![CDATA[]]>`),
      "value-blank-after": inside((v) => `${v}<![CDATA[ ]]>`),
      "value-parts": inside((v) => `${v.slice(0, 1)}<![CDATA[${v.slice(1)}]]>`),
      "value-only-empty": inside(() => "<![CDATA[]]>"),
    }
    return Object.entries(files).map(([name, s]) => ({ name: `malformed/cdata-${syntax}-${name}`, origin: "malformed" as const, bytes: enc(s) }))
  })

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
    "target-with-colon": before("<?a:b c?>"),
    "two-byte-order-marks": "\ufeff\ufeff" + xml,
    ...Object.fromEntries(
      (["1.0", "1.2"] as const).flatMap((v) =>
        [["", xml], ["-delete", note("a\u007fb")]].flatMap(([label, s]) => [
          [`mark-version-${v}${label}`, "\ufeff" + version(v, s)],
          [`utf-16le-version-${v}${label}`, utf16(version(v, s))],
          [`utf-16be-version-${v}${label}`, utf16(version(v, s), true)],
          [`latin-1-version-${v}${label}`, new Uint8Array(Buffer.from(encoding("ISO-8859-1", version(v, s)).replace(/[^\0-\xff]/g, "?"), "latin1"))],
        ]),
      ),
    ),
    "ascii-wrong-byte": new Uint8Array(Buffer.from(encoding("US-ASCII", note("\xe4")), "latin1")),
    "ascii-wrong-byte-crlf": new Uint8Array(Buffer.from(encoding("US-ASCII", note("\xe4")).replace("?>", "?>\r\n"), "latin1")),
    ascii: new Uint8Array(Buffer.from(encoding("US-ASCII", note("a")).replace(/[^\0-\x7f]/g, "?"), "latin1")),
    ...Object.fromEntries(
      ["ISO-8859-1", "ISO-8859-15", "windows-1252"].map((name) => [`control-in-${name}`, new Uint8Array(Buffer.from(encoding(name, inside("ID", () => "\x80\x85\xa4")).replace(/[^\0-\xff]/g, "?"), "latin1"))]),
    ),
    // What the first bytes say, and what the declaration says.
    ...Object.fromEntries(
      ["", "UTF-8", "UTF-16", "UTF-16LE", "UTF-16BE", "ISO-8859-1", "US-ASCII", "ISO-8859-10", "macintosh"].flatMap((name) => {
        const s = xml.replace(/ encoding="[^"]*"/, name && ` encoding="${name}"`).replace(/[^\0-\x7f]/g, "?")
        const le = (s: string) => Buffer.from(s, "utf16le")
        return Object.entries({ "utf-8": enc(s), "utf-8-marked": enc("\ufeff" + s), "utf-16le": le(s), "utf-16le-marked": le("\ufeff" + s), "utf-16be": le(s).swap16(), "utf-16be-marked": le("\ufeff" + s).swap16() }).map(([label, bytes]) => [`${label}-says-${name || "nothing"}`, new Uint8Array(bytes)])
      }),
    ),
    "utf-16le-bare": new Uint8Array(Buffer.from(xml.replace(/^[^]*?(?=<(?:\w+:)?Invoice)/, ""), "utf16le")),
    "utf-16be-bare": new Uint8Array(Buffer.from(xml.replace(/^[^]*?(?=<(?:\w+:)?Invoice)/, ""), "utf16le").swap16()),
    "no-declaration": xml.replace(/^<\?xml[^>]*\?>/, ""),
    "long-declaration": new Uint8Array(Buffer.from(encoding("ISO-8859-1", note("\xe4")).replace(" encoding", `${" ".repeat(220)}encoding`).replace(/[^\0-\xff]/g, "?"), "latin1")),
    "declaration-out-of-order": xml.replace('version="1.0" encoding="UTF-8"', 'encoding="UTF-8" version="1.0"'),
    "declaration-without-version": xml.replace('version="1.0" ', ""),
    ...Object.fromEntries(
      Object.entries({ blank: "a b", "two-fragments": "http://foo#b#c", percent: "%zz", quote: "it&apos;s &quot;", markup: "&lt;&amp;", "with-line": "a\nb", iri: "http://müller.example/ř" }).flatMap(([label, uri]) => {
        const declared = xml.replace(/<(?:\w+:)?Invoice\b/, (root) => `${root} xmlns:zz="${uri}"`)
        // The same namespace as before, written with a reference.
        return [
          [`namespace-${label}`, declared],
          [`namespace-${label}-reference`, declared.replace(/"urn:oasis:/g, '"urn&#58;oasis:')],
          [`namespace-${label}-wrong-date`, inside("IssueDate", () => "x", declared)],
        ]
      }),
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
