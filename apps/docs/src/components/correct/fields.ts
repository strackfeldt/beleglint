// Which fields of an invoice can be changed before it is sent again under the same number. Only data that German VAT law
// does not require (lib/rule-vat.ts), so never the number, the date, the parties, what was delivered, or an amount.
import type { Finding, Syntax } from "beleglint"
import { vatRelevance } from "../../lib/rule-vat.ts"
import type { Value } from "./edit-xml.ts"

interface Editable {
  /** From the root of the document. */
  readonly ubl: string
  readonly cii: string
  /** Where a ReadResult has it: all that may differ afterwards. */
  readonly read: string
  /** Has a scheme, which says what kind of address it is. */
  readonly withScheme?: true
  /** It can be changed, but only added if the document has this. */
  readonly needs?: { readonly ubl: string; readonly cii: string }
  /** The rules that fail if it is missing or wrong. */
  readonly rules: ReadonlyArray<string>
}

const AGREEMENT = "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeAgreement"
const MEANS = "rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementPaymentMeans"
const SELLER = "cac:AccountingSupplierParty/cac:Party"
const BUYER = "cac:AccountingCustomerParty/cac:Party"
const CONTACT = `${AGREEMENT}/ram:SellerTradeParty/ram:DefinedTradeContact`
const SCHEME_RULES = ["BR-CL-25", "BR-DEX-07"]

export const editable = {
  "BT-10": { ubl: "cbc:BuyerReference", cii: `${AGREEMENT}/ram:BuyerReference`, read: "buyerReference", rules: ["BR-DE-15"] },
  "BT-13": { ubl: "cac:OrderReference/cbc:ID", cii: `${AGREEMENT}/ram:BuyerOrderReferencedDocument/ram:IssuerAssignedID`, read: "orderReference", rules: [] },
  "BT-12": { ubl: "cac:ContractDocumentReference/cbc:ID", cii: `${AGREEMENT}/ram:ContractReferencedDocument/ram:IssuerAssignedID`, read: "contractReference", rules: ["BR-DE-CVD-01"] },
  "BT-49": { ubl: `${BUYER}/cbc:EndpointID`, cii: `${AGREEMENT}/ram:BuyerTradeParty/ram:URIUniversalCommunication/ram:URIID`, read: "buyer.electronicAddress", withScheme: true, rules: ["PEPPOL-EN16931-R010", "BR-63", ...SCHEME_RULES] },
  "BT-34": { ubl: `${SELLER}/cbc:EndpointID`, cii: `${AGREEMENT}/ram:SellerTradeParty/ram:URIUniversalCommunication/ram:URIID`, read: "seller.electronicAddress", withScheme: true, rules: ["PEPPOL-EN16931-R020", "BR-62", ...SCHEME_RULES] },
  "BT-41": { ubl: `${SELLER}/cac:Contact/cbc:Name`, cii: `${CONTACT}/ram:PersonName`, read: "seller.contact.name", rules: ["BR-DE-2", "BR-DE-5"] },
  "BT-42": { ubl: `${SELLER}/cac:Contact/cbc:Telephone`, cii: `${CONTACT}/ram:TelephoneUniversalCommunication/ram:CompleteNumber`, read: "seller.contact.phone", rules: ["BR-DE-2", "BR-DE-6", "BR-DE-27"] },
  "BT-43": { ubl: `${SELLER}/cac:Contact/cbc:ElectronicMail`, cii: `${CONTACT}/ram:EmailURIUniversalCommunication/ram:URIID`, read: "seller.contact.email", rules: ["BR-DE-2", "BR-DE-7", "BR-DE-28"] },
  "BT-84": {
    ubl: "cac:PaymentMeans/cac:PayeeFinancialAccount/cbc:ID",
    cii: `${MEANS}/ram:PayeePartyCreditorFinancialAccount/ram:IBANID`,
    read: "payment",
    needs: { ubl: "cac:PaymentMeans", cii: MEANS },
    rules: ["BR-50", "BR-61", "BR-DE-19", "BR-DE-23-a", "CII-SR-470", "UBL-SR-59"],
  },
  "BT-23": { ubl: "cbc:ProfileID", cii: "rsm:ExchangedDocumentContext/ram:BusinessProcessSpecifiedDocumentContextParameter/ram:ID", read: "businessProcess", rules: ["PEPPOL-EN16931-R001"] },
} satisfies Record<string, Editable>

export type FieldId = keyof typeof editable
export const fieldIds = Object.keys(editable) as ReadonlyArray<FieldId>
export const field = (id: FieldId): Editable => editable[id]

/** An XPath without prefixes and positions. */
export const plain = (path: string) => path.replace(/\[[^\]]*\]/g, "").replace(/[\w-]+:/g, "")

/** Structural containers that also hold non-editable fields, so an empty-element error on them is not for our fields. */
const SHARED_CONTAINER = /(?:Party|PaymentMeans|Transaction|Agreement|Settlement|DocumentContext)$/

/** The fields that a mistake is about: by its place if it points to one (or its empty wrapper), otherwise by its rule. None: it cannot be fixed here. */
export const fieldsOf = ({ ruleId, location = "" }: Pick<Finding, "ruleId" | "location">, syntax: Syntax) => {
  const place = plain(location).split("/").slice(2).join("/") // without the root
  const at = fieldIds.filter((id) => plain(pathOf(id, syntax)) === place)
  if (at.length) return at
  if (ruleId === "PEPPOL-EN16931-R008" && place && !SHARED_CONTAINER.test(place)) {
    const inside = fieldIds.filter((id) => plain(pathOf(id, syntax)).startsWith(`${place}/`))
    if (inside.length) return inside
  }
  return fieldIds.filter((id) => field(id).rules.includes(ruleId))
}

/**
 * Whether an unfixable finding is a known business rule outside the editable fields, so saving is guaranteed to be
 * blocked. Syntax rules (CII-*, UBL-*, FX-SCH-*) and XSD errors have no VAT label and may clear once an editable
 * field is added or fixed.
 */
export const isBlockingError = ({ ruleId }: Pick<Finding, "ruleId">) => vatRelevance(ruleId) !== undefined

export type Values = Partial<Record<FieldId, Value>>

export const pathOf = (id: FieldId, syntax: Syntax) => (syntax === "cii" ? field(id).cii : field(id).ubl)

/** As it goes into the file. */
export const tidy = (id: FieldId, value: string) => {
  const line = value.replace(/[\p{Cc}\p{Bidi_Control}\ufffe\uffff]+/gu, " ").replace(/\s+/g, " ").trim().toWellFormed()
  return id === "BT-84" ? line.replace(/ /g, "").toUpperCase() : line
}

/** The countries with IBANs, and how long those are (IBAN registry, ISO 13616; matches packages/core/src/read/values.ts). */
const IBAN_LENGTHS: ReadonlyMap<string, number> = new Map(
  "AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BI27 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DJ27 DK18 DO28 EE20 EG29 ES24 FI18 FK18 FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HN28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 LY25 MC27 MD24 ME22 MK19 MN20 MR27 MT31 MU30 NI28 NL18 NO15 OM23 PK24 PL28 PS29 PT25 QA29 RO24 RS22 RU33 SA24 SC31 SD18 SE24 SI19 SK24 SM27 SO23 ST25 SV28 TL23 TN24 TR26 UA29 VA22 VG24 XK20 YE30"
    .split(" ")
    .map((entry) => [entry.slice(0, 2), Number(entry.slice(2))]),
)

/** Whether its country length and check digits are right, so that a typo does not send money elsewhere. */
export const isIban = (value: string) =>
  /^[A-Z]{2}(?:0[2-9]|[1-8]\d|9[0-8])[A-Z\d]{11,30}$/.test(value) &&
  value.length === IBAN_LENGTHS.get(value.slice(0, 2)) &&
  BigInt((value.slice(4) + value.slice(0, 4)).replace(/[A-Z]/g, (c) => String(parseInt(c, 36)))) % 97n === 1n

/** Fields that a ZUGFeRD / Factur-X profile excludes by schema, so adding them would always fail validation. */
export const lockedByProfile = (specificationId: string | undefined): ReadonlyArray<FieldId> => {
  if (!specificationId) return []
  if (/:minimum$/i.test(specificationId)) return ["BT-12", "BT-34", "BT-49", "BT-41", "BT-42", "BT-43", "BT-84"]
  if (/:basic(?:wl)?$/i.test(specificationId)) return ["BT-41", "BT-42", "BT-43"]
  return []
}

/** New pages would not have the lines of the invoice, because only the old pages show them. */
export class WithoutLines extends Error {}

/** Why new pages could not be drawn from the invoice; matches viewer/pdf.ts so refusalText can explain it. */
export type DrawRefusal =
  | { readonly reason: "characters"; readonly characters: ReadonlyArray<string> }
  | { readonly reason: "size" | "zugferd20" | "profile" }

export class PdfRefusal extends Error {
  readonly refusal: DrawRefusal
  constructor(refusal: DrawRefusal) {
    super(refusal.reason)
    this.refusal = refusal
  }
}

export interface Change {
  readonly id: FieldId
  readonly before?: Value
  readonly after: Value
}
