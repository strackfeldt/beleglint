// Requests that take up time, connections or memory, and many at once.
import { spawn } from "node:child_process"
import { once } from "node:events"
import { fileURLToPath } from "node:url"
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

/** The time grows with the square of the lines. */
const withLines = (count: number) => JSON.stringify({ syntax: "ubl", invoice: { ...invoice, lines: Array(count).fill(invoice.lines[0]) } })
/** Takes far longer than the two seconds allowed. */
const slow = withLines(25_000)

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
    for (const answer of answers) {
      expect(answer).toMatch(/^HTTP\/1\.1 408 /)
      expect(answer.match(/HTTP\/1\.1/g)).toHaveLength(1)
      expect(JSON.parse(answer.split("\r\n\r\n")[1]!).error.code).toBe("request-timeout")
    }
  })

  it("ends headers that take too long after the time that the description names", async () => {
    const other = await start() // the defaults, where headers have less time than the whole request
    const description = await (await fetch(`${other.url}/openapi.json`)).json()
    const seconds = Number(/headers took longer than (\d+) seconds/.exec(description.paths["/v1/validate"].post.responses["408"].description)![1])
    const started = Date.now()
    expect(await other.raw("POST /v1/validate HTTP/1.1\r\nHost: x\r\nX-Slow: ").answer).toMatch(/^HTTP\/1\.1 408 /)
    const took = (Date.now() - started) / 1000
    expect(took).toBeGreaterThanOrEqual(seconds)
    expect(took).toBeLessThan(seconds + 3)
    await other.stop()
  })

  it("answers a body that stops after a complete request on the same connection", async () => {
    const good = `${head("/v1/validate", `Content-Length: ${Buffer.byteLength(ubl)}`)}${ubl}`
    const { answer } = server.raw(`${good}${head("/v1/validate", "Content-Length: 5")}ab`)
    expect((await answer).match(/HTTP\/1\.1 \d+/g)).toEqual(["HTTP/1.1 200", "HTTP/1.1 408"])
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

describe("clients that leave while their request is processed", () => {
  const leave = async (other: Running, request: string, ms: number) => {
    const { socket } = other.raw(`${head("/v1/create", `Content-Length: ${Buffer.byteLength(request)}`)}${request}`)
    await new Promise((r) => setTimeout(r, ms))
    socket.destroy()
  }

  it("does not finish work for them", async () => {
    const other = await start({ BELEGLINT_WORKERS: "1", BELEGLINT_TIMEOUT_SECONDS: "60" })
    await leave(other, withLines(60_000), 1000)
    const left = Date.now()
    expect((await other.validate(ubl)).status).toBe(200)
    expect(Date.now() - left).toBeLessThan(10_000) // the work alone takes far longer
    await other.stop()
  })

  it("keeps working however often that happens", async () => {
    const other = await start({ BELEGLINT_WORKERS: "2" })
    const small = JSON.stringify({ syntax: "ubl", invoice })
    let done = false
    const leaving = (async () => {
      for (let i = 0; !done; i++) await leave(other, i % 10 ? small : slow, 20)
    })()
    const answers = []
    for (let i = 0; i < 40; i++) answers.push((await other.validate(ubl)).status)
    done = true
    await leaving
    expect(new Set(answers)).toEqual(new Set([200]))
    expect(other.printed()).not.toContain("fault")
    await other.stop()
  })
})

describe("health", () => {
  it("says no while no worker is ready, which the check of the container waits for", async () => {
    const before = server.printed().length
    const answer = server.post("/v1/create", slow)
    await until("the answer that the worker was stopped for", () => /"status":422/.test(server.printed().slice(before)))
    const health = await fetch(`${server.url}/health`)
    expect(await code(health)).toEqual([503, "busy"])
    const check = spawn(process.execPath, [fileURLToPath(new URL("../src/health.ts", import.meta.url))], { env: { ...process.env, BELEGLINT_PORT: new URL(server.url).port } })
    expect((await once(check, "exit"))[0]).toBe(0)
    expect((await fetch(`${server.url}/health`)).status).toBe(200)
    await answer
  })

  it("the check of the container gives up in the time it has", async () => {
    const started = Date.now()
    const check = spawn(process.execPath, [fileURLToPath(new URL("../src/health.ts", import.meta.url))], { env: { ...process.env, BELEGLINT_PORT: "1" } })
    expect((await once(check, "exit"))[0]).toBe(1)
    expect(Date.now() - started).toBeLessThan(5000)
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
