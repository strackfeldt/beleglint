import { defineConfig } from "vite"

export default defineConfig({
  // beleglint loads WebAssembly with a top-level await, which only ES modules can have.
  worker: { format: "es" },
})
