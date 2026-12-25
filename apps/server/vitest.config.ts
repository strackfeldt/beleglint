import { defineConfig } from "vitest/config"

export default defineConfig({
  // beleglint from its source, so that the tests need no build
  resolve: { conditions: ["source"] },
  ssr: { resolve: { conditions: ["source"] } },
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
})
