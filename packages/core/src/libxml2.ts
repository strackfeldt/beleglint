// XML Schema validation with libxml2: the reference for what is valid, and the only source of messages.
import { ParseOption, XmlBufferInputProvider, XmlDocument, XmlParseError, XmlValidateError, XsdValidator, xmlRegisterInputProvider } from "libxml2-wasm"
import { isAnyURI, trim } from "./fast/text.ts"
import { declareUtf8, decodeXml, UnreadableError } from "./input.ts"
import type { XsdStep } from "./types.ts"

export type { XsdValidator }

// libxml2 resolves xs:import/xs:include through one global input provider; schema files are
// registered under a virtual root so relative schemaLocations resolve within the rule data.
const XSD_ROOT = "/beleglint-rules/"
let provider: XmlBufferInputProvider | undefined
const registerSchemaFile = (path: string, bytes: Uint8Array) => {
  if (!provider) {
    provider = new XmlBufferInputProvider({})
    xmlRegisterInputProvider(provider)
  }
  provider.addBuffer(XSD_ROOT + path, bytes)
}

export const compileSchema = (step: XsdStep, need: (path: string) => Uint8Array): XsdValidator => {
  for (const f of step.files) registerSchemaFile(f, need(f))
  registerSchemaFile(step.schema, need(step.schema))
  const xsdDoc = XmlDocument.fromBuffer(need(step.schema), { url: XSD_ROOT + step.schema })
  try {
    return XsdValidator.fromDoc(xsdDoc)
  } finally {
    xsdDoc.dispose()
  }
}

const URI_ERROR = /^Element '[^']*'(?:, attribute '[^']*')?: '([^]*)' is not a valid value of the atomic type 'xs:anyURI'\.$/
// libxml2 rejects dates and times with white space around them, which XML Schema allows.
const DATE_ERROR = /^Element '[^']*'(?:, attribute '[^']*')?: '([^']*)' is not a valid value of the atomic type 'xs:(date|time|dateTime|gYear|gYearMonth|gMonth|gMonthDay|gDay|duration)'\.$/
const dateTypes = new Map<string, XsdValidator>()
/** Whether KoSIT's validator accepts the value that an error is about. */
const isMistaken = (message: string): boolean => {
  const uri = URI_ERROR.exec(message)
  if (uri) return isAnyURI(uri[1]!)
  const [, value, type] = DATE_ERROR.exec(message) ?? []
  if (value === undefined || !type || trim(value) === value) return false
  const xml = <A>(text: string, f: (doc: XmlDocument) => A): A => {
    const doc = XmlDocument.fromString(text)
    try {
      return f(doc)
    } finally {
      doc.dispose()
    }
  }
  let validator = dateTypes.get(type)
  if (!validator) dateTypes.set(type, (validator = xml(`<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="v" type="xs:${type}"/></xs:schema>`, (doc) => XsdValidator.fromDoc(doc))))
  const v = validator
  return xml(`<v>${trim(value).replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)}</v>`, (doc) => {
    try {
      v.validate(doc)
      return true
    } catch (e) {
      if (!(e instanceof XmlValidateError)) throw e
      return false
    }
  })
}

const NAMESPACE_ERROR = /is not a valid URI\s*$/
/**
 * Any text can be the name of a namespace, but libxml2 wants a URI. Others are written as one here;
 * no schema that it reads can know them.
 */
const withValidNamespaces = (bytes: Uint8Array): Uint8Array =>
  new TextEncoder().encode(
    declareUtf8(decodeXml(bytes))
      .replace(/<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<\?[^]*?\?>|<(?:"[^"]*"|'[^']*'|[^>"'])*>/g, (tag) =>
        /^<[!?]/.test(tag)
          ? tag
          : tag.replace(/(\s)([^\s=]+)(\s*=\s*)("[^"]*"|'[^']*')/g, (all, blank: string, name: string, equals: string, quoted: string) => {
              const uri = quoted.slice(1, -1)
              return !/^xmlns(?::|$)/.test(name) || uri === "" || /^[A-Za-z][A-Za-z0-9+.-]*:(?!\/\/[^/]*:[^/]*[^/\d])(?:[A-Za-z0-9._~:/?#@!$&()*+,;=-]|%[0-9A-Fa-f]{2})*$/.test(uri) ? all : `${blank}${name}${equals}"urn:x:${encodeURIComponent(uri).replace(/'/g, "%27")}"`
            }),
      ),
  )

const read = (bytes: Uint8Array): XmlDocument => {
  // Whether an xml:id is a name and occurs only once is no question of being well-formed.
  const parse = (b: Uint8Array) => XmlDocument.fromBuffer(b, { option: ParseOption.XML_PARSE_SKIP_IDS })
  try {
    try {
      return parse(bytes)
    } catch (e) {
      if (!(e instanceof XmlParseError) || !e.details.every((d) => NAMESPACE_ERROR.test(d.message))) throw e
      return parse(withValidNamespaces(bytes))
    }
  } catch (e) {
    if (!(e instanceof XmlParseError)) throw e
    throw new UnreadableError(e.message.trim().split("\n")[0], { cause: e })
  }
}

/** @param corrected whether to leave out errors that are mistaken; for shipped schemas */
export const schemaErrors = (validator: XsdValidator, bytes: Uint8Array, corrected: boolean): Array<{ message: string; line?: number }> => {
  const xdoc = read(bytes)
  try {
    validator.validate(xdoc)
    return []
  } catch (e) {
    if (!(e instanceof XmlValidateError)) throw e
    return e.details.map((d) => ({ message: d.message.trim(), ...(d.line ? { line: d.line } : {}) })).filter((d) => !corrected || !isMistaken(d.message))
  } finally {
    xdoc.dispose()
  }
}
