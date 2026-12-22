import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// Static SPA: the shell is prerendered, validation runs in a Web Worker, rule files are static
// assets under /rules/ (copied from @beleglint/rules by beleglint-copy-rules, in @beleglint/checker-ui).
export default defineConfig({
  plugins: [tanstackStart({ spa: { enabled: true, prerender: { outputPath: "/index.html" } } }), viteReact()],
  worker: { format: "es" },
  optimizeDeps: { exclude: ["libxml2-wasm"] },
})
