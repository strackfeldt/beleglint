// Requests that are too large, broken, or meant to get an invoice into the logs.
import { deflateSync } from "node:zlib"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { code, head, invoice, MB, smallLimits, start, ubl, until, type Running } from "./helpers/server.ts"

let server: Running
beforeAll(async () => {
  server = await start(smallLimits)
})
afterAll(() => server.stop())

/** After every test, whatever it did. The first request may have to wait for a new worker. */
afterEach(async () => {
  expect(server.child.exitCode).toBe(null)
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

  it("ends a body without an end", async () => {
    const { socket, answer } = server.raw(head("/v1/validate", "Transfer-Encoding: chunked"))
    const chunk = `10000\r\n${"a".repeat(65536)}\r\n`
    const send = () => {
      while (!socket.destroyed && socket.write(chunk));
      if (!socket.destroyed) socket.once("drain", send)
    }
    send()
    expect(await answer).toMatch(/^HTTP\/1\.1 413 /)
  })

  it("takes a body in single bytes", async () => {
    const { socket, received } = server.raw(head("/v1/validate", "Transfer-Encoding: chunked"))
    socket.write("1\r\na\r\n".repeat(500_000) + "0\r\n\r\n")
    await until("an answer", () => received().includes("not-an-invoice"))
    socket.destroy()
  })

  it("survives a PDF that unpacks to a gigabyte", async () => {
    const data = deflateSync(Buffer.alloc(1000 * MB, 32))
    const pdf = Buffer.concat([
      Buffer.from(
        `%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Names << /EmbeddedFiles << /Names [(factur-x.xml) 2 0 R] >> >> >>\nendobj\n2 0 obj\n<< /Type /Filespec /F (factur-x.xml) /EF << /F 3 0 R >> >>\nendobj\n3 0 obj\n<< /Type /EmbeddedFile /Length ${data.length} /Filter /FlateDecode >>\nstream\n`,
      ),
      data,
      Buffer.from("\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF"),
    ])
    expect(await code(await server.validate(pdf))).toEqual([422, "limit-exceeded"])
  })

  it("survives XML and JSON that are deep or fill the memory", async () => {
    expect(await code(await server.validate("<a>".repeat(900_000)))).toEqual([422, "not-an-invoice"])
    expect(await code(await server.post("/v1/create", "[".repeat(3_000_000)))).toEqual([400, "bad-request"])
    expect((await server.validate(`<a>${"<b/>".repeat(700_000)}</a>`)).status).toBe(422)
  })
})

describe("malformed", () => {
  it("answers 400 to what is not HTTP", async () => {
    for (const text of ["hello\r\n\r\n", "\x16\x03\x01\x02\x00\x01\x00\r\n\r\n", head("/v1/validate", "Content-Length: -5"), head("/v1/validate", "Content-Length: 5\r\nTransfer-Encoding: chunked"), `${head("/v1/validate", "Transfer-Encoding: chunked")}zz\r\n`])
      expect(await server.raw(text).answer).toMatch(/^HTTP\/1\.1 400 /)
    expect(await server.raw(`GET /health HTTP/1.1\r\nHost: x\r\nX: ${"a".repeat(100_000)}\r\n\r\n`).answer).toMatch(/^HTTP\/1\.1 431 /)
  })
})

describe("confidential", () => {
  it("logs no part of a request, not even its address", async () => {
    await server.validate(`<Geheim-4711>`)
    await server.validate(ubl, "?ruleSet=Geheim-4711")
    await server.create({ syntax: "ubl", invoice: { ...invoice, "Geheim-4711": 1, number: "Geheim-4711" } })
    await fetch(`${server.url}/Geheim-4711`)
    await until("the last request is logged", () => server.printed().includes('"method":"GET","status":404'))
    // Everything this file has made the server print. A fault would be a line of another kind.
    for (const line of server.printed().trim().split("\n").slice(1)) expect(line).toMatch(/^\{"time":"[^"]+","method":"[A-Z]+"(,"path":"[a-z0-9/.]+")?(,"status":\d+)?,"bytes":\d+,"ms":\d+\}$/)
    expect(server.printed()).not.toMatch(/Geheim|Muster|RE-2026/)
  })
})
