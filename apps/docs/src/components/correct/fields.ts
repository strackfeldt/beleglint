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

/** Whether its check digits are right, so that a typo does not send money elsewhere. */
export const isIban = (value: string) =>
  /^[A-Z]{2}\d{2}[A-Z\d]{10,30}$/.test(value) && BigInt((value.slice(4) + value.slice(0, 4)).replace(/[A-Z]/g, (c) => String(parseInt(c, 36)))) % 97n === 1n

export interface Change {
  readonly id: FieldId
  readonly before?: Value
  readonly after: Value
}
