// The HTTP side: routes, limits and logging. Runs in the main thread and never looks into an invoice.
import { createServer, STATUS_CODES, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { Server as NetServer, type Socket } from "node:net"
import type { CustomRuleSet } from "beleglint"
import type { Config } from "./config.ts"
import { ApiError } from "./errors.ts"
import { describe, maxConnections } from "./openapi.ts"
import { createPool, type Answer } from "./pool.ts"

/** Everything that is logged about a request. No URL: clients may put invoice numbers there. */
export interface LogEntry {
  readonly time: string
  readonly method: string
  /** Only if the API has it. */
  readonly path?: string
  /** Missing if the connection ended before the answer was sent. */
  readonly status?: number
  readonly bytes: number
  readonly ms: number
}

export interface Hooks {
  readonly onRequest: (entry: LogEntry) => void
  readonly onFault: (trace: string) => void
}

const encoder = new TextEncoder()
/** Bytes of an answer. Even a report with a thousand findings has less. */
const SMALL = 1024 * 1024
const json = (status: number, value: unknown): Answer => ({ status, body: encoder.encode(JSON.stringify(value)) })

/** What is known about an open connection. */
interface Connection {
  /** Requests whose answer has not been sent completely. */
  unanswered: number
  /** The latest request. */
  request?: IncomingMessage
  /** Refuses the latest request while its body is being read. */
  refuse?: ((error: ApiError) => void) | undefined
  /** Nothing more can be read: closed after the answers that are due, with this one at the end. */
  last?: string
}

/** What Node reports about a connection instead of a request. */
const connectionError = ({ code }: NodeJS.ErrnoException): ApiError => {
  if (code === "ERR_HTTP_REQUEST_TIMEOUT") return new ApiError("request-timeout", "Sending the request took too long.")
  if (code === "HPE_HEADER_OVERFLOW") return new ApiError("headers-too-large", "The address and headers of the request are too large.")
  return new ApiError("bad-request", "This is not a correct HTTP request.")
}
const headersOf = (body: Uint8Array) => ({ "content-type": "application/json", "content-length": body.length, "cache-control": "no-store", "x-content-type-options": "nosniff" })
/** An answer without a request that Node could answer. */
const rawAnswer = (error: ApiError): string => {
  const { status, body } = json(error.status, error.body)
  const headers = Object.entries({ ...headersOf(body), connection: "close" }).map(([name, value]) => `${name}: ${value}\r\n`)
  return `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\n${headers.join("")}\r\n${new TextDecoder().decode(body)}`
}

export const startServer = async (config: Config, customRuleSets: ReadonlyArray<CustomRuleSet>, { onRequest, onFault }: Hooks): Promise<{ readonly server: Server; readonly close: () => Promise<void> }> => {
  const { maxBody, transferMs, headersMs, workers } = config
  const pool = createPool({ ...config, customRuleSets, maxWaiting: 250, onFault })
  const openapi = describe(config)
  const paths: Readonly<Record<string, object>> = openapi.paths
  /** `POST` operations run in a worker, the others are answered here. */
  const methodsOf = (path: string) => ("post" in paths[path]! ? ["POST"] : ["GET", "HEAD"])
  const takesJson = (path: string) => "application/json" in (paths[path] as { post: { requestBody: { content: object } } }).post.requestBody.content
  const description = json(200, openapi)
  const connections = new Map<Socket, Connection>()

  // Bytes held at the moment, for all clients together. Requests and answers are counted apart, and small answers
  // have room of their own: clients that do not read large ones must not keep the others from being served.
  let received = 0
  let unsent = 0
  const maxReceived = maxBody * (workers + 4)
  const maxUnsent = (size: number) => (size > SMALL ? 2 : 3) * maxReceived

  /**
   * Read the body into one growing buffer: a client that sends single bytes must not cost an object
   * for each. After a refusal the rest is read and dropped, so that the client gets to see the answer.
   */
  const readBody = (request: IncomingMessage): Promise<Uint8Array<ArrayBuffer>> =>
    new Promise((resolve, reject) => {
      let buffer = new ArrayBuffer(0)
      let size = 0
      let refused = false
      const grow = (capacity: number) => {
        received += capacity - buffer.byteLength
        buffer = buffer.transfer(capacity)
      }
      const connection = connections.get(request.socket)
      const refuse = (error: ApiError) => {
        if (refused) return
        refused = true
        if (connection?.refuse === refuse) connection.refuse = undefined // else a later request is being read
        grow(0)
        reject(error)
      }
      if (connection) connection.refuse = refuse
      request.on("data", (chunk: Buffer) => {
        if (refused) return
        const needed = size + chunk.length
        if (needed > maxBody) return refuse(tooLarge())
        if (needed > buffer.byteLength) {
          const capacity = Math.min(maxBody, Math.max(needed, buffer.byteLength * 2, 16_384))
          if (received + capacity - buffer.byteLength > maxReceived) return refuse(busy())
          grow(capacity)
        }
        new Uint8Array(buffer).set(chunk, size)
        size = needed
      })
      request.once("end", () => {
        if (refused) return
        if (connection?.refuse === refuse) connection.refuse = undefined // else a later request is being read
        grow(size)
        resolve(new Uint8Array(buffer))
      })
      request.once("close", () => {
        if (!request.complete && !refused) refuse(new ApiError("bad-request", "The request ended early."))
      })
    })
  const busy = () => new ApiError("busy", "The server is busy. Try again in a moment.")
  const tooLarge = () => new ApiError("too-large", `The request is larger than the allowed ${maxBody / 1024 / 1024} MB.`)

  const answer = async (request: IncomingMessage, response: ServerResponse, path: string, query: string): Promise<Answer> => {
    if (request.httpVersion === "1.1" && request.headers.host === undefined) throw new ApiError("bad-request", "The Host header is missing.")
    if (!Object.hasOwn(paths, path)) throw new ApiError("not-found", "There is nothing at this address. /openapi.json describes the API.")
    const methods = methodsOf(path)
    if (!methods.includes(request.method!)) {
      response.setHeader("allow", methods.join(", "))
      throw new ApiError("method-not-allowed", `Use ${methods[0]}.`)
    }
    if (path === "/openapi.json") return description
    if (path === "/health") {
      if (!pool.healthy()) throw new ApiError("busy", "The server is still starting. If this does not end, its log says why.")
      return json(200, { status: "ok", version: openapi.info.version })
    }

    if (/^multipart\//i.test(request.headers["content-type"] ?? "")) throw new ApiError("unsupported-media-type", `Send ${takesJson(path) ? "JSON" : "the file itself"} as the request body, not a form.`)
    if (!/^(identity)?$/i.test(request.headers["content-encoding"] ?? "")) throw new ApiError("unsupported-media-type", "Compressed requests are not supported.")
    if (Number(request.headers["content-length"] ?? 0) > maxBody) throw tooLarge()
    if (/^100-continue$/i.test(request.headers.expect ?? "")) response.writeContinue()
    const body = await readBody(request)
    const { length } = body
    const gone = new AbortController()
    response.once("close", () => gone.abort())
    if (response.closed) gone.abort()
    try {
      return await pool.run({ path, query, body }, gone.signal)
    } finally {
      received -= length
      body.buffer.transfer(0) // the connection still refers to it, for as long as it is open
    }
  }

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const started = performance.now()
    const url = request.url!
    const mark = url.indexOf("?")
    const path = mark < 0 ? url : url.slice(0, mark)
    const { socket } = request
    const connection = connections.get(socket)
    if (!connection) return // closed meanwhile
    connection.unanswered++
    connection.request = request
    response.once("close", () => {
      connection.unanswered--
      if (connection.unanswered > 0) return
      if (connection.last && socket.writable) socket.write(connection.last)
      if (connection.last !== undefined || !server.listening) socket.destroySoon()
    })
    let bytes = 0
    request.on("data", (chunk: Buffer) => (bytes += chunk.length))
    response.once("close", () => {
      if (path === "/health" && response.statusCode === 200) return // would be most of the log
      onRequest({
        time: new Date().toISOString(),
        method: request.method!,
        ...(Object.hasOwn(paths, path) ? { path } : {}),
        ...(response.writableFinished ? { status: response.statusCode } : {}),
        bytes,
        ms: Math.round(performance.now() - started),
      })
    })
    let { status, body } = await answer(request, response, path, mark < 0 ? "" : url.slice(mark + 1)).catch((e: unknown): Answer => {
      if (e instanceof ApiError) return json(e.status, e.body)
      onFault(e instanceof Error ? (e.stack ?? e.name) : "unknown error") // a bug in this file, which sees no invoice
      return json(500, new ApiError("internal", "The server failed to process the request.").body)
    })
    if (response.closed) return
    // Clients that do not read their answers must not use up the memory.
    if (body !== description.body && unsent + body.length > maxUnsent(body.length)) ({ status, body } = json(503, busy().body))
    const own = body === description.body ? 0 : body.length // all answers share the description
    unsent += own
    const timer = setTimeout(() => response.destroy(), transferMs)
    response.once("close", () => {
      unsent -= own
      clearTimeout(timer)
    })
    if (status === 503) response.setHeader("retry-after", "1")
    if (connection.last === "" && connection.request === request) response.setHeader("connection", "close")
    response.writeHead(status, headersOf(body))
    response.end(body)
  }

  const server = createServer({
    headersTimeout: headersMs,
    requestTimeout: transferMs,
    keepAliveTimeout: 5000,
    connectionsCheckingInterval: 1000,
    requireHostHeader: false, // answered in answer(), with a body
  })
  server.maxConnections = maxConnections
  server.on("connection", (socket) => {
    connections.set(socket, { unanswered: 0 })
    socket.once("close", () => connections.delete(socket))
  })
  server.on("request", handle)
  server.on("checkContinue", handle) // refuses a file that is too large before it is sent
  server.on("checkExpectation", handle) // an expectation nobody knows may be ignored
  // Node would answer without a body. The answers that are due come first, in their order.
  server.on("clientError", (e: Error, socket: Socket) => {
    const connection = connections.get(socket)
    if (!connection || !socket.writable) return void socket.destroy()
    if (connection.last !== undefined) return // reported before
    const error = connectionError(e)
    // Part of a request whose body is still to come: it gets its answer the usual way, and no second
    // one if it has been refused already.
    const unfinished = connection.request?.complete === false
    connection.last = unfinished ? "" : rawAnswer(error)
    if (unfinished && connection.refuse) return connection.refuse(error)
    if (connection.unanswered > 0) return
    if (connection.last) socket.write(connection.last)
    socket.destroySoon()
  })

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(config.port, config.host, resolve)
  }).catch(async (e) => {
    await pool.close()
    throw e
  })

  return {
    server,
    /** Finish what has been started, then stop. */
    close: async () => {
      // Not the close() of the HTTP server: it also cuts off answers that a client is still reading.
      const closed = new Promise((done) => NetServer.prototype.close.call(server, done))
      for (const [socket, { unanswered }] of connections) if (unanswered === 0) socket.destroySoon()
      await closed
      await pool.close()
    },
  }
}
