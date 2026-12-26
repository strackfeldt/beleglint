import { Agent, request } from "node:http"
import type { AddressInfo } from "node:net"
import { expect, it, onTestFinished, vi } from "vitest"
import { readConfig } from "../src/config.ts"
import { ApiError } from "../src/errors.ts"
import type { Pool } from "../src/pool.ts"
import { startServer } from "../src/server.ts"

const bodies: Uint8Array<ArrayBuffer>[] = []
vi.mock("../src/pool.ts", () => ({
  createPool: (): Pool => ({
    healthy: () => true,
    close: async () => {},
    run: async ({ body }) => {
      bodies.push(body)
      expect(new TextDecoder().decode(body)).toMatch(/^good|^bad/)
      if (body[0] === 98 /* b */) throw new ApiError("limit-exceeded", "Too much.")
      return { status: 200, body: new Uint8Array([123, 125]) }
    },
  }),
}))

// Node keeps the last request of a connection until the next one, so its bytes must be given back.
it("holds no invoice once it is processed, while the connection stays open", async () => {
  const running = await startServer({ ...readConfig({}), port: 0 }, [], { onRequest: () => {}, onFault: (trace) => expect.unreachable(trace) })
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  onTestFinished(async () => {
    agent.destroy()
    await running.close()
  })
  const ports = new Set<number | undefined>()
  const send = (body: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      const sent = request({ agent, port: (running.server.address() as AddressInfo).port, method: "POST", path: "/v1/validate" }, (response) => {
        ports.add(response.socket.localPort)
        response.resume().once("end", () => resolve(response.statusCode))
      })
      sent.once("error", reject).end(body)
    })
  expect([await send("good".repeat(10_000)), await send("bad".repeat(10_000)), await send("good")]).toEqual([200, 422, 200])
  expect(ports.size).toBe(1)
  expect(bodies.map((body) => body.buffer.detached)).toEqual([true, true, true])
})
