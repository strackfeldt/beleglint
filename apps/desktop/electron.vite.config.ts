import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "electron-vite"
import type { Plugin } from "vite"

const at = (path: string) => resolve(import.meta.dirname, path)

/** Not in development, where Vite injects scripts of its own. */
const contentSecurityPolicy: Plugin = {
  name: "content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; frame-src blob:" }, injectTo: "head-prepend" },
  ],
}

// Only `dependencies` (beleglint, which reads its rule files from disk) stay outside the bundles.
export default defineConfig({
  main: { build: { rollupOptions: { input: { index: at("src/main/index.ts"), engine: at("src/main/engine.ts") } } } },
  // A sandboxed preload script must be CommonJS.
  preload: { build: { rollupOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } } } },
  renderer: { plugins: [react(), tailwindcss(), contentSecurityPolicy], resolve: { alias: { "@": at("src/renderer") } } },
})
