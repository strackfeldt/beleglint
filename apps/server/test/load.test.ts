// Requests that take up time, connections or memory, and many at once.
import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { fileURLToPath } from "node:url"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { ciiWith, code, enoughTime, head, invoice, MB, note, sendForever, smallSizes, start, ubl, until, whole, wrongTotal, type Running } from "./helpers/server.ts"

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

/**
 * An invoice that takes far longer than any test here waits for it, but not much memory: one amount has more digits than
 * are calculated with, so every VAT group adds up every line again. (Many lines alone reach the memory limit first, which
 * is another end with the same code.)
 */
const slow = (() => {
  const many = (element: string) => new RegExp(`<${element}>.*?</${element}>`, "s").exec(ubl)![0].repeat(3000)
  const lines = many("cac:InvoiceLine").replace(/(<cbc:LineExtensionAmount[^>]*>)[^<]*/, `$1${"1".repeat(5001)}`)
  return ubl.replace("<cac:TaxSubtotal>", (start) => many("cac:TaxSubtotal") + start).replace("<cac:InvoiceLine>", (start) => lines + start)
})()
/** A PDF that takes several times as long as starting a worker, for a server with these settings. */
const slowPdf = ciiWith(note("lorem ipsum ".repeat(400_000)).repeat(4))
const forSlowPdf = { ...enoughTime, BELEGLINT_WORKERS: "1", BELEGLINT_MAX_BODY_MB: "30", BELEGLINT_WORKER_MEMORY_MB: "2048" }
const health = (other: Running) => fetch(`${other.url}/health`)

describe("time", () => {
  it("answers others while a request is processed", async () => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "1" })
    const { socket, received } = await other.begin("/v1/validate", slow)
    expect((await health(other)).status).toBe(200)
    expect(received()).toBe("")
    socket.destroy()
    await other.stop()
  })

  it("stops work that takes too long", async () => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "1", BELEGLINT_TIMEOUT_SECONDS: "2" })
    const answer = await other.validate(slow)
    expect(answer.status).toBe(422)
    expect((await answer.json()).error).toMatchObject({ code: "limit-exceeded", message: expect.stringContaining("longer than the allowed 2 seconds") })
    // That it ends exactly then is tested in pool.test.ts.
    // On a busy machine, starting the next worker and a small request can take longer than that, too.
    await until("it works again", async () => (await other.validate(ubl)).status === 200)
    await other.stop()
  })

  it("stops a PDF that takes too long", async () => {
    const other = await start({ ...forSlowPdf, BELEGLINT_TIMEOUT_SECONDS: "2" })
    const answer = await other.post("/v1/create-pdf?language=de", slowPdf)
    expect((await answer.json()).error).toMatchObject({ code: "limit-exceeded", message: expect.stringContaining("longer than the allowed 2 seconds") })
    await until("it works again", async () => (await other.validate(ubl)).status === 200)
    await other.stop()
  })

  describe("of clients", () => {
    let hasty: Running
    beforeAll(async () => {
      hasty = await start({ ...smallSizes, BELEGLINT_TRANSFER_SECONDS: "2" })
    })
    afterAll(() => hasty.stop())

    it("closes connections that send too slowly", async () => {
      const all = [
        hasty.raw(""), // nothing at all
        hasty.raw("POST /v1/validate HTTP/1.1\r\nHost: x\r\nX-Slow: "), // headers without an end
        hasty.raw(`${head("/v1/validate", "Content-Length: 1000")}<Inv`), // a body that stops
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

    it("closes a connection that never stops sending, although it has its answer", async () => {
      const { socket, answer } = hasty.raw(head("/v1/nothing", "Transfer-Encoding: chunked"))
      sendForever(socket)
      const answers = (await answer).match(/HTTP\/1\.1 \d+/g)
      expect(answers).toEqual(["HTTP/1.1 404"])
    })

    it("answers a body that stops after a complete request on the same connection", async () => {
      const { answer } = hasty.raw(`${whole("/v1/validate", ubl)}${head("/v1/validate", "Content-Length: 5")}ab`)
      expect((await answer).match(/HTTP\/1\.1 \d+/g)).toEqual(["HTTP/1.1 200", "HTTP/1.1 408"])
    })

    it("closes a connection that does not read its answer", async () => {
      // Many answers on one connection, until the buffers on the way are full
      const { socket, answer } = hasty.raw("")
      socket.pause()
      const before = hasty.printed().length
      for (let i = 0; i < 1500; i++) socket.write("GET /openapi.json HTTP/1.1\r\nHost: x\r\n\r\n")
      // The description exists once, however often it is asked for: it must not use up the memory for others.
      await until("the first answers are sent", () => /"path":"\/openapi\.json","status":200/.test(hasty.printed().slice(before)))
      expect((await hasty.validate(ubl)).status).toBe(200)
      await until("the server gives up", () => /"path":"\/openapi\.json","bytes"/.test(hasty.printed().slice(before)))
      socket.destroy()
      await answer
    })
  })

  it("ends headers that take too long after the time that the description names", async () => {
    const other = await start() // the defaults, where headers have less time than the whole request
    const description = await (await fetch(`${other.url}/openapi.json`)).json()
    const seconds = Number(/headers took longer than (\d+) seconds/.exec(description.paths["/v1/validate"].post.responses["408"].description)![1])
    const started = Date.now()
    expect(await other.raw("POST /v1/validate HTTP/1.1\r\nHost: x\r\nX-Slow: ").answer).toMatch(/^HTTP\/1\.1 408 /)
    const took = (Date.now() - started) / 1000
    expect(took).toBeGreaterThanOrEqual(seconds)
    expect(took).toBeLessThan(seconds * 3) // the whole request has six times as long
    await other.stop()
  })
})

describe("clients that leave while their request is processed", () => {
  it.each([
    ["an invoice", "/v1/validate", slow],
    ["a PDF", "/v1/create-pdf?language=de", slowPdf],
  ])("does not finish %s for them, and says that no worker is ready until there is a new one", async (_, path, body) => {
    const other = await start(forSlowPdf)
    const { socket } = await other.begin(path, body)
    expect((await health(other)).status).toBe(200)
    socket.destroy()
    // Only a worker that is replaced makes the server say so, and neither time nor memory can be the reason here.
    const busy = await until("the worker is stopped", async () => {
      const response = await health(other)
      return !response.ok && response
    })
    expect(await code(busy)).toEqual([503, "busy"])
    expect((await other.validate(ubl)).status).toBe(200)
    expect((await health(other)).status).toBe(200)
    await other.stop()
  })

  it("keeps working however often that happens", async () => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "2" })
    const small = JSON.stringify({ syntax: "ubl", invoice })
    let done = false
    const leaving = (async () => {
      for (let i = 0; i < 60; i++) {
        const { socket } = i % 10 ? other.raw(whole("/v1/create", small)) : await other.begin("/v1/validate", slow)
        await new Promise((r) => setTimeout(r, 20))
        socket.destroy()
      }
      done = true
    })()
    const answers = []
    while (!done || answers.length < 40) answers.push((await other.validate(ubl)).status)
    await leaving
    expect(new Set(answers)).toEqual(new Set([200]))
    expect(other.printed()).not.toContain("fault")
    await other.stop()
  })
})

describe("the health check of the container", () => {
  /** Runs it against a server that says these things, the last one from then on. */
  const check = async (...statuses: number[]) => {
    const asked: number[] = []
    const other = createServer((request, response) => {
      expect.soft(request.url).toBe("/health")
      response.writeHead(statuses[Math.min(asked.length, statuses.length - 1)]!).end()
      asked.push(performance.now())
    }).listen(0, "127.0.0.1")
    await once(other, "listening")
    const child = spawn(process.execPath, [fileURLToPath(new URL("../src/health.ts", import.meta.url))], { env: { ...process.env, BELEGLINT_PORT: String((other.address() as AddressInfo).port) } })
    const [exit] = await once(child, "exit")
    const ended = performance.now()
    other.close()
    return { exit, asked, ended }
  }

  it("waits for a worker that is being replaced", async () => {
    expect(await check(503, 503, 200)).toMatchObject({ exit: 0, asked: { length: 3 } })
  })

  it("gives up in the time it has", async () => {
    const { exit, asked, ended } = await check(503)
    expect(exit).toBe(1)
    // From the first question on, which leaves out how long a busy machine takes to start the process.
    expect(ended - asked[0]!).toBeLessThan(5000)
  })
})

describe("the process of a worker", () => {
  const workersOf = (pid: number) => spawnSync("ps", ["-o", "pid=", "--ppid", String(pid)], { encoding: "utf8" }).stdout.trim().split(/\s+/).filter(Boolean).map(Number)
  const isRunning = (pid: number) => {
    try {
      // One that has ended stays as "Z" until its parent, or whoever took its place, asks for it.
      return !/^State:\s+[ZX]/m.test(readFileSync(`/proc/${pid}/status`, "utf8"))
    } catch {
      return false
    }
  }

  // What V8 does if memory runs out in the wrong place, and what the system does at the limit of a container.
  it.skipIf(process.platform !== "linux").each(["SIGABRT", "SIGKILL"] as const)("takes only its own request with it when it ends with %s", async (signal) => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "2" })
    const before = await until("both workers", () => {
      const pids = workersOf(other.child.pid!)
      return pids.length === 2 && pids
    })
    const { socket, received } = await other.begin("/v1/validate", slow)
    // One of them has the request.
    for (const pid of before) {
      process.kill(pid, signal)
      await until("another worker", () => workersOf(other.child.pid!).filter((p) => p !== pid).length === 2)
      expect((await other.validate(ubl)).status).toBe(200)
    }
    await until("the answer", () => received().includes("}}"))
    expect(received()).toMatch(/^HTTP\/1\.1 422 [^]*"code":"limit-exceeded"/)
    socket.destroy()
    expect(workersOf(other.child.pid!).filter((pid) => before.includes(pid))).toEqual([])
    await other.stop()
  })

  it.skipIf(process.platform !== "linux")("ends with the server, however that ends", async () => {
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      const other = await start({ BELEGLINT_WORKERS: "2" })
      const workers = workersOf(other.child.pid!)
      expect(workers).toHaveLength(2)
      other.child.kill(signal)
      await until("all have ended", () => !workers.some(isRunning))
    }
  })
})

describe("many at once", () => {
  it("queues a burst", async () => {
    const answers = await Promise.all(Array.from({ length: 100 }, () => server.validate(wrongTotal)))
    expect(new Set(answers.map((a) => a.status))).toEqual(new Set([200]))
  })

  it("creates many PDFs at once, each with its own invoice", async () => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "2" })
    const numbers = Array.from({ length: 30 }, (_, i) => `NR-${1000 + i}`)
    const answers = await Promise.all(
      numbers.map(async (number) => {
        const { zugferd } = await (await other.create({ syntax: "cii", zugferd: { language: "de" }, invoice: { ...invoice, number } })).json()
        return (await (await other.post("/v1/read", new Uint8Array(Buffer.from(zugferd.pdf, "base64")))).json()).invoice.number
      }),
    )
    expect(answers).toEqual(numbers)
    await other.stop()
  })

  it("limits what unread answers hold in memory", async () => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "1" })
    // Four requests that are all received before the first is answered, each with an answer of more than 40 MB.
    const { socket } = await other.begin("/v1/validate", slow)
    const many = whole("/v1/read", ciiWith("<a>1</a>".repeat(420_000)))
    const unread: Array<ReturnType<Running["raw"]>> = []
    for (let i = 0; i < 4; i++) {
      const client = other.raw("")
      client.socket.once("data", () => client.socket.pause())
      await other.send(client.socket, many)
      unread.push(client)
    }
    socket.destroy()
    await until("all are answered", () => unread.every((c) => c.received()))
    expect(unread.map((c) => c.received().slice(9, 12))).toEqual(["200", "200", "503", "503"])
    // The others are still served: there is room for their requests, large ones too, and for small answers.
    for (let i = 0; i < 3; i++) expect((await other.validate(ubl)).status).toBe(200)
    expect(await code(await other.validate("a".repeat(10 * MB)))).toEqual([422, "not-an-invoice"])
    for (const { socket } of unread) socket.destroy()
    await until("there is room again", async () => {
      const answer = await other.post("/v1/read", ciiWith("<a>1</a>".repeat(420_000)))
      await answer.arrayBuffer()
      return answer.status === 200
    })
    await other.stop()
  })

  it("turns requests away when the queue is full, and recovers", async () => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "1" })
    const { socket } = await other.begin("/v1/validate", slow)
    let turnedAway = 0
    const all = Promise.all(
      Array.from({ length: 300 }, async () => {
        const answer = await other.validate(ubl)
        if (answer.status === 503) turnedAway++
        return answer
      }),
    )
    await until("250 wait and the others are turned away", () => turnedAway === 50)
    socket.destroy()
    const answers = await all
    const busy = answers.filter((a) => a.status === 503)
    expect(busy).toHaveLength(50)
    expect(busy[0]!.headers.get("retry-after")).toBe("1")
    expect(await code(busy[0]!)).toEqual([503, "busy"])
    expect(answers.filter((a) => a.status === 200)).toHaveLength(250)
    await other.stop()
  })

  it("limits what unfinished requests hold in memory", async () => {
    const other = await start(smallSizes)
    const part = `${head("/v1/validate", `Content-Length: ${3 * MB}`)}${"a".repeat(3 * MB - 10)}`
    const all = Array.from({ length: 20 }, () => other.raw(part))
    await until("one is turned away", () => all.some((c) => c.received().startsWith("HTTP/1.1 503 ")))
    for (const { socket } of all) socket.destroy()
    // The next request may still meet some of them.
    await until("there is room again", async () => (await other.validate(ubl)).status === 200)
    await other.stop()
  })

  it("forgets clients that leave", async () => {
    for (let i = 0; i < 20; i++) {
      const before = server.printed().length
      const { socket } = server.raw(head("/v1/validate", `Content-Length: ${3 * MB}`))
      await new Promise((sent) => socket.write("a".repeat(2 * MB), sent))
      socket.destroy()
      await until("the server has read it and noticed", () => new RegExp(`"path":"/v1/validate"(,"status":400)?,"bytes":${2 * MB},`).test(server.printed().slice(before)))
    }
    // Were their bodies still counted, nothing would be left for this one.
    expect((await server.validate("a".repeat(3 * MB))).status).toBe(422)
  })
})

describe("stopping", () => {
  const lines = (count: number) => JSON.stringify({ syntax: "ubl", invoice: { ...invoice, lines: Array(count).fill(invoice.lines[0]) } })
  const answersIn = (text: string) => text.match(/HTTP\/1\.1 200 /g)?.length ?? 0
  /** The client would keep its connection open for more requests, for 5 seconds. That must not hold up the end. */
  const endsAfter = async (last: () => boolean, exit: Promise<unknown>) => {
    await until("the last answer", last)
    const answered = Date.now()
    expect(await exit).toEqual([0, null])
    expect(Date.now() - answered).toBeLessThan(5000)
  }

  it("finishes what it has started", async () => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "1" })
    const { received } = await other.begin("/v1/create", lines(3000))
    await endsAfter(() => answersIn(received()) === 1, other.stop())
  })

  it("answers every request that was sent on one connection", async () => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "1" })
    const { socket, received } = await other.begin("/v1/create", lines(3000))
    await other.send(socket, whole("/v1/create", lines(3000)).repeat(2))
    await endsAfter(() => answersIn(received()) === 3, other.stop())
  })

  it("cuts off no answer that a client is still reading, whatever others do", async () => {
    const other = await start({ ...enoughTime, BELEGLINT_WORKERS: "1" })
    // The answer is larger than what the system buffers between server and client.
    const attachments = [{ id: "A", filename: "a.bin", mimeType: "application/pdf", content: Buffer.alloc(7_000_000, 7).toString("base64") }]
    const { socket, answer } = other.raw(whole("/v1/create", JSON.stringify({ syntax: "ubl", invoice: { ...invoice, attachments } })))
    await new Promise((begun) => socket.once("data", begun))
    socket.pause()
    const last = await other.begin("/v1/create", lines(3000))
    const exit = other.stop()
    expect(await last.answer).toMatch(/^HTTP\/1\.1 200 /)
    await new Promise((r) => setTimeout(r, 200))
    socket.resume()
    const [header, content] = (await answer).split("\r\n\r\n")
    expect(content!.length).toBe(Number(/content-length: (\d+)/i.exec(header!)![1]))
    expect(await exit).toEqual([0, null])
  })
})
