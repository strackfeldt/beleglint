// A small app that receives and sends invoices. All it knows about e-invoices is in beleglint.ts.
import { createServer, type IncomingMessage } from "node:http"
import { BeleglintError, createPdf, read, validate } from "./beleglint.ts"

/** In a real app, these come from the database. */
const orders = new Map([
  [
    "1001",
    {
      number: "RE-2026-1001",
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
        address: { postalCode: "20095", city: "Hamburg", country: "DE" },
        electronicAddress: { scheme: "EM", value: "einkauf@example.com" },
      },
      delivery: { date: "2026-12-18" },
      payment: { method: "transfer", iban: "DE02120300000000202051" },
      // Amounts as strings, so that they stay exact.
      lines: [{ name: "Beratung", quantity: "12", unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: "19" } }],
    },
  ],
])

const maxBytes = 10_000_000 // The beleglint server accepts 10 MB, too.
const upload = async (request: IncomingMessage) => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > maxBytes) throw new BeleglintError(413, "too-large", "The file is larger than 10 MB.")
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

const server = createServer(async (request, response) => {
  const json = (status: number, body: object) => response.writeHead(status, { "content-type": "application/json" }).end(`${JSON.stringify(body, null, 2)}\n`)
  try {
    if (request.method === "POST" && request.url === "/incoming") {
      const file = await upload(request)
      const report = await validate(file)
      const { invoice, totals } = await read(file)
      return json(200, {
        decision: report.valid ? "accept" : report.complete ? "reject" : "check by hand",
        number: invoice.number,
        seller: invoice.seller?.name,
        due: totals.due,
        dueDate: invoice.dueDate,
        findings: report.findings.map(({ severity, ruleId, message }) => ({ severity, ruleId, message })),
      })
    }
    const order = request.method === "GET" && orders.get(/^\/orders\/(\d+)\/invoice\.pdf$/.exec(request.url ?? "")?.[1] ?? "")
    if (order) {
      const pdf = await createPdf(order)
      return response.writeHead(200, { "content-type": "application/pdf", "content-disposition": `inline; filename="${order.number}.pdf"` }).end(pdf)
    }
    json(404, { error: "Use POST /incoming or GET /orders/1001/invoice.pdf" })
  } catch (error) {
    // The uploaded file is the problem, for example because it is not an invoice, or there are too many requests at once.
    if (request.url === "/incoming" && error instanceof BeleglintError && error.status !== 500) return json(error.status, { error: error.message })
    console.error(error)
    json(500, { error: "Something went wrong" })
  }
})

server.listen(3000)
