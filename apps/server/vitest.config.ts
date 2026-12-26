import { defineConfig } from "vitest/config"

export default defineConfig({
  // beleglint from its source, so that the tests need no build
  resolve: { conditions: ["source"] },
  ssr: { resolve: { conditions: ["source"] } },
  // Only for tests that hang: on a busy machine everything takes many times longer.
  test: { testTimeout: 120_000, hookTimeout: 120_000 },
})
