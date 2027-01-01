// The kinds of XML Schema errors, each with a page under /rules/. beleglint reports them all as "XSD". Validators in
// Java, such as KoSIT's, name them by the codes of the XML Schema standard, and people search for those, so these are
// the addresses. Which message belongs to which code was compared with the validator that is part of Java.
//
// The checker loads this file. The explanations are in schema-errors.ts.
import type { Localized } from "./i18n.ts"

export interface SchemaErrorKind {
  /** The code in the address. */
  id: string
  /** Codes for the same mistake, which lead to the same page. */
  also: ReadonlyArray<string>
  title: Localized
  /** The messages of libxml2, which beleglint reports. */
  pattern: RegExp
}

export const schemaErrorKinds: ReadonlyArray<SchemaErrorKind> = [
  {
    id: "cvc-complex-type.2.4.a",
    also: ["cvc-complex-type.2.4.d"],
    title: { en: "element not expected here", de: "Element an dieser Stelle nicht erlaubt" },
    pattern: /: This element is not expected\./,
  },
  {
    id: "cvc-complex-type.2.4.b",
    also: [],
    title: { en: "required element missing", de: "Pflichtelement fehlt" },
    pattern: /: Missing child element\(s\)\./,
  },
  {
    id: "cvc-datatype-valid.1.2.1",
    also: ["cvc-complex-type.2.2", "cvc-type.3.1.2", "cvc-type.3.1.3", "cvc-attribute.3", "cvc-minLength-valid", "cvc-maxLength-valid"],
    title: { en: "value in the wrong format", de: "Wert im falschen Format" },
    pattern: /is not a valid value of|which is not allowed in the atomic type|: \[facet '|: Element content is not allowed/,
  },
  {
    id: "cvc-complex-type.4",
    also: [],
    title: { en: "required attribute missing", de: "Pflichtattribut fehlt" },
    pattern: /: The attribute '[^']*' is required but missing\./,
  },
  {
    id: "cvc-complex-type.3.2.2",
    also: [],
    title: { en: "attribute not allowed", de: "Attribut nicht erlaubt" },
    pattern: /: The attribute '[^']*' is not allowed\./,
  },
  {
    id: "cvc-complex-type.2.3",
    also: [],
    title: { en: "text where only elements are allowed", de: "Text, wo nur Elemente erlaubt sind" },
    pattern: /: Character content other than whitespace is not allowed/,
  },
  {
    id: "cvc-elt.1.a",
    also: ["cvc-elt.1"],
    title: { en: "unknown type of document", de: "unbekannte Art von Dokument" },
    pattern: /: No matching global declaration available/,
  },
]

/** The kind of a schema error that beleglint reports. */
export const schemaErrorKind = (message: string) => schemaErrorKinds.find((k) => k.pattern.test(message))
