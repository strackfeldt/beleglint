// Creates an invoice and saves it as a ZUGFeRD PDF: node src/create.ts [folder]
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createInvoice, formatPath, InvoiceInputError, InvoiceRejectedError, type InvoiceInput } from "beleglint/create"
import { createInvoicePdf } from "beleglint/pdf"

const folder = process.argv[2] ?? "invoices"

const invoice: InvoiceInput = {
  number: "RE-2026-0042",
  issueDate: "2026-12-22",
  dueDate: "2027-01-05",
  buyerReference: "04011000-12345-34", // for German authorities the Leitweg-ID
  seller: {
    name: "Muster GmbH",
    vatId: "DE123456789",
    address: { line1: "Hauptstraße 1", postalCode: "10115", city: "Berlin", country: "DE" },
    electronicAddress: { scheme: "EM", value: "rechnung@example.com" },
    contact: { name: "Erika Musterfrau", phone: "+49 30 1234567", email: "rechnung@example.com" },
  },
  buyer: {
    name: "Beispiel AG",
    address: { postalCode: "20095", city: "Hamburg", country: "DE" },
    electronicAddress: { scheme: "EM", value: "einkauf@example.com" },
  },
  delivery: { date: "2026-12-18" },
  payment: { method: "transfer", iban: "DE02120300000000202051" },
  lines: [{ name: "Beratung", quantity: 12, unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: 19 } }],
}

try {
  // A ZUGFeRD PDF contains the invoice as CII. Without the PDF, "ubl" works as well.
  const { xml, totals } = await createInvoice(invoice, { syntax: "cii" })
  const { pdf } = await createInvoicePdf(xml, { language: "de" })

  const file = join(folder, `${invoice.number}.pdf`)
  await mkdir(folder, { recursive: true })
  await writeFile(file, pdf)
  console.log(`${file}: ${totals.due} EUR due`)
} catch (error) {
  if (!(error instanceof InvoiceInputError || error instanceof InvoiceRejectedError)) throw error
  // Says which field of `invoice` is wrong, such as lines[0].unit.
  for (const { path, message } of error.issues) console.error(path ? `${formatPath(path)}: ${message}` : message)
  process.exitCode = 1
}
