import type { Locale } from "@/lib/i18n"
import { gitConfig, repoUrl } from "@/lib/shared"
import { DownloadLink } from "./download-link"
import { button, link } from "./styles"

const text = {
  en: {
    version: (v: string) => `Version ${v}. The app updates itself.`,
    unsigned: "It is not signed for Windows yet, so Windows warns before it opens it for the first time.",
    soon: "The first version is not released yet. Until then you can",
    build: "build the app from source",
    failed: "The downloads could not be loaded here. You can find them in the",
    releases: "releases on GitHub",
  },
  de: {
    version: (v: string) => `Version ${v}. Die App aktualisiert sich selbst.`,
    unsigned: "Für Windows ist sie noch nicht signiert, deshalb warnt Windows vor dem ersten Öffnen.",
    soon: "Die erste Version ist noch nicht veröffentlicht. Bis dahin kannst du",
    build: "die App aus dem Quellcode bauen",
    failed: "Die Downloads konnten hier nicht geladen werden. Du findest sie in den",
    releases: "Versionen auf GitHub",
  },
}

/** Named by apps/desktop/electron-builder.yml. */
const files = [
  { name: "beleglint-win-x64.exe", system: "Windows" },
  { name: "beleglint-mac-arm64.dmg", system: "macOS (Apple silicon)" },
  { name: "beleglint-mac-x64.dmg", system: "macOS (Intel)" },
  { name: "beleglint-linux-x86_64.AppImage", system: "Linux" },
]

interface Release {
  readonly tag_name: string
  readonly draft: boolean
  readonly prerelease: boolean
  readonly assets: ReadonlyArray<{ readonly name: string; readonly browser_download_url: string }>
}

/** The newest desktop release, if there is one. The repository also has releases of the npm packages. */
const newestRelease = async (): Promise<Release | "none" | "failed"> => {
  try {
    const response = await fetch(`https://api.github.com/repos/${gitConfig.user}/${gitConfig.repo}/releases?per_page=100`, { next: { revalidate: 3600 } })
    if (!response.ok) return "failed"
    const releases = (await response.json()) as ReadonlyArray<Release>
    return releases.find((r) => /^desktop-v\d+\.\d+\.\d+$/.test(r.tag_name) && !r.draft && !r.prerelease) ?? "none"
  } catch {
    return "failed"
  }
}

export async function Downloads({ locale }: { locale: Locale }) {
  const t = text[locale]
  const release = await newestRelease()
  if (typeof release === "string")
    return (
      <p className="text-fd-muted-foreground">
        {release === "none" ? t.soon : t.failed}{" "}
        <a href={release === "none" ? `${repoUrl}/tree/${gitConfig.branch}/apps/desktop#readme` : `${repoUrl}/releases?q=desktop-v`} className={link}>
          {release === "none" ? t.build : t.releases}
        </a>
        .
      </p>
    )
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {files.map(({ name, system }) => {
          const url = release.assets.find((a) => a.name === name)?.browser_download_url
          return (
            url && (
              <DownloadLink key={name} href={url} system={system} className={button.secondary}>
                {system}
              </DownloadLink>
            )
          )
        })}
      </div>
      <p className="mt-4 text-sm text-fd-muted-foreground">
        {t.version(release.tag_name.replace("desktop-v", ""))} {t.unsigned}
      </p>
    </>
  )
}
