import { createInvoice } from "beleglint/create"

/** A valid XRechnung with this many lines. */
export const invoice = async (syntax: "ubl" | "cii", lines: number): Promise<string> => {
  const { xml } = await createInvoice(
    {
      number: "RE-1",
      issueDate: "2026-12-22",
      dueDate: "2027-01-05",
      buyerReference: "04011000-12345-34",
      seller: {
        name: "Muster GmbH",
        vatId: "DE123456789",
        address: { line1: "Hauptstraße 1", postalCode: "10115", city: "Berlin", country: "DE" },
        electronicAddress: { scheme: "EM", value: "rechnung@example.com" },
        contact: { name: "Erika Musterfrau", phone: "+49 30 1234567", email: "rechnung@example.com" },
      },
      buyer: {
        name: "Beispiel AG",
        address: { postalCode: "10115", city: "Berlin", country: "DE" },
        electronicAddress: { scheme: "EM", value: "einkauf@example.com" },
      },
      payment: { method: "transfer", iban: "DE02120300000000202051" },
      lines: Array.from({ length: lines }, (_, i) => ({ name: `Leistung ${i + 1}`, quantity: 2, unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: 19 } })),
    },
    { syntax, validate: false },
  )
  return xml
}
