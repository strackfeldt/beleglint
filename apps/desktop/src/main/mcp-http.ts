// The MCP server on this computer. It can read invoices and write files, so it listens on the
// loopback interface only, wants a token, and turns away web pages.
import { createHash, timingSafeEqual } from "node:crypto"
import { createServer, type IncomingMessage, type Server } from "node:http"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { createMcpServer, type McpHost } from "./mcp-tools.ts"

const sha = (text: string) => createHash("sha256").update(text).digest()

/** The HTTP status to refuse a request with, if any. */
const refusal = (req: IncomingMessage, port: number, token: string): number | undefined => {
  // Browsers send Origin; MCP clients do not. The Host check stops DNS rebinding.
  if (req.headers.origin !== undefined || ![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host ?? "")) return 403
  if (!timingSafeEqual(sha(req.headers.authorization ?? ""), sha(`Bearer ${token}`))) return 401
  if (req.url !== "/mcp") return 404
  if (req.method !== "POST") return 405 // no sessions, so nothing to stream or to delete
  return undefined
}

/** Port 0 takes any free port. */
export const startMcp = (host: McpHost, port: number, token: string): Promise<Server> =>
  new Promise((resolve, reject) => {
    const http = createServer(async (req, res) => {
      const { port: actual } = http.address() as { port: number }
      const status = refusal(req, actual, token)
      if (status) return void res.writeHead(status).end()
      // One server for each request: the tools keep no state between calls.
      const server = createMcpServer(host)
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      res.on("close", () => void server.close())
      try {
        await server.connect(transport)
        await transport.handleRequest(req, res)
      } catch (e) {
        console.error(e)
        if (!res.headersSent) res.writeHead(500).end()
      }
    })
    http.once("error", reject)
    http.listen(port, "127.0.0.1", () => resolve(http))
  })
