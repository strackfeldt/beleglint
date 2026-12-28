import { execFile } from "node:child_process"
import { once } from "node:events"
import { app, autoUpdater as macUpdater, net, shell } from "electron"
import electronUpdater from "electron-updater"
import type { Update } from "../shared/types.ts"
import { newerRelease, RELEASES_URL } from "./releases.ts"

const INTERVAL = 6 * 60 * 60 * 1000

/** macOS only lets apps replace themselves that are signed with a certificate of Apple, which names a team. */
const isSignedForMac = () =>
  new Promise<boolean>((resolve) => {
    execFile("/usr/bin/codesign", ["-dv", app.getPath("exe")], (error, _stdout, stderr) => resolve(!error && /^TeamIdentifier=(?!not set)\S/m.test(stderr)))
  })

/** Downloads the version at `files`, which is then installed on quitting. False if there is nothing to install. */
const download = async (files: string) => {
  const { autoUpdater } = electronUpdater
  // electron-updater sends a random number that stays the same, to offer an update to some users first. Every
  // update here is for everyone, so nobody needs to be recognised.
  autoUpdater.requestHeaders = { "x-user-staging-id": "" }
  // GitHub serves only one range per request; with that set, just the changed parts are downloaded.
  autoUpdater.setFeedURL({ provider: "generic", url: files, useMultipleRangeRequest: false })
  if (process.platform !== "darwin") {
    const result = await autoUpdater.checkForUpdates()
    await result?.downloadPromise
    return Boolean(result?.downloadPromise)
  }
  // On macOS, electron-updater is done once it has handed the file to the system, which may still refuse it, for
  // example because the app was opened from the disk image or the signature is of another team.
  const waiting = new AbortController()
  const accepted = once(macUpdater, "update-downloaded", { signal: waiting.signal })
  accepted.catch(() => {}) // It can fail before anything below waits for it.
  try {
    const result = await autoUpdater.checkForUpdates()
    if (!result?.downloadPromise) return false
    await Promise.all([result.downloadPromise, accepted])
    return true
  } finally {
    waiting.abort()
  }
}

/** Looks for a new version now and every few hours, downloads it and installs it on quitting, where that is possible. */
export const createUpdates = (onChange: (update: Update) => void) => {
  let update: Update | null = null
  let page = ""

  const offer = (next: Update) => {
    update = next
    onChange(next)
  }

  const check = async () => {
    const response = await net.fetch(RELEASES_URL, { headers: { accept: "application/vnd.github+json" } })
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
    const release = newerRelease(await response.json(), app.getVersion())
    const isOffered = release?.version === update?.version
    if (!release || (isOffered && update?.action === "restart")) return
    try {
      if (process.platform === "darwin" && !(await isSignedForMac())) throw new Error("the app is not signed")
      if (await download(release.files)) offer({ version: release.version, action: "restart" })
    } catch (error) {
      if (process.platform !== "darwin") throw error
      // People can still install it themselves. The next check tries again.
      console.warn(`Not installing ${release.version}: ${(error as Error).message}`)
      page = release.page
      if (!isOffered) offer({ version: release.version, action: "download" })
    }
  }

  // Being offline is normal, and the next try comes soon enough.
  const tryCheck = () => void check().catch((e: Error) => console.warn(`No update check: ${e.message}`))

  return {
    start: () => {
      if (!app.isPackaged) return
      // Failures also reject the promises above; without a listener they would be thrown.
      electronUpdater.autoUpdater.on("error", () => {})
      tryCheck()
      setInterval(tryCheck, INTERVAL)
    },
    current: () => update,
    apply: () => {
      if (update?.action === "restart") electronUpdater.autoUpdater.quitAndInstall(true, true)
      else if (update) void shell.openExternal(page)
    },
  }
}
