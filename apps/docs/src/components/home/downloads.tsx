import type { Locale } from "@/lib/i18n"
import { gitConfig, repoUrl } from "@/lib/shared"
import { button, link } from "./styles"

const text = {
  en: {
    version: (v: string) => `Version ${v}. The app updates itself on Windows and Linux.`,
    unsigned: "It is not signed yet, so Windows and macOS ask before they open it for the first time.",
    soon: "The first version is not released yet. Until then you can",
    build: "build the app from source",
  },
  de: {
    version: (v: string) => `Version ${v}. Unter Windows und Linux aktualisiert sich die App selbst.`,
    unsigned: "Sie ist noch nicht signiert, deshalb fragen Windows und macOS vor dem ersten Öffnen nach.",
    soon: "Die erste Version ist noch nicht veröffentlicht. Bis dahin kannst du",
    build: "die App aus dem Quellcode bauen",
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

/** The newest desktop release. The repository also has releases of the npm packages. */
const newestRelease = async () => {
  try {
    const response = await fetch(`https://api.github.com/repos/${gitConfig.user}/${gitConfig.repo}/releases?per_page=100`, { next: { revalidate: 3600 } })
    if (!response.ok) return undefined
    const releases = (await response.json()) as ReadonlyArray<Release>
    return releases.find((r) => /^desktop-v\d+\.\d+\.\d+$/.test(r.tag_name) && !r.draft && !r.prerelease)
  } catch {
    return undefined
  }
}

export async function Downloads({ locale }: { locale: Locale }) {
  const t = text[locale]
  const release = await newestRelease()
  if (!release)
    return (
      <p className="text-fd-muted-foreground">
        {t.soon}{" "}
        <a href={`${repoUrl}/tree/${gitConfig.branch}/apps/desktop#readme`} className={link}>
          {t.build}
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
              <a key={name} href={url} className={button.secondary}>
                {system}
              </a>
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
