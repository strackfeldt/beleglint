// Which GitHub release holds the newest desktop app. The repository also has releases of the npm packages, and
// GitHub's "latest release" is usually one of those, so the app looks for its own tag: desktop-v1.2.3.

const REPOSITORY = "strackfeldt/beleglint"

export const RELEASES_URL = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=100`

export interface Release {
  readonly version: string
  /** The page for people. */
  readonly page: string
  /** Where the installers and the updater's latest*.yml are. */
  readonly files: string
}

const parse = (version: string) => version.split(".").map(Number)

const compare = (a: string, b: string) => {
  const [x, y] = [parse(a), parse(b)]
  return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!
}

/** The newest release after `current`, given GitHub's list of releases. */
export const newerRelease = (releases: unknown, current: string): Release | null => {
  if (!Array.isArray(releases)) return null
  const versions = releases.flatMap((release: { tag_name?: unknown; draft?: unknown; prerelease?: unknown } | null) => {
    if (!release || release.draft || release.prerelease) return []
    return /^desktop-v(\d+\.\d+\.\d+)$/.exec(String(release.tag_name))?.[1] ?? []
  })
  const version = versions.sort(compare).at(-1)
  if (!version || compare(version, current) <= 0) return null
  const base = `https://github.com/${REPOSITORY}/releases`
  return { version, page: `${base}/tag/desktop-v${version}`, files: `${base}/download/desktop-v${version}/` }
}
