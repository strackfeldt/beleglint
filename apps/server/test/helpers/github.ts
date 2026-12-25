// As much of GitHub's API for releases as release.mjs needs. Started directly, it prints its address
// and fails the first request with the method given as an argument.
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { json } from "node:stream/consumers"

export interface Release {
  id: number
  tag_name: string
  draft: boolean
  body: string
  [key: string]: unknown
}

export const startGitHub = async (port = 0, once = "") => {
  const state = { url: "", releases: [] as Release[], fail: once, close: () => void server.close() }
  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url!, "http://x")
    const answer = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json", connection: "close" }).end(JSON.stringify(value))
    if (pathname === "/state") return answer(200, state.releases)
    if (state.fail === request.method) {
      if (once) state.fail = ""
      return answer(502, {})
    }
    if (request.method === "GET") {
      const size = Number(searchParams.get("per_page"))
      const start = (Number(searchParams.get("page")) - 1) * size
      return answer(200, state.releases.slice(start, start + size))
    }
    const body = (await json(request)) as Release
    if (request.method === "POST") return answer(201, state.releases[state.releases.push({ ...body, id: state.releases.length + 1 }) - 1])
    return answer(200, Object.assign(state.releases.find((r) => pathname.endsWith(`/${r.id}`))!, body))
  })
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done))
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return state
}
export type GitHub = Awaited<ReturnType<typeof startGitHub>>

if (import.meta.main) await startGitHub(Number(process.argv[2]), process.argv[3])
