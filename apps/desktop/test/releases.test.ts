import { describe, expect, it } from "vitest"
import { newerRelease } from "../src/main/releases.ts"

const tags = (...names: string[]) => names.map((tag_name) => ({ tag_name, draft: false, prerelease: false }))

describe("newerRelease", () => {
  it("finds the desktop release among those of the npm packages", () => {
    expect(newerRelease(tags("beleglint@9.0.0", "desktop-v0.2.0", "@beleglint/rules@1.0.0", "desktop-v0.1.0"), "0.1.0")).toEqual({
      version: "0.2.0",
      page: "https://github.com/strackfeldt/beleglint/releases/tag/desktop-v0.2.0",
      files: "https://github.com/strackfeldt/beleglint/releases/download/desktop-v0.2.0/",
    })
  })

  it("compares numbers, not text, whatever the order", () => {
    expect(newerRelease(tags("desktop-v0.9.0", "desktop-v0.10.0", "desktop-v0.2.0"), "0.9.0")?.version).toBe("0.10.0")
  })

  it("offers neither the current version nor an older one", () => {
    expect(newerRelease(tags("desktop-v0.2.0", "desktop-v0.1.0"), "0.2.0")).toBeNull()
    expect(newerRelease(tags("desktop-v0.2.0"), "1.0.0")).toBeNull()
  })

  it("ignores drafts, pre-releases and unexpected tags", () => {
    const releases = [
      { tag_name: "desktop-v3.0.0", draft: true },
      { tag_name: "desktop-v2.0.0", prerelease: true },
      ...tags("desktop-v2.0.0-beta.1", "desktop-v1.0.0/../../evil", "v5.0.0"),
      null,
      {},
    ]
    expect(newerRelease(releases, "0.1.0")).toBeNull()
    expect(newerRelease({ message: "API rate limit exceeded" }, "0.1.0")).toBeNull()
  })
})
