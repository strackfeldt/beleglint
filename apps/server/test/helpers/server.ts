// Starts the server as users do, in a process of its own, on a free port.
import { spawn } from "node:child_process"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { connect } from "node:net"
import { fileURLToPath } from "node:url"

const main = fileURLToPath(new URL("../../src/main.ts", import.meta.url))

export const fixture = (name: string) => readFileSync(new URL(`../../../../packages/core/test/fixtures/${name}`, import.meta.url), "utf8")
export const ubl = fixture("en16931.ubl.xml")
export const wrongTotal = ubl.replace(/(<cbc:PayableAmount currencyID="EUR">)[^<]*/, "$19999.99")

export const launch = (env: Record<string, string> = {}) => {
  const child = spawn(process.execPath, ["--conditions=source", main], { env: { ...process.env, BELEGLINT_PORT: "0", ...env }, stdio: ["ignore", "pipe", "pipe"] })
  const process_ = { child, output: "", exit: once(child, "exit") as Promise<[number | null, string | null]> }
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => (process_.output += text))
  return process_
}

export const until = async <T>(what: string, get: () => T | undefined | false | Promise<T | undefined | false>, ms = 15_000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) {
    const value = await get()
    if (value) return value
  }
  throw new Error(`waited in vain: ${what}`)
}

export const start = async (env: Record<string, string> = {}) => {
  const running = launch(env)
  const url = await until("the server listens", () => /"listening":"([^"]+)"/.exec(running.output)?.[1])
  await until("the rules are compiled", async () => (await fetch(`${url}/health`)).ok)
  const post = (path: string, body: BodyInit, init: RequestInit = {}) => fetch(url + path, { method: "POST", body, ...init })
  return {
    ...running,
    url,
    /** Everything printed so far. */
    printed: () => running.output,
    post,
    validate: (body: BodyInit, query = "") => post(`/v1/validate${query}`, body),
    create: (request: unknown) => post("/v1/create", JSON.stringify(request)),
    /** A connection without an HTTP client, to send what a client would not. `answer` is everything received once the server closes it. */
    raw: (head: string) => {
      const socket = connect(Number(new URL(url).port), "127.0.0.1")
      let received = ""
      socket.setEncoding("latin1").on("data", (text) => (received += text))
      socket.on("error", () => {}) // the server may reset it
      socket.write(head)
      return { socket, received: () => received, answer: new Promise<string>((done) => socket.once("close", () => done(received))) }
    },
    stop: async () => {
      running.child.kill()
      return running.exit
    },
  }
}
export type Running = Awaited<ReturnType<typeof start>>

/** Limits small enough to reach in a test. */
export const smallLimits = { BELEGLINT_WORKERS: "1", BELEGLINT_MAX_BODY_MB: "3", BELEGLINT_TIMEOUT_SECONDS: "2", BELEGLINT_TRANSFER_SECONDS: "2", BELEGLINT_WORKER_MEMORY_MB: "256" }
export const MB = 1024 * 1024
export const code = async (response: Response) => [response.status, (await response.json()).error?.code]
export const head = (path: string, headers: string) => `POST ${path} HTTP/1.1\r\nHost: x\r\n${headers}\r\n\r\n`

/** Take the values from here: a test that finds them in the logs fails. */
export const invoice = {
  number: "RE-2026-0042",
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
  buyer: { name: "Beispiel AG", address: { postalCode: "20095", city: "Hamburg", country: "DE" }, electronicAddress: { scheme: "EM", value: "einkauf@example.com" } },
  delivery: { date: "2026-12-18" },
  payment: { method: "transfer", iban: "DE02120300000000202051" },
  lines: [{ name: "Beratung", quantity: 12, unit: "HUR", unitPrice: "95.00", vat: { category: "S", rate: 19 } }],
}
