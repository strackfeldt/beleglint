import { EventEmitter } from "node:events"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Update } from "../src/shared/types.ts"

const mocks = vi.hoisted(() => ({
  signature: "TeamIdentifier=ABCDE12345",
  macUpdater: undefined as unknown as EventEmitter,
  updater: { on: vi.fn(), setFeedURL: vi.fn(), checkForUpdates: vi.fn(), quitAndInstall: vi.fn() },
  openExternal: vi.fn(),
}))
vi.mock("node:child_process", () => ({
  execFile: (_file: string, _args: string[], done: (error: null, stdout: string, stderr: string) => void) => done(null, "", `Identifier=app\n${mocks.signature}\n`),
}))
vi.mock("electron", async () => {
  mocks.macUpdater = new (await import("node:events")).EventEmitter()
  return {
    app: { isPackaged: true, getVersion: () => "0.4.0", getPath: () => "/Applications/beleglint.app" },
    autoUpdater: mocks.macUpdater,
    net: { fetch: async () => Response.json([{ tag_name: "desktop-v0.5.0" }]) },
    shell: { openExternal: mocks.openExternal },
  }
})
vi.mock("electron-updater", () => ({ default: { autoUpdater: mocks.updater } }))

import { createUpdates } from "../src/main/updates.ts"

const HOURS = 60 * 60 * 1000
const system = process.platform
const settle = () => vi.advanceTimersByTimeAsync(1)
const start = (platform: string) => {
  Object.defineProperty(process, "platform", { value: platform })
  const offers: Update[] = []
  const updates = createUpdates((update) => offers.push(update))
  updates.start()
  return { updates, offers }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  mocks.signature = "TeamIdentifier=ABCDE12345"
  mocks.updater.checkForUpdates.mockImplementation(async () => ({ downloadPromise: Promise.resolve([]) }))
})
afterEach(() => {
  Object.defineProperty(process, "platform", { value: system })
  expect(mocks.macUpdater.eventNames()).toEqual([])
  vi.useRealTimers()
})

describe("updates", () => {
  it.each(["win32", "linux"])("restarts into a downloaded update on %s", async (platform) => {
    const { updates, offers } = start(platform)
    await settle()
    expect(offers).toEqual([{ version: "0.5.0", action: "restart" }])
    updates.apply()
    expect(mocks.updater.quitAndInstall).toHaveBeenCalledOnce()
  })

  it("offers nothing on Windows while the download fails", async () => {
    mocks.updater.checkForUpdates.mockRejectedValue(new Error("offline"))
    const { offers } = start("win32")
    await settle()
    expect(offers).toEqual([])
  })

  it("offers the restart on macOS only once the system has accepted the update", async () => {
    const { updates, offers } = start("darwin")
    await settle()
    expect(offers).toEqual([])
    mocks.macUpdater.emit("update-downloaded")
    await settle()
    expect(offers).toEqual([{ version: "0.5.0", action: "restart" }])
    updates.apply()
    expect(mocks.updater.quitAndInstall).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(6 * HOURS)
    expect(mocks.updater.checkForUpdates).toHaveBeenCalledOnce()
  })

  it("opens the download page if macOS refuses the update, and tries again later", async () => {
    const { updates, offers } = start("darwin")
    await settle()
    mocks.macUpdater.emit("error", new Error("read-only volume"))
    await settle()
    expect(offers).toEqual([{ version: "0.5.0", action: "download" }])
    updates.apply()
    expect(mocks.openExternal).toHaveBeenCalledWith("https://github.com/strackfeldt/beleglint/releases/tag/desktop-v0.5.0")
    expect(mocks.updater.quitAndInstall).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(6 * HOURS)
    mocks.macUpdater.emit("update-downloaded")
    await settle()
    expect(offers.at(-1)).toEqual({ version: "0.5.0", action: "restart" })
  })

  it("opens the download page if the release has no file for the updater", async () => {
    mocks.updater.checkForUpdates.mockImplementation(async () => ({ downloadPromise: Promise.reject(new Error("ZIP file not provided")) }))
    const { offers } = start("darwin")
    await settle()
    expect(offers).toEqual([{ version: "0.5.0", action: "download" }])
  })

  it.each(["TeamIdentifier=not set", "Signature=adhoc"])("does not try to replace an app that is not signed (%s)", async (signature) => {
    mocks.signature = signature
    const { offers } = start("darwin")
    await settle()
    expect(offers).toEqual([{ version: "0.5.0", action: "download" }])
    await vi.advanceTimersByTimeAsync(6 * HOURS)
    expect(offers).toHaveLength(1)
    expect(mocks.updater.checkForUpdates).not.toHaveBeenCalled()
  })
})
