import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { followWindowButtons } from "../src/renderer/lib/title-bar.ts"

const set = new Map<string, string>()
const start = (isMac: boolean, overlay?: EventTarget & { visible: boolean; getTitlebarAreaRect: () => { x: number; width: number } }) => {
  const state = { zoom: 1, fullScreen: (_: boolean) => {} }
  const page = Object.assign(new EventTarget(), {
    innerWidth: 1000,
    api: { isMac, zoom: () => state.zoom, onFullScreen: (listener: (full: boolean) => void) => (state.fullScreen = listener) },
  })
  vi.stubGlobal("window", page)
  vi.stubGlobal("document", { documentElement: { style: { setProperty: (name: string, value: string) => set.set(name, value) } } })
  vi.stubGlobal("navigator", { windowControlsOverlay: overlay })
  followWindowButtons()
  return { state, page }
}
const space = () => [set.get("--window-buttons-left"), set.get("--window-buttons-right"), set.get("--title-bar-height")]

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  set.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("leaves the same room on macOS whatever the system reports, and none in full screen", () => {
  const { state, page } = start(true)
  expect(space()).toEqual(["80px", "0px", "44px"])
  page.dispatchEvent(new Event("resize"))
  expect(space()).toEqual(["80px", "0px", "44px"])
  state.fullScreen(true)
  expect(space()[0]).toBe("0px")
  state.fullScreen(false)
  expect(space()[0]).toBe("80px")
})

it("keeps the room for the buttons when the page is zoomed", () => {
  const { state, page } = start(true)
  state.zoom = 0.5
  page.dispatchEvent(new Event("resize"))
  expect(space()).toEqual(["160px", "0px", "88px"])
})

it("measures the buttons elsewhere, but not in the middle of a resize", () => {
  const overlay = Object.assign(new EventTarget(), { visible: true, rect: { x: 0, width: 862 }, getTitlebarAreaRect: () => overlay.rect })
  const { page } = start(false, overlay)
  expect(space()).toEqual(["0px", "138px", "44px"])
  page.innerWidth = 1100
  overlay.dispatchEvent(new Event("geometrychange"))
  vi.advanceTimersByTime(100)
  expect(space()[1]).toBe("138px")
  overlay.rect = { x: 0, width: 962 }
  overlay.dispatchEvent(new Event("geometrychange"))
  vi.advanceTimersByTime(200)
  expect(space()[1]).toBe("138px")
  overlay.visible = false
  overlay.dispatchEvent(new Event("geometrychange"))
  vi.advanceTimersByTime(200)
  expect(space()[1]).toBe("0px")
})
