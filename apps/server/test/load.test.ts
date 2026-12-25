// Requests that take up time, connections or memory, and many at once.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { code, head, invoice, MB, smallLimits, start, ubl, until, wrongTotal, type Running } from "./helpers/server.ts"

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

/** Takes far longer than the two seconds allowed: the time grows with the square of the lines. */
const slow = JSON.stringify({ syntax: "ubl", invoice: { ...invoice, lines: Array(25_000).fill(invoice.lines[0]) } })

describe("time", () => {
  it("stops work that takes too long, and answers others meanwhile", async () => {
    const started = Date.now()
    const answer = server.post("/v1/create", slow)
    await new Promise((r) => setTimeout(r, 500))
    const health = Date.now()
    expect((await fetch(`${server.url}/health`)).status).toBe(200)
    expect(Date.now() - health).toBeLessThan(500)
    expect(await code(await answer)).toEqual([422, "limit-exceeded"])
    expect(Date.now() - started).toBeLessThan(6000)
  })

  it("closes connections that send too slowly", async () => {
    const all = [
      server.raw(""), // nothing at all
      server.raw("POST /v1/validate HTTP/1.1\r\nHost: x\r\nX-Slow: "), // headers without an end
      server.raw(`${head("/v1/validate", "Content-Length: 1000")}<Inv`), // a body that stops
    ]
    const trickle = setInterval(() => all[1]!.socket.write("a"), 100)
    const answers = await Promise.all(all.map((c) => c.answer))
    clearInterval(trickle)
    for (const answer of answers) expect(answer).toMatch(/^(HTTP\/1\.1 408 |$)/)
  })

  it("closes a connection that does not read its answer", async () => {
    // Many answers on one connection, until the buffers on the way are full
    const { socket, answer } = server.raw("")
    socket.pause()
    const before = server.printed().length
    for (let i = 0; i < 1500; i++) socket.write("GET /openapi.json HTTP/1.1\r\nHost: x\r\n\r\n")
    // The description exists once, however often it is asked for: it must not use up the memory for others.
    await new Promise((r) => setTimeout(r, 500))
    expect((await server.validate(ubl)).status).toBe(200)
    await until("the server gives up", () => /"path":"\/openapi\.json","bytes"/.test(server.printed().slice(before)))
    socket.destroy()
    await answer
  })
})

describe("many at once", () => {
  it("queues a burst", async () => {
    const answers = await Promise.all(Array.from({ length: 100 }, () => server.validate(wrongTotal)))
    expect(new Set(answers.map((a) => a.status))).toEqual(new Set([200]))
  })

  it("turns requests away when the queue is full, and recovers", async () => {
    const first = server.post("/v1/create", slow)
    await new Promise((r) => setTimeout(r, 300))
    const answers = await Promise.all(Array.from({ length: 300 }, () => server.validate(ubl)))
    const busy = answers.filter((a) => a.status === 503)
    expect(busy.length).toBeGreaterThanOrEqual(50)
    expect(busy[0]!.headers.get("retry-after")).toBe("1")
    expect(await code(busy[0]!)).toEqual([503, "busy"])
    expect(answers.every((a) => a.status === 200 || a.status === 503)).toBe(true)
    await first
  })

  it("limits what unfinished requests hold in memory", async () => {
    const part = `${head("/v1/validate", `Content-Length: ${3 * MB}`)}${"a".repeat(3 * MB - 10)}`
    const all = Array.from({ length: 20 }, () => server.raw(part))
    const answers = await Promise.all(all.map((c) => c.answer))
    expect(answers.filter((a) => a.startsWith("HTTP/1.1 503 ")).length).toBeGreaterThan(0)
  })

  it("forgets clients that leave", async () => {
    for (let i = 0; i < 20; i++) {
      const { socket } = server.raw(`${head("/v1/validate", `Content-Length: ${3 * MB}`)}${"a".repeat(2 * MB)}`)
      await new Promise((r) => setTimeout(r, 20))
      socket.destroy()
    }
    // Were their bodies still counted, nothing would be left for this one.
    expect((await server.validate("a".repeat(3 * MB))).status).toBe(422)
  })
})

describe("stopping", () => {
  const create = (change: object) => {
    const request = JSON.stringify({ syntax: "ubl", invoice: { ...invoice, ...change } })
    return `${head("/v1/create", `Content-Length: ${Buffer.byteLength(request)}`)}${request}`
  }

  it("finishes what it has started", async () => {
    const other = await start({ BELEGLINT_WORKERS: "1" })
    const answer = other.create({ syntax: "ubl", invoice: { ...invoice, lines: Array(3000).fill(invoice.lines[0]) } })
    await new Promise((r) => setTimeout(r, 100))
    const exit = other.stop()
    expect((await answer).status).toBe(200)
    // The client would keep the connection open for more requests; that must not hold up the end.
    const answered = Date.now()
    expect(await exit).toEqual([0, null])
    expect(Date.now() - answered).toBeLessThan(2000)
  })

  it("answers every request that was sent on one connection", async () => {
    const other = await start({ BELEGLINT_WORKERS: "1" })
    const { answer } = other.raw(create({ lines: Array(3000).fill(invoice.lines[0]) }).repeat(3))
    await new Promise((r) => setTimeout(r, 200))
    const stopped = Date.now()
    expect(await other.stop()).toEqual([0, null])
    expect(Date.now() - stopped).toBeLessThan(5000)
    expect((await answer).match(/HTTP\/1\.1 200 /g)).toHaveLength(3)
  })

  it("cuts off no answer that a client is still reading, whatever others do", async () => {
    const other = await start({ BELEGLINT_WORKERS: "1" })
    // The answer is larger than what the system buffers between server and client.
    const { socket, answer } = other.raw(create({ attachments: [{ id: "A", filename: "a.bin", mimeType: "application/pdf", content: Buffer.alloc(7_000_000, 7).toString("base64") }] }))
    await new Promise((begun) => socket.once("data", begun))
    socket.pause()
    const last = other.raw(create({ lines: Array(3000).fill(invoice.lines[0]) }))
    await new Promise((r) => setTimeout(r, 100))
    const exit = other.stop()
    expect(await last.answer).toMatch(/^HTTP\/1\.1 200 /)
    await new Promise((r) => setTimeout(r, 200))
    socket.resume()
    const [header, content] = (await answer).split("\r\n\r\n")
    expect(content!.length).toBe(Number(/content-length: (\d+)/i.exec(header!)![1]))
    expect(await exit).toEqual([0, null])
  })
})
