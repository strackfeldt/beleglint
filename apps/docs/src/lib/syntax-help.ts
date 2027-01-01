// Titles and explanations of the syntax rules. There are thousands, and nearly all say one of a few things about
// an element: it is not used here, it may occur so many times, it needs an attribute, or it takes only certain
// codes. That is read from the official test, so the texts cannot drift from what is checked. The few rules that
// say something else are in `special`. scripts/check-rules.ts makes sure that every rule has a text.
import type { Rule } from "../../scripts/generate-rules.ts"
import type { Localized } from "./i18n.ts"
import { fieldAt } from "./invoice-fields.ts"
import type { RuleHelp } from "./rule-help.ts"

export interface SyntaxHelp extends RuleHelp {
  title: Localized
  /** Where the element is in the invoice. */
  paths: ReadonlyArray<string>
}

/** Rules on which elements, attributes and codes a syntax, Peppol or a ZUGFeRD profile allows: thousands, rarely looked up. */
export const isSyntaxRule = (r: Pick<Rule, "id" | "once">) => r.once !== undefined || /^(CII|UBL|FX-SCH)-/.test(r.id)

type Kind = "unused" | "max" | "exactly" | "min" | "required" | "code"
interface Check {
  kind: Kind
  /** The path the test names, from the context; empty for the context itself. */
  path: string
  n?: number
}

const PATH = String.raw`[\w:@/|*().-]+?(?:\[[^\]]+\])?(?:/[\w:@/.-]+)?`
const patterns: ReadonlyArray<readonly [Kind, RegExp]> = [
  ["unused", new RegExp(String.raw`^not\(\s*(${PATH})\s*\)$`)],
  ["max", new RegExp(String.raw`^\(?\s*count\((${PATH})\)\s*<=\s*(\d+)\)?$`)],
  ["exactly", new RegExp(String.raw`^\(?\s*count\((${PATH})\)\s*=\s*(\d+)\)?$`)],
  ["min", new RegExp(String.raw`^count\((${PATH})\)\s*>=\s*(\d+)$`)],
  ["required", /^(?:exists)?\(?(@?[\w:/]+)\)?$/],
]

const read = (r: Rule): Check | undefined => {
  if (r.once) return { kind: "exactly", path: r.once.split("/").at(-1)!, n: 1 }
  const { kind, test } = r.implementations[0]!
  if (r.codes) return { kind: "code", path: /Value of '(@\w+)'/.exec(r.messages[0]!)?.[1] ?? "" }
  if (kind === "report") return test === "true()" ? { kind: "unused", path: "" } : /^@\w+$/.test(test) ? { kind: "unused", path: test } : undefined
  for (const [k, pattern] of patterns) {
    const m = pattern.exec(test)
    if (m) return { kind: k, path: m[1]!, ...(m[2] ? { n: Number(m[2]) } : {}) }
  }
  return undefined
}

/** Splits an XPath expression, but not in brackets. */
const split = (xpath: string, separator: "|" | "/"): string[] => {
  const parts = [""]
  let depth = 0
  for (const c of xpath) {
    if (c === "(" || c === "[") depth++
    if (c === ")" || c === "]") depth--
    if (c === separator && depth === 0) parts.push("")
    else parts[parts.length - 1] += c
  }
  return parts.map((p) => p.trim()).filter(Boolean)
}
const CII = "/rsm:CrossIndustryInvoice/rsm:SupplyChainTradeTransaction"
const CII_LINE = `${CII}/ram:IncludedSupplyChainTradeLineItem`
const LINES = "(cac:InvoiceLine|cac:CreditNoteLine)"

/** Peppol has most of these rules twice, once for each kind of document. */
const inCreditNote = (r: Rule) => r.severities.every((s) => s.ruleSets.every((key) => key.includes("-ubl-creditnote@")))

const fullPaths = (r: Rule, path: string) => {
  if (r.once) return [`/${inCreditNote(r) ? "cn:CreditNote" : "ubl:Invoice"}/${r.once}`]
  if (path.startsWith("//")) return [path]
  // Everything in UBL starts at the root, which is an invoice or a credit note; one of the two is enough.
  const contexts = [...new Set(r.implementations.flatMap((i) => split(i.context, "|")))].filter((c) => c !== "/cn:CreditNote" && c !== "cac:CreditNoteLine")
  const local = path.replace(LINES, "cac:InvoiceLine")
  return contexts.map((c) => (local ? `${c}/${local}` : c))
}

// ---- Names ----

/** ZUGFeRD forbids an element with an unknown code by its condition: the codes it may have, by the attribute or child. */
const allowedValues: ReadonlyArray<readonly [pattern: RegExp, field: string, en: string, de: string, fixEn: string, fixDe: string]> = [
  [/not\(ram:ID\/@schemeID/, "schemeID", "VA or FC", "VA oder FC", "Set schemeID to VA for a VAT ID or to FC for a tax number, or remove the element.", "Setz schemeID bei einer USt-IdNr. auf VA und bei einer Steuernummer auf FC oder entferne das Element."],
  [/not\(ram:ChargeIndicator/, "ChargeIndicator", "true or false", "true oder false", "Set udt:Indicator in ChargeIndicator to true for a charge or to false for an allowance.", "Setz udt:Indicator in ChargeIndicator bei einem Zuschlag auf true und bei einem Nachlass auf false."],
  [/not\(@listID/, "listID", "5153 or no listID", "5153 oder gar keine listID", "Remove listID if the code is a reason for a charge. For a tax, set it to 5153, the list of tax types.", "Entferne listID, wenn der Code ein Zuschlagsgrund ist. Setz sie bei einer Steuer auf 5153, die Liste der Steuerarten."],
  [/not\(@currencyID/, "currencyID", "the invoice currency (BT-5) or the VAT accounting currency (BT-6)", "die Rechnungswährung (BT-5) oder die Abrechnungswährung der Umsatzsteuer (BT-6)", "Set currencyID to one of these two currencies, or remove the amount.", "Setz currencyID auf eine dieser beiden Währungen oder entferne den Betrag."],
  [/not\(ram:TypeCode/, "TypeCode", "50, 130 or 916", "50, 130 oder 916", "Set TypeCode to 916 for a supporting document, 130 for an invoiced object such as a meter number, or 50 for a tender or lot.", "Setz TypeCode bei einer rechnungsbegründenden Unterlage auf 916, bei einem abgerechneten Objekt wie einer Zählernummer auf 130 und bei einer Vergabe oder einem Los auf 50."],
]
/** Conditions in a path, in words. The first match wins. */
const conditions: ReadonlyArray<readonly [pattern: RegExp, en: string, de: string]> = [
  [/Indicator\s*=\s*("false"|false)/, " (allowance)", " (Nachlass)"],
  [/Indicator\s*=\s*("true"|true)/, " (charge)", " (Zuschlag)"],
  [/schemeID="VA"|cbc:ID\)='VAT'/, " (VAT ID)", " (USt-IdNr.)"],
  [/schemeID="FC"|cbc:ID\)!='VAT'/, " (tax number)", " (Steuernummer)"],
  [/TypeCode\)?\s*=\s*["']916/, " (supporting document)", " (rechnungsbegründende Unterlage)"],
  [/TypeCode\)?\s*=\s*["']130/, " (invoiced object)", " (abgerechnetes Objekt)"],
  [/TypeCode\)?\s*=\s*["']50/, " (tender or lot)", " (Vergabe oder Los)"],
  [/@listID="5153"/, " (tax)", " (Steuer)"],
  [/@currencyID=.*InvoiceCurrencyCode/, " (invoice currency)", " (Rechnungswährung)"],
  [/@currencyID=.*TaxCurrencyCode/, " (VAT accounting currency)", " (Abrechnungswährung der Umsatzsteuer)"],
  [/= 'SEPA'/, " (SEPA)", " (SEPA)"],
]
/** Paths such as `//ram:*[ends-with(name(), 'Quantity')]`: all elements whose names end alike. */
const families: Record<string, readonly [en: string, de: string]> = {
  ReferencedDocument: ["for a referenced document", "bei einem referenzierten Dokument"],
  TradeTax: ["in tax details", "in Steuerangaben"],
  Amount: ["on an amount", "bei einem Betrag"],
  Quantity: ["on a quantity", "bei einer Menge"],
  ID: ["on an identifier", "bei einer Kennung"],
  BinaryObject: ["on an attachment", "bei einem Anhang"],
  DocumentContextParameter: ["in the document context", "im Dokumentkontext"],
}

/** The name of a step without its namespace, and its condition in words. */
const named = (step: string): Localized => {
  const family = /ends-with\(name\(\), ?'(\w+)'/.exec(step)?.[1]
  if (family) return { en: `…${family}`, de: `…${family}` }
  const name = step.replace(/\[.*\]/g, "").replace(/\b\w+:/g, "").replace(/^@/, "")
  const condition = conditions.find(([pattern]) => step.includes("[") && pattern.test(step))
  return { en: name + (condition?.[1] ?? ""), de: name + (condition?.[2] ?? "") }
}
/** "in Item", or nothing for the root and for the parts of the invoice that everything is in. */
const placed = (step: string | undefined): Localized => {
  const family = step && /ends-with\(name\(\), ?'(\w+)'/.exec(step)?.[1]
  if (family) return { en: ` ${families[family]![0]}`, de: ` ${families[family]![1]}` }
  if (!step || /^\*|^\.|:(Invoice|CreditNote|CrossIndustryInvoice)$/.test(step)) return { en: "", de: "" }
  const { en, de } = named(step)
  return { en: ` in ${en}`, de: ` in ${de}` }
}

const profileNames: Record<string, string> = { "zugferd-minimum": "MINIMUM", "zugferd-basic-wl": "BASIC WL", "zugferd-basic": "BASIC", "zugferd-extended": "EXTENDED" }
const list = (items: ReadonlyArray<string>, and: string) => (items.length < 2 ? items.join() : `${items.slice(0, -1).join(", ")} ${and} ${items.at(-1)}`)

/** Long code lists by the element or attribute they belong to. The first match wins. */
const codeLists: ReadonlyArray<readonly [pattern: RegExp, en: string, de: string]> = [
  [/URIID\/@schemeID$/, "the codes for electronic addresses (EAS), for example EM for an email address", "die Codes für elektronische Adressen (EAS), zum Beispiel EM für eine E-Mail-Adresse"],
  [/ID\/@schemeID$/, "the four-digit codes of ISO/IEC 6523 (ICD), for example 0088 for a GLN", "die vierstelligen Codes aus ISO/IEC 6523 (ICD), zum Beispiel 0088 für eine GLN"],
  [/CountryID$|OriginTradeCountry\/ID$/, "the two-letter country codes of ISO 3166-1, for example DE or AT", "die zweistelligen Ländercodes aus ISO 3166-1, zum Beispiel DE oder AT"],
  [/CurrencyCode$|@currencyID$/, "the three-letter currency codes of ISO 4217, for example EUR", "die dreistelligen Währungscodes aus ISO 4217, zum Beispiel EUR"],
  [/@unitCode$/, "the unit codes of UN/ECE Recommendations 20 and 21, for example C62 for a piece or HUR for an hour", "die Einheitencodes aus den UN/ECE-Empfehlungen 20 und 21, zum Beispiel C62 für ein Stück oder HUR für eine Stunde"],
  [/LanguageID$/, "the three-letter language codes of ISO 639-2, for example ger or eng", "die dreistelligen Sprachcodes aus ISO 639-2, zum Beispiel ger oder eng"],
  [/SubjectCode$/, "the subject codes for notes (UNTDID 4451), for example AAI for general information", "die Betreffcodes für Bemerkungen (UNTDID 4451), zum Beispiel AAI für allgemeine Angaben"],
  [/ExemptionReasonCode$/, "the VATEX codes for VAT exemptions, for example VATEX-EU-AE for reverse charge", "die VATEX-Codes für Steuerbefreiungen, zum Beispiel VATEX-EU-AE für Reverse Charge"],
  [/ReferenceTypeCode$/, "the codes for references (UNTDID 1153)", "die Codes für Referenzen (UNTDID 1153)"],
  [/ReasonCode\[@listID="5153"\]$/, "the codes for types of tax (UNTDID 5153), for example ENV for an environmental tax", "die Codes für Steuerarten (UNTDID 5153), zum Beispiel ENV für eine Umweltsteuer"],
  [/TradeTax\/TypeCode$/, "the codes for types of tax (UNTDID 5153), for example VAT", "die Codes für Steuerarten (UNTDID 5153), zum Beispiel VAT für die Umsatzsteuer"],
  [/LineStatusCode$/, "the codes for the status of an invoice line (UNTDID 1229)", "die Codes für den Status einer Position (UNTDID 1229)"],
  [/@listID$/, "the codes for types of item classification (UNTDID 7143), for example HS for a customs tariff number", "die Codes für Arten der Artikelklassifizierung (UNTDID 7143), zum Beispiel HS für eine Zolltarifnummer"],
  [/PaymentMeans\/TypeCode$/, "the codes for payment methods (UNTDID 4461), for example 58 for a SEPA bank transfer", "die Codes für Zahlungsarten (UNTDID 4461), zum Beispiel 58 für eine SEPA-Überweisung"],
  [/Document\/TypeCode$/, "the codes for types of document (UNTDID 1001), for example 380 for an invoice or 381 for a credit note", "die Codes für Dokumenttypen (UNTDID 1001), zum Beispiel 380 für eine Rechnung oder 381 für eine Gutschrift"],
]
const reasonCodes = {
  allowance: ["the reason codes for allowances (UNTDID 5189), for example 95 for a discount", "die Codes für Nachlassgründe (UNTDID 5189), zum Beispiel 95 für einen Rabatt"],
  charge: ["the reason codes for charges (UNTDID 7161), for example FC for freight", "die Codes für Zuschlagsgründe (UNTDID 7161), zum Beispiel FC für Fracht"],
} as const

/** Which codes the element takes, after "takes only" and "erlaubt sind nur". */
const allowedCodes = ({ codes }: Rule, path: string): readonly [en: string, de: string] => {
  const { count, values } = codes!
  if (values) return [list(values, "or"), list(values, "und")]
  const name = path.replace(/\b\w+:/g, "")
  // The lists for allowances and charges differ, but both belong to a ReasonCode.
  if (/ReasonCode(\[not \(@listID\)\])?$/.test(name) && !/(Exemption|Status)ReasonCode$/.test(name)) return count < 50 ? reasonCodes.allowance : reasonCodes.charge
  const known = codeLists.find(([pattern]) => pattern.test(name.replace(/\[(?!@listID="5153")[^\]]*\]/g, "")))
  return known ? [known[1], known[2]] : [`the ${count} codes of an official list`, `die ${count} Codes einer offiziellen Liste`]
}

// ---- Rules that are no simple statement about one element ----

type Text = readonly [titleEn: string, whyEn: string, fixEn: string, titleDe: string, whyDe: string, fixDe: string]

/** An element that only some referenced documents may have. */
const onlyFor = (name: string, en: string, de: string): Text => [
  `${name} not allowed for this referenced document`,
  `The invoice can refer to other documents, such as an order or a contract. The element ${name} is only allowed for ${en}.`,
  `Remove ${name} from the references to other documents. If this is such a document after all, use the element and code named above.`,
  `${name} bei diesem referenzierten Dokument nicht erlaubt`,
  `Die Rechnung kann auf andere Dokumente verweisen, etwa auf eine Bestellung oder einen Vertrag. Das Element ${name} ist nur bei ${de}.`,
  `Entferne ${name} bei den Verweisen auf andere Dokumente. Geht es doch um ein solches Dokument, verwende das oben genannte Element und den passenden Code.`,
]
/** Tax details that belong in one place only. */
const taxDetail = (name: string, en: string, de: string, whereEn: string, whereDe: string): Text => [
  `${name} in the wrong place`,
  `${en} belongs only ${whereEn}. The invoice also has it elsewhere. It is still valid, but the recipient's software may ignore it there.`,
  `Move the information or remove it where it does not belong.`,
  `${name} an der falschen Stelle`,
  `${de} gehört nur ${whereDe}. In der Rechnung kommt diese Angabe auch an anderer Stelle vor. Die Rechnung bleibt gültig, die Software des Empfängers übergeht die Angabe dort aber möglicherweise.`,
  `Verschieb die Angabe oder entferne sie dort, wo sie nicht hingehört.`,
]
/** CII has two elements for an identifier: ID for one without a scheme, GlobalID for one with a scheme. */
const oneIdentifier = (party: string, en: string, field: string, de: string): Text => [
  `ID and GlobalID both given for the ${en}`,
  `The ${en} has one identifier (${field}). It is either in ID or, if it belongs to an official scheme such as the GLN, in GlobalID. The invoice has both.`,
  `Keep one of the two elements in ${party}.`,
  `ID und GlobalID beide für ${de} angegeben`,
  `Für ${de} gibt es eine Kennung (${field}). Sie steht entweder in ID oder, wenn sie zu einem offiziellen Schema wie der GLN gehört, in GlobalID. In der Rechnung ist beides angegeben.`,
  `Behalte eines der beiden Elemente in ${party}.`,
]
const contact = (party: string, en: string, field: string, de: string): Text => [
  `person and department both given for the ${en}'s contact`,
  `The ${en}'s contact point (${field}) is one piece of information: either a person (PersonName) or a department (DepartmentName). The invoice has both.`,
  `Keep one of the two in DefinedTradeContact of ${party}. You can also write both into one element, for example “Accounts, Jo Miller”.`,
  `Person und Abteilung beide als Ansprechpartner ${de} angegeben`,
  `Der Ansprechpartner ${de} (${field}) ist eine einzige Angabe: entweder eine Person (PersonName) oder eine Abteilung (DepartmentName). In der Rechnung steht beides.`,
  `Behalte eine der beiden Angaben in DefinedTradeContact von ${party}. Du kannst auch beides in ein Element schreiben, zum Beispiel „Buchhaltung, Kim Müller“.`,
]
const sameInAll = (en: string, element: string, de: string, titleDe: string): Text => [
  `${en} differ`,
  `An invoice can list several accounts to pay to, but all entries must have the same ${element}. Here they differ.`,
  "Use the same value in every SpecifiedTradeSettlementPaymentMeans, or remove the entries that do not apply.",
  titleDe,
  `Eine Rechnung kann mehrere Konten für die Zahlung nennen, ${de} muss aber überall gleich sein. Hier gibt es Unterschiede.`,
  "Verwende in jedem SpecifiedTradeSettlementPaymentMeans denselben Wert oder entferne die Einträge, die nicht zutreffen.",
]
const payee = (en: string, field: string, de: string, several: Localized): Text => [
  `payee is the seller, or has several ${several.en}`,
  `The payee is only stated if someone other than the seller gets the money, for example a factoring company. The payee's name (BT-59) must then differ from the seller's, and there may be only one ${en} (${field}).`,
  `If the money goes to the seller, remove PayeeParty. Otherwise give the payee only one ${en}.`,
  `Zahlungsempfänger ist der Verkäufer oder hat mehrere ${several.de}`,
  `Der Zahlungsempfänger wird nur angegeben, wenn nicht der Verkäufer das Geld bekommt, sondern zum Beispiel ein Factoring-Unternehmen. Sein Name (BT-59) muss sich dann von dem des Verkäufers unterscheiden. Außerdem darf er nur ${de} haben (${field}).`,
  `Geht das Geld an den Verkäufer, entferne PayeeParty. Sonst gib beim Zahlungsempfänger nur ${de} an.`,
]
/** Some versions of the rules count over all supporting documents, others in each. */
const oneFor916 = (name: string, en: string, field: string, de: string): Text => [
  `${name} appears more than once for supporting documents`,
  `Each supporting document (TypeCode 916) has only one ${en} (${field}). Some versions of the official rules count all supporting documents together and therefore also report invoices in which each has its own.`,
  "Give each document its own AdditionalReferencedDocument. If each has only one already, you do not have to change anything.",
  `${name} kommt bei rechnungsbegründenden Unterlagen mehrfach vor`,
  `Jede rechnungsbegründende Unterlage (TypeCode 916) hat nur ${de} (${field}). Manche Versionen der offiziellen Regeln zählen alle Unterlagen zusammen und melden deshalb auch Rechnungen, in denen jede Unterlage ihre eigene Angabe hat.`,
  "Gib jeder Unterlage ein eigenes AdditionalReferencedDocument. Hat jede schon nur eine solche Angabe, musst du nichts ändern.",
]

const special: Record<string, Text> = {
  "UBL-SR-13": [
    "more than one tax number for the seller",
    "The seller may have only one tax number in the invoice (BT-32). In PartyTaxScheme it is the CompanyID with a TaxScheme other than VAT, for example FC.",
    "Keep the correct tax number and remove the others.",
    "mehr als eine Steuernummer beim Verkäufer",
    "Für den Verkäufer darf nur eine Steuernummer in der Rechnung stehen (BT-32). In PartyTaxScheme ist das die CompanyID mit einem anderen TaxScheme als VAT, zum Beispiel FC.",
    "Behalte die richtige Steuernummer und entferne die übrigen.",
  ],
  "UBL-SR-12": [
    "more than one VAT ID for the seller",
    "The seller may have only one VAT ID in the invoice (BT-31). In PartyTaxScheme it is the CompanyID with the TaxScheme VAT.",
    "Keep the correct VAT ID and remove the others.",
    "mehr als eine USt-IdNr. beim Verkäufer",
    "Für den Verkäufer darf nur eine USt-IdNr. in der Rechnung stehen (BT-31). In PartyTaxScheme ist das die CompanyID mit dem TaxScheme VAT.",
    "Behalte die richtige USt-IdNr. und entferne die übrigen.",
  ],
  "CII-DT-031": [
    "currencyID not allowed on an amount",
    "In CII, all amounts are in the invoice currency (InvoiceCurrencyCode, BT-5), so they do not name a currency of their own. Only the total VAT (TaxTotalAmount) has the attribute currencyID.",
    "Remove currencyID from the amount, but keep it on TaxTotalAmount.",
    "currencyID bei einem Betrag nicht erlaubt",
    "In CII gelten alle Beträge in der Rechnungswährung (InvoiceCurrencyCode, BT-5) und nennen deshalb keine eigene Währung. Nur der Gesamtbetrag der Umsatzsteuer (TaxTotalAmount) hat das Attribut currencyID.",
    "Entferne currencyID bei dem Betrag, aber lass es bei TaxTotalAmount stehen.",
  ],
  "CII-DT-027": [
    "FormattedIssueDateTime not allowed for this referenced document",
    "The invoice can refer to other documents, such as an order or a contract. Only for a preceding invoice (InvoiceReferencedDocument) may it also state the document's date (FormattedIssueDateTime, BT-26).",
    "Remove FormattedIssueDateTime from the references to other documents.",
    "FormattedIssueDateTime bei diesem referenzierten Dokument nicht erlaubt",
    "Die Rechnung kann auf andere Dokumente verweisen, etwa auf eine Bestellung oder einen Vertrag. Nur bei einer vorausgegangenen Rechnung (InvoiceReferencedDocument) darf auch das Datum stehen (FormattedIssueDateTime, BT-26).",
    "Entferne FormattedIssueDateTime bei den Verweisen auf andere Dokumente.",
  ],
  "CII-DT-015": onlyFor("URIID", "supporting documents (AdditionalReferencedDocument with TypeCode 916), where it is the link to the document (BT-124)", "rechnungsbegründenden Unterlagen erlaubt (AdditionalReferencedDocument mit TypeCode 916). Dort ist es der Link zur Unterlage (BT-124)"),
  "CII-DT-018": onlyFor("TypeCode", "AdditionalReferencedDocument. There it is 50 (tender or lot), 130 (invoiced object) or 916 (supporting document)", "AdditionalReferencedDocument erlaubt. Dort ist es 50 (Vergabe oder Los), 130 (abgerechnetes Objekt) oder 916 (rechnungsbegründende Unterlage)"),
  "CII-DT-021": onlyFor("Name", "supporting documents (AdditionalReferencedDocument with TypeCode 916), where it is the description (BT-123)", "rechnungsbegründenden Unterlagen erlaubt (AdditionalReferencedDocument mit TypeCode 916). Dort ist es die Beschreibung (BT-123)"),
  "CII-DT-022": onlyFor("AttachmentBinaryObject", "supporting documents (AdditionalReferencedDocument with TypeCode 916), where it is the attached file (BT-125)", "rechnungsbegründenden Unterlagen erlaubt (AdditionalReferencedDocument mit TypeCode 916). Dort ist es die angehängte Datei (BT-125)"),
  "CII-DT-024": onlyFor("ReferenceTypeCode", "an invoiced object (AdditionalReferencedDocument with TypeCode 130), where it says what kind of number it is", "einem abgerechneten Objekt erlaubt (AdditionalReferencedDocument mit TypeCode 130). Dort sagt es, um welche Art Nummer es sich handelt"),
  "CII-DT-033": [
    "unit without an invoiced quantity",
    "The invoice states a unit of measure (unitCode), but the invoiced quantity (BilledQuantity, BT-130) has no unit on any line.",
    "Add unitCode to BilledQuantity on the invoice lines, for example C62 for a piece or HUR for an hour.",
    "Einheit ohne abgerechnete Menge",
    "Die Rechnung gibt eine Mengeneinheit an (unitCode), aber bei keiner Position hat die abgerechnete Menge (BilledQuantity, BT-130) eine Einheit.",
    "Ergänze unitCode bei BilledQuantity in den Positionen, zum Beispiel C62 für ein Stück oder HUR für eine Stunde.",
  ],
  "CII-DT-037": [
    "type of tax is not VAT",
    "The only tax in an invoice under EN 16931 is VAT. The type of tax (TypeCode) must therefore always be VAT.",
    "Enter VAT as the TypeCode. How the amount is taxed belongs in CategoryCode, for example S for the standard or a reduced rate, and the rate itself in RateApplicablePercent.",
    "Steuerart ist nicht VAT",
    "In einer Rechnung nach EN 16931 gibt es als Steuer nur die Umsatzsteuer. Die Steuerart (TypeCode) muss deshalb immer VAT sein.",
    "Trag als TypeCode VAT ein. Wie der Betrag besteuert wird, gehört in CategoryCode, zum Beispiel S für Regelsteuersatz oder ermäßigten Satz, und der Steuersatz selbst in RateApplicablePercent.",
  ],
  "CII-DT-041": taxDetail("BasisAmount", "The taxable amount (BasisAmount, BT-116)", "Der Steuerbasisbetrag (BasisAmount, BT-116)", "in the VAT breakdown of the whole invoice (ApplicableHeaderTradeSettlement)", "in die Umsatzsteueraufschlüsselung der ganzen Rechnung (ApplicableHeaderTradeSettlement)"),
  "CII-DT-052": taxDetail("ExemptionReasonCode", "The code for a VAT exemption (ExemptionReasonCode, BT-121)", "Der Code für die Steuerbefreiung (ExemptionReasonCode, BT-121)", "in the VAT breakdown and in the tax details of a line (ApplicableTradeTax), not in those of an allowance or charge", "in die Umsatzsteueraufschlüsselung und in die Steuerangaben einer Position (ApplicableTradeTax), nicht in die eines Nachlasses oder Zuschlags"),
  "CII-DT-054": taxDetail("TaxPointDate", "The tax point date (TaxPointDate, BT-7)", "Das Datum der Steuerfälligkeit (TaxPointDate, BT-7)", "in the VAT breakdown of the whole invoice (ApplicableHeaderTradeSettlement)", "in die Umsatzsteueraufschlüsselung der ganzen Rechnung (ApplicableHeaderTradeSettlement)"),
  "CII-DT-058": taxDetail("DueDateTypeCode", "The code for the tax point date (DueDateTypeCode, BT-8)", "Der Code für das Datum der Steuerfälligkeit (DueDateTypeCode, BT-8)", "in the VAT breakdown of the whole invoice (ApplicableHeaderTradeSettlement)", "in die Umsatzsteueraufschlüsselung der ganzen Rechnung (ApplicableHeaderTradeSettlement)"),
  "CII-DT-097": [
    "date not in the format YYYYMMDD",
    "CII writes dates as eight digits without separators: year, month, day. The attribute format=\"102\" stands for this format.",
    "Write 31 January 2027 as 20270131. Dates such as 2027-01-31 or 31.01.2027 are not accepted.",
    "Datum nicht im Format JJJJMMTT",
    "In CII besteht ein Datum aus acht Ziffern ohne Trennzeichen: Jahr, Monat, Tag. Für dieses Format steht das Attribut format=\"102\".",
    "Schreib den 31. Januar 2027 als 20270131. Schreibweisen wie 2027-01-31 oder 31.01.2027 sind nicht erlaubt.",
  ],
  "CII-DT-098": taxDetail("ExemptionReason", "The reason for a VAT exemption (ExemptionReason, BT-120)", "Der Grund für die Steuerbefreiung (ExemptionReason, BT-120)", "in the VAT breakdown and in the tax details of a line (ApplicableTradeTax), not in those of an allowance or charge", "in die Umsatzsteueraufschlüsselung und in die Steuerangaben einer Position (ApplicableTradeTax), nicht in die eines Nachlasses oder Zuschlags"),
  "CII-SR-046": [
    "schemeID missing for the item number",
    "A standard item number (GlobalID, BT-157), such as a GTIN, needs the attribute schemeID. It says which numbering system the number comes from.",
    "Add schemeID, for example 0160 for a GTIN. If it is your own item number, put it in SellerAssignedID (BT-155) instead.",
    "schemeID fehlt bei der Artikelnummer",
    "Eine standardisierte Artikelnummer (GlobalID, BT-157) wie die GTIN braucht das Attribut schemeID. Es sagt, aus welchem Nummernsystem sie stammt.",
    "Ergänze schemeID, zum Beispiel 0160 für eine GTIN. Ist es deine eigene Artikelnummer, gehört sie stattdessen in SellerAssignedID (BT-155).",
  ],
  "CII-SR-090": [
    "country of origin without a code or with several",
    "If an item has a country of origin (OriginTradeCountry, BT-159), it needs exactly one country code (ID).",
    "State one country code, for example DE, or remove OriginTradeCountry.",
    "Herkunftsland ohne Code oder mit mehreren",
    "Hat ein Artikel ein Herkunftsland (OriginTradeCountry, BT-159), braucht es genau einen Ländercode (ID).",
    "Gib einen Ländercode an, zum Beispiel DE, oder entferne OriginTradeCountry.",
  ],
  "CII-SR-119": [
    "price discount incomplete, or a charge on the price",
    "The gross price of an item may only be reduced by a discount (BT-147), not raised by a charge. A discount needs both its amount (ActualAmount) and the ChargeIndicator false.",
    "Set udt:Indicator in ChargeIndicator to false and state the amount. Add a charge to the price itself or state it as a charge on the invoice line (BG-28).",
    "Preisnachlass unvollständig oder Zuschlag auf den Preis",
    "Der Bruttopreis eines Artikels darf nur durch einen Nachlass (BT-147) gesenkt, nicht durch einen Zuschlag erhöht werden. Zu einem Nachlass gehören der Betrag (ActualAmount) und der ChargeIndicator false.",
    "Setz udt:Indicator in ChargeIndicator auf false und gib den Betrag an. Einen Zuschlag rechnest du in den Preis ein oder gibst ihn als Zuschlag der Position an (BG-28).",
  ],
  "CII-SR-449": oneIdentifier("ShipToTradeParty", "delivery location", "BT-71", "den Lieferort"),
  "CII-SR-450": oneIdentifier("BuyerTradeParty", "buyer", "BT-46", "den Käufer"),
  "CII-SR-451": oneIdentifier("PayeeTradeParty", "payee", "BT-60", "den Zahlungsempfänger"),
  "CII-SR-462": [
    "different codes for the tax point date",
    "The VAT breakdown can say with a code when the VAT becomes due (DueDateTypeCode, BT-8). The code applies to the whole invoice, so it must be the same for every VAT rate.",
    "Use the same code in every ApplicableTradeTax: 5 for the invoice date, 29 for the delivery date or 72 for the payment date.",
    "unterschiedliche Codes für das Datum der Steuerfälligkeit",
    "In der Umsatzsteueraufschlüsselung kann ein Code angeben, wann die Umsatzsteuer fällig wird (DueDateTypeCode, BT-8). Er gilt für die ganze Rechnung und muss deshalb bei jedem Steuersatz gleich sein.",
    "Verwende in jedem ApplicableTradeTax denselben Code: 5 für das Rechnungsdatum, 29 für das Lieferdatum oder 72 für das Zahlungsdatum.",
  ],
  "CII-SR-465": contact("SellerTradeParty", "seller", "BT-41", "beim Verkäufer"),
  "CII-SR-466": contact("BuyerTradeParty", "buyer", "BT-56", "beim Käufer"),
  "CII-SR-467": sameInAll("payment method codes", "payment method code (TypeCode, BT-81)", "der Code für die Zahlungsart (TypeCode, BT-81)", "unterschiedliche Codes für die Zahlungsart"),
  "CII-SR-468": sameInAll("descriptions of the payment method", "description of the payment method (Information, BT-82)", "die Beschreibung der Zahlungsart (Information, BT-82)", "unterschiedliche Beschreibungen der Zahlungsart"),
  "CII-SR-470": [
    "account for the bank transfer missing, or given twice in ZUGFeRD BASIC or BASIC WL",
    "For a bank transfer (TypeCode 30 or 58), the invoice must say which account to pay to (BT-84): with the IBAN (IBANID) or, for accounts without one, with another account number (ProprietaryID). The ZUGFeRD profiles BASIC and BASIC WL do not allow both together.",
    "State the IBAN in IBANID and leave out ProprietaryID. If the invoice is not paid by bank transfer, correct the code for the payment method.",
    "Konto für die Überweisung fehlt oder ist in ZUGFeRD BASIC oder BASIC WL doppelt angegeben",
    "Bei einer Überweisung (TypeCode 30 oder 58) muss in der Rechnung stehen, auf welches Konto gezahlt wird (BT-84): mit der IBAN (IBANID) oder, wenn es keine gibt, mit einer anderen Kontonummer (ProprietaryID). In den ZUGFeRD-Profilen BASIC und BASIC WL darf nicht beides zusammen angegeben sein.",
    "Gib die IBAN in IBANID an und lass ProprietaryID weg. Wird nicht überwiesen, korrigiere den Code für die Zahlungsart.",
  ],
  "CII-SR-475": oneFor916("Name", "description", "BT-123", "eine Beschreibung"),
  "CII-SR-476": oneFor916("AttachmentBinaryObject", "attached file", "BT-125", "eine angehängte Datei"),
  "UBL-CR-002": [
    "UBLVersionID is not 2.1",
    "EN 16931 uses version 2.1 of the UBL format. The element UBLVersionID is not needed, and if it is there, it should say 2.1.",
    "Remove UBLVersionID or enter 2.1.",
    "UBLVersionID ist nicht 2.1",
    "EN 16931 verwendet Version 2.1 des UBL-Formats. Das Element UBLVersionID ist nicht nötig. Wenn es vorhanden ist, sollte 2.1 darin stehen.",
    "Entferne UBLVersionID oder trag 2.1 ein.",
  ],
  "UBL-CR-412": [
    "due date in the wrong element",
    "In a UBL invoice the due date (BT-9) is in DueDate. PaymentDueDate in PaymentMeans is only meant for credit notes, which have no DueDate.",
    "Move the date to cbc:DueDate, right after the invoice date, and remove PaymentDueDate.",
    "Fälligkeitsdatum im falschen Element",
    "In einer UBL-Rechnung steht das Fälligkeitsdatum (BT-9) in DueDate. PaymentDueDate in PaymentMeans ist nur für Gutschriften gedacht, denn dort gibt es kein DueDate.",
    "Verschieb das Datum nach cbc:DueDate, direkt hinter das Rechnungsdatum, und entferne PaymentDueDate.",
  ],
  "UBL-CR-470": [
    "PrepaidPayment not supported",
    "The element PrepaidPayment is not used in EN 16931. Only the XRechnung extension uses it, for payments on behalf of a third party.",
    "State what has already been paid as the paid amount (PrepaidAmount, BT-113). If you need third-party payments, use the XRechnung extension.",
    "PrepaidPayment nicht vorgesehen",
    "Das Element PrepaidPayment wird in EN 16931 nicht verwendet. Nur die XRechnung-Extension nutzt es, für Zahlungen im Auftrag Dritter.",
    "Gib bereits gezahlte Beträge als gezahlten Betrag an (PrepaidAmount, BT-113). Brauchst du Zahlungen Dritter, verwende die XRechnung-Extension.",
  ],
  "UBL-CR-646": [
    "sub-lines not allowed",
    "EN 16931 has no sub-lines (SubInvoiceLine) under an invoice line. Only the XRechnung extension allows them.",
    "Turn the sub-lines into normal invoice lines, or remove them if their amounts are already part of the line above. If the recipient accepts the XRechnung extension, you can use that instead.",
    "Unterpositionen nicht erlaubt",
    "EN 16931 kennt keine Unterpositionen (SubInvoiceLine). Nur die XRechnung-Extension erlaubt sie.",
    "Mach aus den Unterpositionen normale Positionen oder entferne sie, wenn ihre Beträge schon in der übergeordneten Position enthalten sind. Akzeptiert der Empfänger die XRechnung-Extension, kannst du auch diese verwenden.",
  ],
  "UBL-CR-665": [
    "schemeID not supported for a supporting document",
    "The attribute schemeID on the ID of an AdditionalDocumentReference is only meant for an invoiced object (BT-18), such as a meter or phone number. Such a reference has the DocumentTypeCode 130.",
    "Remove schemeID. If the reference is an invoiced object, add the DocumentTypeCode 130.",
    "schemeID bei einer rechnungsbegründenden Unterlage nicht vorgesehen",
    "Das Attribut schemeID an der ID einer AdditionalDocumentReference ist nur für ein abgerechnetes Objekt (BT-18) gedacht, etwa eine Zähler- oder Telefonnummer. Ein solcher Verweis hat den DocumentTypeCode 130.",
    "Entferne schemeID. Handelt es sich um ein abgerechnetes Objekt, ergänze den DocumentTypeCode 130.",
  ],
  "UBL-CR-666": [
    "attachment on an invoiced object",
    "An AdditionalDocumentReference is either an invoiced object (DocumentTypeCode 130) or a supporting document that can have a file attached. The invoice mixes the two.",
    "Use two references: one with DocumentTypeCode 130 and the number of the object, and one without DocumentTypeCode for the attachment.",
    "Anhang bei einem abgerechneten Objekt",
    "Eine AdditionalDocumentReference ist entweder ein abgerechnetes Objekt (DocumentTypeCode 130) oder eine rechnungsbegründende Unterlage, an der eine Datei hängen kann. Die Rechnung vermischt beides.",
    "Verwende zwei Verweise: einen mit DocumentTypeCode 130 und der Nummer des Objekts und einen ohne DocumentTypeCode für den Anhang.",
  ],
  "UBL-CR-673": [
    "description on an invoiced object",
    "An AdditionalDocumentReference is either an invoiced object (DocumentTypeCode 130) or a supporting document that can have a description. The invoice mixes the two.",
    "Remove DocumentDescription from the reference with DocumentTypeCode 130. For a supporting document, use a reference of its own without DocumentTypeCode.",
    "Beschreibung bei einem abgerechneten Objekt",
    "Eine AdditionalDocumentReference ist entweder ein abgerechnetes Objekt (DocumentTypeCode 130) oder eine rechnungsbegründende Unterlage, die eine Beschreibung haben kann. Die Rechnung vermischt beides.",
    "Entferne DocumentDescription aus dem Verweis mit DocumentTypeCode 130. Verwende für eine rechnungsbegründende Unterlage einen eigenen Verweis ohne DocumentTypeCode.",
  ],
  "UBL-DT-01": [
    "amount with more than two decimals",
    "Amounts in an invoice have at most two decimals. Only prices per unit may have more.",
    "Round the amount to two decimals. Then check that the totals still add up.",
    "Betrag mit mehr als zwei Nachkommastellen",
    "Beträge in einer Rechnung haben höchstens zwei Nachkommastellen. Nur Preise je Einheit dürfen mehr haben.",
    "Runde den Betrag auf zwei Nachkommastellen. Prüfe danach, ob die Summen noch stimmen.",
  ],
  "UBL-DT-18": [
    "name attribute not supported",
    "The attribute name is only used with the payment method code (PaymentMeansCode), where it describes the method in words (BT-82). It is also somewhere else in this invoice.",
    "Remove name from all other elements. Their values can stay.",
    "Attribut name nicht vorgesehen",
    "Das Attribut name wird nur beim Code für die Zahlungsart (PaymentMeansCode) verwendet und beschreibt sie dort in Worten (BT-82). In dieser Rechnung kommt es auch an anderer Stelle vor.",
    "Entferne name bei allen anderen Elementen. Deren Werte können bleiben.",
  ],
  "UBL-SR-19": payee("name", "BT-59", "einen Namen", { en: "names", de: "Namen" }),
  "UBL-SR-20": payee("identifier", "BT-60", "eine Kennung", { en: "identifiers", de: "Kennungen" }),
  "UBL-SR-21": payee("registration number", "BT-61", "eine Registrierungsnummer", { en: "registration numbers", de: "Registrierungsnummern" }),
  "UBL-SR-25": [
    "delivery party without a name or with several",
    "If the invoice says who receives the goods (DeliveryParty), it needs exactly one name for that party (BT-70). Older versions of the rules only report several names.",
    "State one name, or remove DeliveryParty if the goods go to the buyer.",
    "Lieferempfänger ohne Namen oder mit mehreren",
    "Wenn in der Rechnung steht, wer die Ware bekommt (DeliveryParty), braucht dieser Empfänger genau einen Namen (BT-70). Ältere Versionen der Regeln melden nur mehrere Namen.",
    "Gib einen Namen an oder entferne DeliveryParty, wenn die Ware an den Käufer geht.",
  ],
  "UBL-SR-43": [
    "wrong type or scheme on a document reference",
    "An AdditionalDocumentReference is either an invoiced object, with the DocumentTypeCode 130, or a supporting document. A supporting document has neither a DocumentTypeCode nor a schemeID. In a credit note, the code 50 (tender or lot) is allowed as well.",
    "For a supporting document, remove DocumentTypeCode and schemeID. For an invoiced object, such as a meter number, set the DocumentTypeCode to 130.",
    "falscher Typ oder falsches Schema bei einem Dokumentverweis",
    "Eine AdditionalDocumentReference ist entweder ein abgerechnetes Objekt mit dem DocumentTypeCode 130 oder eine rechnungsbegründende Unterlage. Eine solche Unterlage hat weder DocumentTypeCode noch schemeID. In einer Gutschrift ist auch der Code 50 (Vergabe oder Los) erlaubt.",
    "Entferne DocumentTypeCode und schemeID, wenn es um eine rechnungsbegründende Unterlage geht. Setz den DocumentTypeCode auf 130, wenn es um ein abgerechnetes Objekt wie eine Zählernummer geht.",
  ],
  "UBL-SR-44": [
    "different payment references",
    "The invoice has one payment reference (BT-83), which the buyer enters when paying. It can be repeated for each account, but must be the same everywhere.",
    "Use the same PaymentID in every PaymentMeans.",
    "unterschiedliche Verwendungszwecke",
    "Die Rechnung hat einen Verwendungszweck (BT-83), den der Käufer bei der Zahlung angibt. Er darf bei jedem Konto stehen, muss aber überall gleich sein.",
    "Verwende in jedem PaymentMeans dieselbe PaymentID.",
  ],
  "UBL-SR-47": [
    "different payment method codes",
    "An invoice can list several accounts to pay to, but the payment method code (PaymentMeansCode, BT-81) must be the same for all of them.",
    "Use the same code in every PaymentMeans, for example 58 for a SEPA bank transfer, or remove the entries that do not apply.",
    "unterschiedliche Codes für die Zahlungsart",
    "Eine Rechnung kann mehrere Konten für die Zahlung nennen, der Code für die Zahlungsart (PaymentMeansCode, BT-81) muss aber überall gleich sein.",
    "Verwende in jedem PaymentMeans denselben Code, zum Beispiel 58 für eine SEPA-Überweisung, oder entferne die Einträge, die nicht zutreffen.",
  ],
  "UBL-SR-51": [
    "address with more than one additional line",
    "An address has a street, an additional street line and at most one more line (AddressLine).",
    "Keep one AddressLine and combine the information in it, or use the additional street line (AdditionalStreetName).",
    "Anschrift mit mehr als einer weiteren Zeile",
    "Eine Anschrift hat eine Straße, einen Adresszusatz und höchstens eine weitere Zeile (AddressLine).",
    "Behalte eine AddressLine und fasse die Angaben darin zusammen oder nutze den Adresszusatz (AdditionalStreetName).",
  ],
  "UBL-SR-53": [
    "VAT ID or tax number missing in PartyTaxScheme",
    "PartyTaxScheme holds the VAT ID or tax number of a company. It needs both the number (CompanyID) and the kind of tax (ID in TaxScheme).",
    "Enter the number in CompanyID and VAT in TaxScheme/ID. For the tax number of a German seller, use another value there, such as FC. If there is no number, remove PartyTaxScheme.",
    "USt-IdNr. oder Steuernummer fehlt in PartyTaxScheme",
    "In PartyTaxScheme steht die USt-IdNr. oder die Steuernummer eines Unternehmens. Nötig sind die Nummer (CompanyID) und die Art der Steuer (ID in TaxScheme).",
    "Trag die Nummer in CompanyID und VAT in TaxScheme/ID ein. Bei der Steuernummer eines deutschen Verkäufers steht dort ein anderer Wert, zum Beispiel FC. Gibt es keine Nummer, entferne PartyTaxScheme.",
  ],
  "UBL-SR-57": [
    "PartyLegalEntity appears too often",
    "The registered name and number of a company are in PartyLegalEntity. The seller, the buyer, the payee and the tax representative may each have it only once.",
    "Combine the information in one PartyLegalEntity per company and remove the others.",
    "PartyLegalEntity kommt zu oft vor",
    "In PartyLegalEntity stehen der eingetragene Name und die Registrierungsnummer eines Unternehmens. Bei Verkäufer, Käufer, Zahlungsempfänger und Steuervertreter darf es jeweils nur einmal vorkommen.",
    "Fasse die Angaben je Unternehmen in einem PartyLegalEntity zusammen und entferne die übrigen.",
  ],
  "UBL-SR-58": [
    "bank branch without a BIC or with several",
    "If the seller's account has a FinancialInstitutionBranch, it needs exactly one ID: the BIC of the bank (BT-86).",
    "State one BIC in ID, or remove FinancialInstitutionBranch. With an IBAN, the BIC is usually not needed.",
    "Bank ohne BIC oder mit mehreren",
    "Gibt es beim Konto des Verkäufers eine FinancialInstitutionBranch, braucht sie genau eine ID: den BIC der Bank (BT-86).",
    "Gib einen BIC in ID an oder entferne FinancialInstitutionBranch. Mit einer IBAN ist der BIC meist nicht nötig.",
  ],
  "UBL-SR-59": [
    "payee account without an ID or with several",
    "Each account to pay to (PayeeFinancialAccount) needs exactly one ID: the IBAN or another account number (BT-84).",
    "State the IBAN in ID. Give a second account a PaymentMeans of its own.",
    "Konto des Zahlungsempfängers ohne ID oder mit mehreren",
    "Jedes Konto, auf das gezahlt werden kann (PayeeFinancialAccount), braucht genau eine ID: die IBAN oder eine andere Kontonummer (BT-84).",
    "Gib die IBAN in ID an. Ein zweites Konto bekommt ein eigenes PaymentMeans.",
  ],
}

/** Where to look, if the rule itself starts at the root or at the parent. */
const specialPaths: Record<string, ReadonlyArray<string>> = {
  "CII-DT-033": ["//ram:BilledQuantity/@unitCode"],
  "CII-DT-037": ["//ram:*[ends-with(name(), 'TradeTax')]/ram:TypeCode"],
  "CII-SR-046": [`${CII_LINE}/ram:SpecifiedTradeProduct/ram:GlobalID/@schemeID`],
  "CII-SR-090": [`${CII_LINE}/ram:SpecifiedTradeProduct/ram:OriginTradeCountry/ram:ID`],
  "CII-SR-119": [`${CII_LINE}/ram:SpecifiedLineTradeAgreement/ram:GrossPriceProductTradePrice/ram:AppliedTradeAllowanceCharge`],
  "CII-SR-449": [`${CII}/ram:ApplicableHeaderTradeDelivery/ram:ShipToTradeParty/ram:ID`, `${CII}/ram:ApplicableHeaderTradeDelivery/ram:ShipToTradeParty/ram:GlobalID`],
  "CII-SR-450": [`${CII}/ram:ApplicableHeaderTradeAgreement/ram:BuyerTradeParty/ram:ID`, `${CII}/ram:ApplicableHeaderTradeAgreement/ram:BuyerTradeParty/ram:GlobalID`],
  "CII-SR-451": [`${CII}/ram:ApplicableHeaderTradeSettlement/ram:PayeeTradeParty/ram:ID`, `${CII}/ram:ApplicableHeaderTradeSettlement/ram:PayeeTradeParty/ram:GlobalID`],
  "CII-SR-462": [`${CII}/ram:ApplicableHeaderTradeSettlement/ram:ApplicableTradeTax/ram:DueDateTypeCode`],
  "CII-SR-465": [`${CII}/ram:ApplicableHeaderTradeAgreement/ram:SellerTradeParty/ram:DefinedTradeContact/ram:PersonName`, `${CII}/ram:ApplicableHeaderTradeAgreement/ram:SellerTradeParty/ram:DefinedTradeContact/ram:DepartmentName`],
  "CII-SR-466": [`${CII}/ram:ApplicableHeaderTradeAgreement/ram:BuyerTradeParty/ram:DefinedTradeContact/ram:PersonName`, `${CII}/ram:ApplicableHeaderTradeAgreement/ram:BuyerTradeParty/ram:DefinedTradeContact/ram:DepartmentName`],
  "CII-SR-467": [`${CII}/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:TypeCode`],
  "CII-SR-468": [`${CII}/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:Information`],
  "CII-SR-470": [`${CII}/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeePartyCreditorFinancialAccount/ram:IBANID`, `${CII}/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans/ram:PayeePartyCreditorFinancialAccount/ram:ProprietaryID`],
  "CII-SR-475": [`${CII}/ram:ApplicableHeaderTradeAgreement/ram:AdditionalReferencedDocument[ram:TypeCode="916"]/ram:Name`],
  "CII-SR-476": [`${CII}/ram:ApplicableHeaderTradeAgreement/ram:AdditionalReferencedDocument[ram:TypeCode="916"]/ram:AttachmentBinaryObject`],
  "UBL-CR-002": ["/ubl:Invoice/cbc:UBLVersionID"],
  "UBL-CR-412": ["/ubl:Invoice/cac:PaymentMeans/cbc:PaymentDueDate"],
  "UBL-CR-470": ["/ubl:Invoice/cac:PrepaidPayment"],
  "UBL-CR-646": ["/ubl:Invoice/cac:InvoiceLine/cac:SubInvoiceLine"],
  "UBL-CR-665": ["/ubl:Invoice/cac:AdditionalDocumentReference/cbc:ID/@schemeID"],
  "UBL-CR-666": ["/ubl:Invoice/cac:AdditionalDocumentReference/cac:Attachment"],
  "UBL-CR-673": ["/ubl:Invoice/cac:AdditionalDocumentReference/cbc:DocumentDescription"],
  "UBL-DT-18": ["//@name"],
  "UBL-SR-19": ["cac:PayeeParty/cac:PartyName/cbc:Name"],
  "UBL-SR-20": ["cac:PayeeParty/cac:PartyIdentification/cbc:ID"],
  "UBL-SR-21": ["cac:PayeeParty/cac:PartyLegalEntity/cbc:CompanyID"],
  "UBL-SR-25": ["cac:Delivery/cac:DeliveryParty/cac:PartyName/cbc:Name"],
  "UBL-SR-43": ["/ubl:Invoice/cac:AdditionalDocumentReference"],
  "UBL-SR-44": ["/ubl:Invoice/cac:PaymentMeans/cbc:PaymentID"],
  "UBL-SR-47": ["/ubl:Invoice/cac:PaymentMeans/cbc:PaymentMeansCode"],
  "UBL-SR-51": ["//cac:PostalAddress/cac:AddressLine", "//cac:Address/cac:AddressLine"],
  "UBL-SR-53": ["cac:PartyTaxScheme/cbc:CompanyID"],
  "UBL-SR-57": ["//cac:PartyLegalEntity"],
  "UBL-SR-58": ["cac:PaymentMeans/cac:PayeeFinancialAccount/cac:FinancialInstitutionBranch/cbc:ID"],
  "UBL-SR-59": ["cac:PaymentMeans/cac:PayeeFinancialAccount/cbc:ID"],
}

// ---- Everything else ----

/** What a required attribute looks like. The first match wins. */
const attributeValues: ReadonlyArray<readonly [pattern: RegExp, en: string, de: string]> = [
  [/DateTimeString\/@format$/, 'format="102" for a date such as 20261231', 'format="102" bei einem Datum wie 20261231'],
  [/(?<!\/(Item)?Seller|\/Manufacturer)TradeParty\/SpecifiedTaxRegistration\/ID\/@schemeID$/, 'schemeID="VA". Only a VAT ID is allowed here', 'schemeID="VA". Hier ist nur eine USt-IdNr. erlaubt'],
  [/TaxRegistration[^/]*\/ID\/@schemeID$/, 'schemeID="VA" for a VAT ID or schemeID="FC" for a tax number', 'schemeID="VA" bei einer USt-IdNr. oder schemeID="FC" bei einer Steuernummer'],
  [/URIID\/@schemeID$/, 'schemeID="EM" for an email address', 'schemeID="EM" bei einer E-Mail-Adresse'],
  [/Product\/GlobalID\/@schemeID$/, 'schemeID="0160" for a GTIN', 'schemeID="0160" bei einer GTIN'],
  [/@schemeID$/, 'schemeID="0088" for a GLN', 'schemeID="0088" bei einer GLN'],
  [/@mimeCode$/, 'mimeCode="application/pdf" for a PDF', 'mimeCode="application/pdf" bei einem PDF'],
  [/@filename$/, 'filename="timesheet.pdf"', 'filename="stundenzettel.pdf"'],
  [/@unitCode$/, 'unitCode="C62" for pieces', 'unitCode="C62" für Stück'],
  [/@listID$/, 'listID="HS" for a customs tariff number', 'listID="HS" bei einer Zolltarifnummer'],
  [/@currencyID$/, 'currencyID="EUR"', 'currencyID="EUR"'],
]
/** Parts that every invoice or every line needs, so that leaving them out is no way to follow a rule. */
const mandatory = /:(ApplicableHeader\w+|ExchangedDocument\w*|SupplyChainTradeTransaction|IncludedSupplyChainTradeLineItem|AssociatedDocumentLineDocument|SpecifiedLineTrade\w+|SpecifiedTradeProduct|SpecifiedTradeSettlement\w+Summation|SellerTradeParty|BuyerTradeParty|GuidelineSpecifiedDocumentContextParameter|IssueDateTime|InvoiceLine|Invoice|LegalMonetaryTotal|TaxTotal|TaxSubtotal)$/

/** Parts that an invoice may leave out, but that need certain elements if they are there. */
const optionalParts = /:(PayeeParty|TaxRepresentativeParty|DeliveryParty|BillingReference|DocumentReference|ExternalReference|AdditionalItemProperty|CommodityClassification|OriginCountry|PaymentTerms|PayeeFinancialAccount|PayerFinancialAccount|FinancialInstitutionBranch)$/

const owners = /:(Accounting\w+Party|TaxRepresentativeParty|PayeeParty|Delivery|InvoiceLine|CreditNoteLine|AllowanceCharge|TaxSubtotal|PaymentMeans)$/

const times = (n: number): Localized => ({ en: n === 1 ? "once" : `${n} times`, de: n === 1 ? "einmal" : `${n}-mal` })

export const syntaxHelp = (r: Rule): SyntaxHelp => {
  const check = read(r)
  const text = (t: Text, paths: ReadonlyArray<string>): SyntaxHelp => ({ title: { en: t[0], de: t[3] }, why: { en: t[1], de: t[4] }, fix: { en: t[2], de: t[5] }, paths })
  if (special[r.id]) return text(special[r.id]!, specialPaths[r.id] ?? fullPaths(r, ""))
  if (!check) throw new Error(`${r.id} has no explanation. Add it to syntax-help.ts: ${r.implementations[0]!.test}`)

  const paths = fullPaths(r, check.path)
  const steps = split(paths[0]!, "/")
  const isAttribute = steps.at(-1)!.startsWith("@")
  const name = named(steps.at(-1)!)
  // An element in different places has different parents; then only the element is named.
  const parents = new Set(paths.map((p) => split(p, "/").at(-2)))
  const parent = parents.size === 1 ? placed([...parents][0]) : { en: "", de: "" }
  // "schemeID in ID" says little without the element that the ID belongs to.
  // Without the party, for example, nobody knows whose address a rule of Peppol means.
  const owner = r.once ? steps.slice(0, -2).find((step) => owners.test(step)) : undefined
  const above = owner ?? (isAttribute && paths.length === 1 && /:(ID|GlobalID|URIID|DateTimeString|DateString)$/.test(steps.at(-2) ?? "") && steps.length > 2 ? steps.at(-3)! : "")
  const inParent = above ? { en: `${parent.en} of ${named(above).en}`, de: `${parent.de} von ${named(above).de}` } : parent
  const field = paths.length === 1 ? fieldAt(paths[0]!) : undefined
  const known = (locale: "en" | "de") => (field ? ` (${field.name[locale]}, ${field.id})` : "")
  const thing: Localized = { en: isAttribute ? "attribute" : "element", de: isAttribute ? "Attribut" : "Element" }
  const what: Localized = { en: `The ${thing.en} ${name.en}${known("en")}`, de: `Das ${thing.de} ${name.de}${known("de")}` }

  const isError = r.severities.some((x) => x.severity === "error")
  const sets = new Set(r.severities.flatMap((s) => s.ruleSets).map((s) => s.split("@")[0]!))
  const profiles = r.id.startsWith("FX-") ? Object.keys(profileNames).filter((id) => sets.has(id)).map((id) => profileNames[id]!) : []
  const standard: Localized = profiles.length
    ? { en: `the ZUGFeRD ${profiles.length > 1 ? "profiles" : "profile"} ${list(profiles, "and")}`, de: `${profiles.length > 1 ? "in den ZUGFeRD-Profilen" : "im ZUGFeRD-Profil"} ${list(profiles, "und")}` }
    : { en: "EN 16931", de: "in EN 16931" }
  const does = profiles.length > 1 ? "do" : "does"
  // MINIMUM has hardly any fields, not even a note.
  const larger = !profiles.length || profiles.includes("EXTENDED") ? undefined : profiles.includes("BASIC") ? (["EN 16931", "EXTENDED"] as const) : (["BASIC", "EN 16931"] as const)
  const notes: Localized = {
    en: profiles.join() === "MINIMUM" ? "" : " If the buyer needs the information, put it in a field that is meant for it, for example the note (BT-22).",
    de: profiles.join() === "MINIMUM" ? "" : " Braucht der Käufer die Angabe, schreib sie in ein dafür vorgesehenes Feld, zum Beispiel in die Bemerkung (BT-22).",
  }
  const make = (...t: Text) => text(t, paths)

  // A count covers everything the rule looks at, which is more than the parent if the path has several steps.
  const context = split(split(r.implementations[0]?.context ?? steps.slice(0, -1).join("/"), "|")[0]!, "/").at(-1)!
  const scope: Localized | undefined =
    split(check.path, "/").length < 2
      ? undefined
      : /:(Specified(Line\w+|TradeProduct)|IncludedSupplyChainTradeLineItem|InvoiceLine)$/.test(context)
        ? { en: " per invoice line", de: " je Rechnungsposition" }
        : !placed(context).en || check.path.startsWith("//") || /:(ApplicableHeader\w+|ExchangedDocument\w*|SupplyChainTradeTransaction)$/.test(context)
          ? { en: " in the whole invoice", de: " in der ganzen Rechnung" }
          : { en: ` in each ${named(context).en}`, de: ` je ${named(context).de}` }
  const counted: Localized = scope ? { en: what.en + inParent.en, de: what.de + inParent.de } : what
  const within = scope ?? inParent

  switch (check.kind) {
    case "unused": {
      const wrong = allowedValues.find(([pattern]) => steps.at(-1)!.includes("[") && pattern.test(steps.at(-1)!.replace(/not\s*\(\s*not[^)]*\)\s*\)?\s*and/, "")))
      if (wrong) {
        const [, value, codesEn, codesDe, fixEn, fixDe] = wrong
        const bare = steps.at(-1)!.replace(/\[.*\]/, "").replace(/^\w+:/, "")
        return make(
          `invalid ${value} for ${bare}`,
          `${bare} needs a valid ${value}: ${codesEn}. ${isError ? "" : "The invoice is still valid, but the recipient's software may not understand this part."}`.trim(),
          fixEn,
          `ungültiger Wert für ${value} bei ${bare}`,
          `Bei ${bare} ist für ${value} nur Folgendes erlaubt: ${codesDe}. ${isError ? "" : "Die Rechnung bleibt gültig, die Software des Empfängers versteht diese Angabe aber möglicherweise nicht."}`.trim(),
          fixDe,
        )
      }
      return make(
        `${name.en} ${isError ? "not allowed" : "not supported"}${inParent.en}`,
        `The XML format has the ${thing.en} ${name.en}${known("en")}${inParent.en}, but ${standard.en} ${does} not use it. ${isError ? "It must not be in the invoice." : "This does not make the invoice invalid, but the recipient's software may ignore the information."}`,
        `Remove the ${thing.en}.${isAttribute ? " The value it belongs to can stay." : notes.en}${larger ? ` A larger profile, such as ${larger.join(" or ")}, may have a place for it.` : ""}`,
        `${name.de}${inParent.de} nicht ${isError ? "erlaubt" : "vorgesehen"}`,
        `${what.de}${inParent.de} gibt es im XML-Format, ${standard.de} wird es aber nicht verwendet. ${isError ? "Es darf deshalb nicht in der Rechnung stehen." : "Die Rechnung bleibt gültig, die Software des Empfängers übergeht die Angabe aber möglicherweise."}`,
        `Entferne das ${thing.de}.${isAttribute ? " Der Wert, zu dem es gehört, kann bleiben." : notes.de}${larger ? ` Vielleicht ist die Angabe in einem größeren Profil wie ${larger.join(" oder ")} vorgesehen.` : ""}`,
      )
    }
    case "max": {
      const once = check.n === 1
      return make(
        `${name.en} appears ${once ? "more than once" : "too often"}${inParent.en}`,
        `${counted.en} may appear at most ${times(check.n!).en}${within.en}.${once ? " Otherwise the recipient's software does not know which one counts." : ""}`,
        once ? "Keep the correct value and remove the duplicates, or combine the information in one element." : `Keep at most ${check.n} and remove the others.`,
        `${name.de} kommt${inParent.de} ${once ? "mehrfach" : "zu oft"} vor`,
        `${counted.de} darf${within.de} höchstens ${times(check.n!).de} vorkommen.${once ? " Sonst weiß die Software des Empfängers nicht, welche Angabe gilt." : ""}`,
        once ? "Behalte die richtige Angabe und entferne die übrigen oder fasse alles in einem Element zusammen." : `Behalte höchstens ${check.n} davon und entferne die übrigen.`,
      )
    }
    case "exactly": {
      const document: Localized = !r.once ? { en: "", de: "" } : inCreditNote(r) ? { en: " (credit note)", de: " (Gutschrift)" } : { en: " (invoice)", de: " (Rechnung)" }
      const isOptional = r.once && optionalParts.test(steps.at(-2)!)
      return make(
        `${name.en} missing or repeated${inParent.en}${document.en}`,
        `${counted.en} must appear exactly ${times(check.n!).en}${within.en}.`,
        `Add the element if it is missing. If it is there more than once, keep the correct one and remove the others.${isOptional ? ` If you do not need ${named(steps.at(-2)!).en} at all, remove it completely.` : ""}`,
        `${name.de} fehlt${inParent.de} oder ist mehrfach vorhanden${document.de}`,
        `${counted.de} muss${within.de} genau ${times(check.n!).de} vorkommen.`,
        `Ergänze das Element, wenn es fehlt. Kommt es mehrmals vor, behalte das richtige und entferne die übrigen.${isOptional ? ` Brauchst du ${named(steps.at(-2)!).de} gar nicht, entferne es ganz.` : ""}`,
      )
    }
    case "min":
    case "required":
    {
      const path = paths[0]!.replace(/\[[^\]]*\]/g, "").replace(/\b\w+:/g, "")
      const value = isAttribute ? attributeValues.find(([pattern]) => pattern.test(path)) : undefined
      // The element that could be left out: what has the attribute, or the parent of the element. Some values cannot be left out alone, only with the element around them.
      const wrapper = isAttribute && /\/(SpecifiedTaxRegistration\/ID|URIID|DateTimeString|DateString)\/@\w+$/.test(path) ? path.split("/").at(-3)! : undefined
      const needed = /\/((Seller|Buyer)TaxRepresentativeTradeParty\/SpecifiedTaxRegistration\/ID|OccurrenceDateTime\/DateTimeString|CompleteDateTime\/DateTimeString)\/@\w+$/.test(path)
      const optional = !needed && !(isAttribute ? steps.slice(-3) : steps.slice(-2)).slice(0, isAttribute ? 2 : 1).some((step) => mandatory.test(step.replace(/\[.*\]/, "")))
      const owner = wrapper ? { en: wrapper, de: wrapper } : isAttribute ? { en: "this element", de: "dieses Element" } : { en: inParent.en.replace(" in ", ""), de: inParent.de.replace(" in ", "") }
      return make(
        `${name.en} missing${inParent.en}`,
        `${what.en} is required${inParent.en}.${isAttribute && name.en !== "filename" ? " It says how to read the value." : ""}`,
        `Add the ${thing.en} ${name.en}${value ? `${/Only/.test(value[1]) ? ":" : ", for example"} ${value[1]}` : ""}.${optional && owner.en ? ` If you do not need ${owner.en} at all, remove it completely.` : ""}`,
        `${name.de} fehlt${inParent.de}`,
        `${what.de} ist${inParent.de} Pflicht.${isAttribute && name.en !== "filename" ? " Es sagt, wie der Wert zu lesen ist." : ""}`,
        `Ergänze das ${thing.de} ${name.de}${value ? `${/Only/.test(value[1]) ? ":" : ", zum Beispiel"} ${value[2]}` : ""}.${optional && owner.de ? ` Brauchst du ${owner.de} gar nicht, entferne es ganz.` : ""}`,
      )
    }
    case "code": {
      const [en, de] = allowedCodes(r, paths[0]!)
      const single = r.codes!.count === 1
      const values = r.codes!.values
      const letters = !values || values.some((v) => /[a-z]/i.test(v))
      return make(
        `invalid value for ${name.en}${inParent.en}`,
        `${what.en}${inParent.en} takes only ${single ? `the value ${en}` : en}. The current value is ${single ? "different" : "not on that list"}.`,
        single ? `Enter ${en}.` : `Replace the value with ${values ? "one of these values" : "a code from the list"}. Look for free text${letters ? ", spaces and wrong capitalisation" : " and spaces"}, too.`,
        `ungültiger Wert für ${name.de}${inParent.de}`,
        `Für ${name.de}${known("de")}${inParent.de} ${single ? `ist nur der Wert ${de}` : `sind nur ${r.codes!.values ? "diese Werte" : "bestimmte Codes"}`} erlaubt${single ? "" : `: ${de}`}. In dieser Rechnung steht dort etwas anderes.`,
        single ? `Trag ${de} ein.` : `Ersetze den Wert durch ${values ? "einen dieser Werte" : "einen Code aus der Liste"}. Achte auch auf freien Text${letters ? ", Leerzeichen und falsche Groß- und Kleinschreibung" : " und Leerzeichen"}.`,
      )
    }
  }
}
