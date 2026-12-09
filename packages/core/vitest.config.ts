import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: { conditions: ["source"] },
  ssr: { resolve: { conditions: ["source"] } },
  test: {
    testTimeout: 30_000,
    // The vendored fontoxpath build is ~1 MB of minified JS; let Node load it directly.
    server: { deps: { external: [/vendor\/fontoxpath\.js$/] } },
  },
})
