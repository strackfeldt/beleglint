import { app, net, shell } from "electron"
import electronUpdater from "electron-updater"
import type { Update } from "../shared/types.ts"
import { newerRelease, RELEASES_URL } from "./releases.ts"

const INTERVAL = 6 * 60 * 60 * 1000

/** Looks for a new version now and every few hours. Windows and Linux download it and install it on quitting. */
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
    if (!release || release.version === update?.version) return
    // macOS only lets signed apps replace themselves, and this one is not signed.
    if (process.platform === "darwin") {
      page = release.page
      return offer({ version: release.version, action: "download" })
    }
    const { autoUpdater } = electronUpdater
    // electron-updater sends a random number that stays the same, to offer an update to some users first. Every
    // update here is for everyone, so nobody needs to be recognised.
    autoUpdater.requestHeaders = { "x-user-staging-id": "" }
    // GitHub serves only one range per request; with that set, just the changed parts are downloaded.
    autoUpdater.setFeedURL({ provider: "generic", url: release.files, useMultipleRangeRequest: false })
    const result = await autoUpdater.checkForUpdates()
    await result?.downloadPromise
    if (result?.downloadPromise) offer({ version: release.version, action: "restart" })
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
