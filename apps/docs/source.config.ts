import { defineConfig } from "fumadocs-mdx/config"
import { packageManagerGroup, packageManagers } from "./src/lib/package-managers"

export default defineConfig({
  // Tabs for `package-install` blocks.
  mdxOptions: { remarkNpmOptions: { packageManagers, persist: { id: packageManagerGroup } } },
})
