// Requests that are too large, broken, or meant to get an invoice into the logs.
import { promisify } from "node:util"
import { deflate } from "node:zlib"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { nestedPages, pdfOf as pageOf } from "../../../packages/core/test/helpers/pdf-cases.ts"
import { cii, ciiWith, code, embedRequest, enoughTime, head, invoice, MB, note, sendForever, smallSizes, start, ubl, until, type Running } from "./helpers/server.ts"

let server: Running
beforeAll(async () => {
  server = await start(smallSizes)
})
afterAll(() => server.stop())

/** After every test, whatever it did. The first request may have to wait for a new worker. */
afterEach(async () => {
  expect([server.child.exitCode, server.child.signalCode]).toEqual([null, null])
  expect((await server.validate(ubl)).status).toBe(200)
})

describe("size", () => {
  it("refuses a body that is too large", async () => {
    expect(await code(await server.validate("a".repeat(3 * MB + 1)))).toEqual([413, "too-large"])
    expect((await server.validate("a".repeat(3 * MB))).status).toBe(422) // just fits
  })

  it("refuses it before it is sent if the client asks first", async () => {
    const { socket, received } = server.raw(head("/v1/validate", `Content-Length: ${50 * MB}\r\nExpect: 100-continue`))
    await until("an answer", () => received().includes("too-large"))
    expect(received()).toMatch(/^HTTP\/1\.1 413 /)
    socket.destroy()
    const small = server.raw(head("/v1/validate", `Content-Length: ${Buffer.byteLength(ubl)}\r\nExpect: 100-continue`))
    await until("permission to send", () => small.received().startsWith("HTTP/1.1 100 "))
    small.socket.write(ubl)
    await until("a report", () => small.received().includes('"valid":true'))
    small.socket.destroy()
  })

  it("refuses a body without an end", async () => {
    const { socket, received } = server.raw(head("/v1/validate", "Transfer-Encoding: chunked"))
    sendForever(socket)
    await until("an answer", () => received().includes("too-large"))
    expect(received()).toMatch(/^HTTP\/1\.1 413 /)
    socket.destroy()
  })

  it("takes a body in single bytes", async () => {
    const { socket, received } = server.raw(head("/v1/validate", "Transfer-Encoding: chunked"))
    socket.write("1\r\na\r\n".repeat(500_000) + "0\r\n\r\n")
    await until("an answer", () => received().includes("not-an-invoice"))
    socket.destroy()
  })

  /** A PDF whose attachments, the first of them the invoice, unpack to this, or to so many spaces. */
  const pdfOf = async (...contents: Array<number | Buffer>) => {
    // Not deflateSync(): meanwhile this process would not notice that the server closes an idle connection, and use it.
    const files = (await Promise.all(contents.map((content) => promisify(deflate)(typeof content === "number" ? Buffer.alloc(content, 32) : content)))).map((data, i) => {
      const name = i ? `${i}.bin` : "factur-x.xml"
      const spec = `${2 * i + 3} 0 obj\n<< /Type /Filespec /F (${name}) /EF << /F ${2 * i + 4} 0 R >> >>\nendobj\n`
      return Buffer.concat([Buffer.from(`${spec}${2 * i + 4} 0 obj\n<< /Type /EmbeddedFile /Length ${data.length} /Filter /FlateDecode >>\nstream\n`), data, Buffer.from("\nendstream\nendobj\n")])
    })
    const names = contents.map((_, i) => `(${i}) ${2 * i + 3} 0 R`).join(" ")
    const catalog = `%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [${names}] >> >> >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n`
    return Buffer.concat([Buffer.from(catalog), ...files, Buffer.from("trailer\n<< /Root 1 0 R >>\n%%EOF")])
  }

  it("survives a PDF that unpacks to a gigabyte", async () => {
    const answer = await server.validate(await pdfOf(1000 * MB))
    expect(answer.status).toBe(422)
    expect((await answer.json()).error).toMatchObject({ code: "not-an-invoice", message: expect.stringContaining("too large") })
  })

  it("stops a PDF that beleglint would read, but that needs more memory than allowed", async () => {
    const answer = await server.validate(await pdfOf(95 * MB, 95 * MB))
    expect(answer.status).toBe(422)
    expect((await answer.json()).error).toMatchObject({ code: "limit-exceeded", message: expect.stringContaining("memory") })
  })

  it("does not count the memory of a file for the next requests", async () => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "1", BELEGLINT_WORKER_MEMORY_MB: "512" })
    const root = "CrossIndustryInvoice"
    const invoice = Buffer.concat([Buffer.from(`<${root} xmlns="urn:un:unece:uncefact:data:standard:${root}:100">`), Buffer.alloc(95 * MB, 32), Buffer.from(`</${root}>`)])
    const large = await pdfOf(invoice, 95 * MB)
    for (let i = 0; i < 8; i++) {
      const first = other.validate(large)
      await new Promise((r) => setTimeout(r, 30))
      expect(await Promise.all([1, 2, 3].map(async () => (await other.validate(ubl)).status))).toEqual([200, 200, 200])
      await (await first).arrayBuffer()
    }
    await other.stop()
  })

  it("survives XML and JSON that are deep or fill the memory", async () => {
    expect(await code(await server.validate("<a>".repeat(900_000)))).toEqual([422, "not-an-invoice"])
    expect(await code(await server.post("/v1/create", "[".repeat(900_000)))).toEqual([400, "bad-request"])
    expect(await code(await server.post("/v1/create", "[".repeat(3_000_000)))).toEqual([422, "limit-exceeded"])
    expect((await server.validate(`<a>${"<b/>".repeat(700_000)}</a>`)).status).toBe(422)
  })
})

describe("extreme invoices and PDFs", () => {
  /** What the answer says, without the files in it. */
  const post = async (path: string, body: string) => {
    const response = await server.post(path, body)
    const { error } = await response.json()
    return error ? { status: response.status, ...error } : { status: response.status }
  }
  const createPdf = (xml: string) => post("/v1/create-pdf?language=de", xml)
  /** Compressed page content, which can be far larger than the request. */
  const page = async (content: Buffer) => {
    const data = await promisify(deflate)(content)
    return embedRequest(pageOf("", "", [`<< /Filter /FlateDecode /Length ${data.length} >>\nstream\n${data.toString("latin1")}\nendstream`], "", "", "5 0 R"))
  }

  it("limits an answer that would be many times larger than the invoice", async () => {
    // Everything without a field is listed with its place, which takes up far more than these 8 bytes.
    expect(await post("/v1/read", ciiWith("<a>1</a>".repeat(300_000)))).toMatchObject({ status: 422, code: "limit-exceeded", message: expect.stringMatching(/larger than 15 MB|memory/) })
  })

  it("reads and draws many lines", async () => {
    const line = /<ram:IncludedSupplyChainTradeLineItem>.*?<\/ram:IncludedSupplyChainTradeLineItem>/s.exec(cii)![0]
    const many = cii.replace(line, () => line.repeat(1000))
    expect(await post("/v1/read", many)).toEqual({ status: 200 })
    expect(await createPdf(many)).toEqual({ status: 200 })
  })

  it("survives texts that fill thousands of pages", async () => {
    expect((await createPdf(ciiWith(note("W".repeat(2_700_000))))).status).toBe(200)
    expect(await createPdf(ciiWith(note("a\n".repeat(1_300_000))))).toMatchObject({ status: 422, code: expect.stringMatching(/^(limit-exceeded|unusable-input)$/) })
    expect(await createPdf(ciiWith("<a>1</a>".repeat(300_000)))).toMatchObject({ status: 422, code: expect.stringMatching(/^(limit-exceeded|unusable-input)$/) })
  })

  // Node 24 ended the whole process at the first of these, before new objects had a limit of their own.
  it("loses only the worker, however often one reaches the memory limit", async () => {
    for (const count of [20_000, 22_000, 20_000, 24_000]) {
      const lines = Array(count).fill(invoice.lines[0])
      expect(await post("/v1/create", JSON.stringify({ syntax: "cii", zugferd: { language: "de" }, invoice: { ...invoice, lines } })), `${count} lines`).toMatchObject({ status: 422, code: "limit-exceeded" })
    }
  })

  it("survives a page that unpacks to a gigabyte, or draws without an end", async () => {
    expect(await post("/v1/embed", await page(Buffer.alloc(1000 * MB, 32)))).toMatchObject({ status: 422, code: expect.stringMatching(/^(limit-exceeded|unusable-input)$/) })
    expect(await post("/v1/embed", await page(Buffer.alloc(90 * MB, "q Q ")))).toMatchObject({ status: 422, code: expect.stringMatching(/^(limit-exceeded|unusable-input)$/) })
  })

  it("embeds an invoice that it would not draw", async () => {
    const other = await start(enoughTime) // takes a larger request
    const xml = ciiWith(note("a".repeat(5_000_001)))
    expect(await (await other.post("/v1/create-pdf?language=de", xml)).json()).toMatchObject({ error: { code: "unusable-input", reason: "size" } })
    expect((await other.post("/v1/embed", embedRequest(pageOf("0 0 1 1 re f"), xml))).status).toBe(200)
    await other.stop()
  })

  it("survives a PDF that is deep or has very many objects", async () => {
    expect(await post("/v1/embed", embedRequest(nestedPages(20_000, "0 0 1 1 re f")))).toMatchObject({ status: 422, code: "unusable-input", reason: "size" })
    expect((await post("/v1/embed", embedRequest(pageOf("", "", ["[".repeat(2_000_000)])))).status).toBeLessThan(500)
    expect((await post("/v1/embed", embedRequest(pageOf("", "", Array(50_000).fill("<< /A 1 >>"))))).status).toBeLessThan(500)
  })
})

/** Status, error code and headers of the only answer in this text. */
const parse = (text: string) => {
  const [header, content, ...rest] = text.split("\r\n\r\n")
  expect(rest).toEqual([])
  expect(header).toMatch(/\r\ncontent-type: application\/json\r\n/i)
  expect(Number(/content-length: (\d+)/i.exec(header!)![1])).toBe(Buffer.byteLength(content!, "latin1"))
  return [Number(header!.slice(9, 12)), JSON.parse(content!).error.code]
}

describe("JSON with very many values", () => {
  const withLines = (lines: string) => `{"syntax":"cii","invoice":{"lines":[${lines}]}}`

  // Each of the first two, as the first request, ended the whole server on every version of Node.
  it.each([
    ["empty objects", `${"{},".repeat(3_000_000)}{}`],
    ["numbers", `${"1,".repeat(4_900_000)}1`],
    ["lists", `${"[],".repeat(3_000_000)}[]`],
    ["nested objects", `${'{"vat":{}},'.repeat(900_000)}{}`],
  ])("refuses %s before it reads them", async (_, lines) => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "1", BELEGLINT_WORKER_MEMORY_MB: "128" })
    for (const [path, body] of [["/v1/create", withLines(lines)], ["/v1/embed", `{"pdf":[${lines}]}`]] as const)
      expect(await (await other.post(path, body)).json(), path).toEqual({ error: { code: "limit-exceeded", message: "The request has more than 1,000,000 values." } })
    expect((await other.validate(ubl)).status).toBe(200)
    expect(other.printed()).not.toContain("fault")
    await other.stop()
  })

  it("lists only so many problems, and says how many more there are", async () => {
    const response = await server.post("/v1/create", withLines(`${"1,".repeat(499_999)}1`))
    const { error } = await response.json()
    expect([response.status, error.code, error.issues.length]).toEqual([422, "invalid-input", 10_000])
    // Every line, and what is missing in the invoice
    expect(error.omittedIssues).toBeGreaterThan(490_000)
    expect(error.message).toMatch(/\n {2}… and 49\d,\d{3} more$/)
  })

  it("lists only so many files that are not Base64", async () => {
    const response = await server.create({ syntax: "cii", invoice: { attachments: Array(10_001).fill({ content: "!" }) } })
    const { error } = await response.json()
    expect([response.status, error.code, error.issues.length, error.omittedIssues]).toEqual([422, "invalid-input", 10_000, 1])
  })

  it.each(["{}", "[]", "{ \n}", "1"])("counts %s once", async (value) => {
    // With the request, its syntax, the invoice and the list
    const request = (count: number) => withLines(Array(count).fill(value).join())
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "1", BELEGLINT_WORKER_MEMORY_MB: "512" })
    const code = async (count: number) => (await (await other.post("/v1/create", request(count))).json()).error.code
    expect(await code(1_000_000 - 4)).toBe("invalid-input")
    expect(await code(1_000_000 - 3)).toBe("limit-exceeded")
    await other.stop()
  })

  it("counts only values, not what is in texts", async () => {
    const request = { syntax: "cii", invoice: { ...invoice, notes: [`${"[{,".repeat(400_000)}\\`, '"'] } }
    expect((await server.create(request)).status).toBe(200)
  })
})

describe("malformed", () => {
  it("answers in JSON to what is not HTTP", async () => {
    for (const text of ["hello\r\n\r\n", "\x16\x03\x01\x02\x00\x01\x00\r\n\r\n", head("/v1/validate", "Content-Length: -5"), head("/v1/validate", "Content-Length: 5\r\nTransfer-Encoding: chunked"), `${head("/v1/validate", "Transfer-Encoding: chunked")}zz\r\n`, `${head("/v1/validate", "Transfer-Encoding: chunked")}1\r\na\r\nzz\r\n`])
      expect(parse(await server.raw(text).answer), text).toEqual([400, "bad-request"])
    expect(parse(await server.raw(`GET /health HTTP/1.1\r\nHost: x\r\nX: ${"a".repeat(100_000)}\r\n\r\n`).answer)).toEqual([431, "headers-too-large"])
    expect(parse(await server.raw("GET /health HTTP/1.1\r\nConnection: close\r\n\r\n").answer)).toEqual([400, "bad-request"]) // no Host
  })

  it("answers the requests before it first", async () => {
    const good = `${head("/v1/validate", `Content-Length: ${Buffer.byteLength(ubl)}`)}${ubl}`
    const answer = await server.raw(`${good}${good}hello\r\n\r\n`).answer
    expect(answer.match(/HTTP\/1\.1 \d+/g)).toEqual(["HTTP/1.1 200", "HTTP/1.1 200", "HTTP/1.1 400"])
  })

  it("gives a refused request no second answer", async () => {
    const refused = server.raw(`${head("/v1/nothing", "Transfer-Encoding: chunked")}1\r\na\r\n`)
    await until("an answer", () => refused.received().includes("not-found"))
    refused.socket.write("zz\r\n")
    expect(parse(await refused.answer)).toEqual([404, "not-found"])
  })

  it("ignores an expectation it does not know", async () => {
    const { answer } = server.raw(`${head("/v1/validate", `Content-Length: ${Buffer.byteLength(ubl)}\r\nExpect: miracles\r\nConnection: close`)}${ubl}`)
    expect(await answer).toMatch(/^HTTP\/1\.1 200 /)
  })
})

describe("confidential", () => {
  it("logs no part of a request, not even its address", async () => {
    await server.validate(`<Geheim-4711>`)
    await server.validate(ubl, "?ruleSet=Geheim-4711")
    await server.post("/v1/read", "<Geheim-4711>")
    await server.post("/v1/create-pdf?language=Geheim-4711", "<Geheim-4711>")
    await server.post("/v1/create-pdf?language=de", ciiWith(note("Geheim-4711 株式会社")))
    await server.post("/v1/embed", JSON.stringify({ pdf: "Geheim-4711", xml: "Geheim-4711" }))
    await server.post("/v1/embed", embedRequest(pageOf("BT /F 1 Tf (Geheim-4711) Tj ET", "/Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Geheim >> >>")))
    await server.create({ syntax: "ubl", invoice: { ...invoice, "Geheim-4711": 1, number: "Geheim-4711" } })
    await fetch(`${server.url}/Geheim-4711`)
    await until("the last request is logged", () => server.printed().includes('"method":"GET","status":404'))
    // Everything this file has made the server print. A fault would be a line of another kind.
    for (const line of server.printed().trim().split("\n").slice(1)) expect(line).toMatch(/^\{"time":"[^"]+","method":"[A-Z]+"(,"path":"[a-z0-9/.-]+")?(,"status":\d+)?,"bytes":\d+,"ms":\d+\}$/)
    expect(server.printed()).not.toMatch(/Geheim|Muster|RE-2026/)
  })
})
