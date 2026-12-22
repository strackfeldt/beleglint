// Rolldown plugin: puts the checksums of the rule files into the build, which cannot read the files.
import { SHIPPED } from "../src/shipped-files.ts"

export const inlineShipped = () => ({
  name: "inline-shipped",
  load: (id: string) => (/[\\/]src[\\/]shipped-files\.ts$/.test(id) ? { code: `export const SHIPPED = /* @__PURE__ */ new Set(${JSON.stringify([...SHIPPED])})`, moduleType: "js" as const } : null),
})
