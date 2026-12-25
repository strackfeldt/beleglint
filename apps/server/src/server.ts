// The HTTP side: routes, limits and logging. Runs in the main thread and never looks into an invoice.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { Server as NetServer, type Socket } from "node:net"
import type { Config } from "./config.ts"
import { ApiError } from "./errors.ts"
import { openapi } from "./openapi.ts"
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
const json = (status: number, value: unknown): Answer => ({ status, body: encoder.encode(JSON.stringify(value)) })
const paths: Readonly<Record<string, object>> = openapi.paths
/** `POST` operations run in a worker, the others are answered here. */
const methodsOf = (path: string) => ("post" in paths[path]! ? ["POST"] : ["GET", "HEAD"])

export const startServer = async (config: Config, { onRequest, onFault }: Hooks): Promise<{ readonly server: Server; readonly close: () => Promise<void> }> => {
  const { maxBody, transferMs, workers } = config
  const pool = createPool({ ...config, maxWaiting: 250, onFault })
  const description = json(200, openapi)

  // Bytes of requests and answers held at the moment, for all clients together.
  let held = 0
  const maxHeld = maxBody * (workers + 4)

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
        held += capacity - buffer.byteLength
        buffer = buffer.transfer(capacity)
      }
      const refuse = (error: ApiError) => {
        refused = true
        grow(0)
        reject(error)
      }
      request.on("data", (chunk: Buffer) => {
        if (refused) return
        const needed = size + chunk.length
        if (needed > maxBody) return refuse(tooLarge())
        if (needed > buffer.byteLength) {
          const capacity = Math.min(maxBody, Math.max(needed, buffer.byteLength * 2, 16_384))
          if (held + capacity - buffer.byteLength > maxHeld) return refuse(new ApiError("busy", "The server is busy. Try again in a moment."))
          grow(capacity)
        }
        new Uint8Array(buffer).set(chunk, size)
        size = needed
      })
      request.once("end", () => {
        if (refused) return
        grow(size)
        resolve(new Uint8Array(buffer))
      })
      request.once("close", () => {
        if (!request.complete && !refused) refuse(new ApiError("bad-request", "The request ended early."))
      })
    })
  const tooLarge = () => new ApiError("too-large", `The request is larger than the allowed ${maxBody / 1024 / 1024} MB.`)

  const answer = async (request: IncomingMessage, response: ServerResponse, path: string, query: string): Promise<Answer> => {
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

    if (/^multipart\//i.test(request.headers["content-type"] ?? "")) throw new ApiError("unsupported-media-type", "Send the file itself as the request body, not a form.")
    if (!/^(identity)?$/i.test(request.headers["content-encoding"] ?? "")) throw new ApiError("unsupported-media-type", "Compressed requests are not supported.")
    if (Number(request.headers["content-length"] ?? 0) > maxBody) throw tooLarge()
    if (request.headers.expect !== undefined) response.writeContinue()
    const body = await readBody(request)
    const { length } = body
    const gone = new AbortController()
    response.once("close", () => gone.abort())
    if (response.closed) gone.abort()
    try {
      return await pool.run({ path, query, body }, gone.signal)
    } finally {
      held -= length
    }
  }

  /** Open connections, with the number of requests whose answer has not been sent completely. */
  const unanswered = new Map<Socket, number>()

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const started = performance.now()
    const url = request.url!
    const mark = url.indexOf("?")
    const path = mark < 0 ? url : url.slice(0, mark)
    const { socket } = request
    unanswered.set(socket, unanswered.get(socket)! + 1)
    response.once("close", () => {
      const left = unanswered.get(socket)
      if (left === undefined) return // the connection is closed
      unanswered.set(socket, left - 1)
      if (left === 1 && !server.listening) socket.destroySoon()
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
    const { status, body } = await answer(request, response, path, mark < 0 ? "" : url.slice(mark + 1)).catch((e: unknown): Answer => {
      if (e instanceof ApiError) return json(e.status, e.body)
      onFault(e instanceof Error ? (e.stack ?? e.name) : "unknown error") // a bug in this file, which sees no invoice
      return json(500, new ApiError("internal", "The server failed to process the request.").body)
    })
    if (response.closed) return
    const own = body === description.body ? 0 : body.length // all answers share the description
    held += own
    const timer = setTimeout(() => response.destroy(), transferMs)
    response.once("close", () => {
      held -= own
      clearTimeout(timer)
    })
    if (status === 503) response.setHeader("retry-after", "1")
    response.writeHead(status, { "content-type": "application/json", "content-length": body.length, "cache-control": "no-store", "x-content-type-options": "nosniff" })
    response.end(body)
  }

  const server = createServer({
    headersTimeout: Math.min(10_000, transferMs),
    requestTimeout: transferMs,
    keepAliveTimeout: 5000,
    connectionsCheckingInterval: 1000,
  })
  server.maxConnections = 1000
  server.on("connection", (socket) => {
    unanswered.set(socket, 0)
    socket.once("close", () => unanswered.delete(socket))
  })
  server.on("request", handle)
  server.on("checkContinue", handle) // refuses a file that is too large before it is sent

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
      for (const [socket, count] of unanswered) if (count === 0) socket.destroySoon()
      await closed
      await pool.close()
    },
  }
}
