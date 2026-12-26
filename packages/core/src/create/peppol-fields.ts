// The input fields that the rules of OpenPeppol mean, where the place of the finding does not say it: most
// rules of a country test the whole invoice, or a party. Only the IDs are here, not the texts of the rules.
import type { Path } from "./check.ts"

const FIELDS: Readonly<Record<string, string>> = {
  businessProcess: "PEPPOL-EN16931-R007",
  buyerReference: "DE-R-015",
  orderReference: "NL-R-009",
  typeCode: "DE-R-017 DK-R-016 IS-R-001",
  dueDate: "IS-R-009",
  paymentTerms: "DE-R-018",
  precedingInvoices: "DE-R-026 NL-R-001 SK-R-001",
  attachments: "DE-R-022 GR-R-004-1 GR-S-008-1 GR-R-008-2 IS-R-008 IS-R-010",
  "seller.vatId": "NO-R-001 SE-R-001 SE-R-002 GR-S-011 GR-R-003 DE-R-016",
  "seller.taxNumber": "NO-R-002 IT-R-001 SE-R-005",
  "seller.tradingName": "GR-R-002",
  "seller.registrationId": "DK-R-002 IS-R-002 SE-R-003 SE-R-004 SE-R-013",
  "seller.registrationId.scheme": "DK-R-014 NL-R-003",
  "seller.address": "IS-R-003 NL-R-002",
  "seller.address.line1": "IT-R-002 SK-R-002",
  "seller.address.city": "IT-R-003 DE-R-003 SK-R-003",
  "seller.address.postalCode": "IT-R-004 DE-R-004 SK-R-004",
  "seller.contact": "DE-R-002",
  "seller.contact.name": "DE-R-005",
  "seller.contact.phone": "DE-R-006 DE-R-027",
  "seller.contact.email": "DE-R-007 DE-R-028",
  "buyer.vatId": "GR-R-006",
  "buyer.tradingName": "GR-R-005",
  "buyer.registrationId": "IS-R-004",
  "buyer.registrationId.scheme": "DK-R-017 NL-R-005",
  "buyer.address": "IS-R-005 NL-R-004",
  "buyer.address.line1": "SK-R-005",
  "buyer.address.city": "DE-R-008 SK-R-006",
  "buyer.address.postalCode": "DE-R-009 SK-R-007",
  "taxRepresentative.address": "NL-R-006",
  "delivery.address.city": "DE-R-010",
  "delivery.address.postalCode": "DE-R-011",
  payment: "DE-R-001 NL-R-007 IS-R-006 IS-R-007 DK-R-006",
  "payment.reference": "DK-R-008 DK-R-009 DK-R-010 DK-R-011",
  "payment.creditorId": "DE-R-030",
  "payment.debtorIban": "DE-R-020 DE-R-031 DK-R-007",
}
export const PEPPOL_PATHS: Readonly<Record<string, Path>> = Object.fromEntries(Object.entries(FIELDS).flatMap(([field, ids]) => ids.split(" ").map((id) => [id, field.split(".")])))

/** Rules that test a group for one of its elements, or for the field beside it. */
export const PEPPOL_PARTS: Readonly<Record<string, { readonly element: string; readonly field?: string }>> = {
  ...Object.fromEntries(["P0104", "P0105", "P0106", "P0107", "P0108", "P0109", "P0110", "P0111"].map((id) => [`PEPPOL-EN16931-${id}`, { element: "cbc:TaxExemptionReasonCode" }])),
  ...Object.fromEntries(["DK-R-005", "NL-R-008", "SE-R-011", "SE-R-012"].map((id) => [id, { element: "cbc:PaymentMeansCode" }])),
  "SE-R-006": { element: "cbc:Percent" },
  "DE-R-T02": { element: "cbc:URI" },
  "DK-R-013": { element: "cbc:ID", field: "scheme" },
}
