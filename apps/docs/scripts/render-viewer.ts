// The invoice of the viewer as HTML, for the checks.
import { join } from "node:path"
import { build } from "esbuild"
import type { InvoiceView } from "../src/components/viewer/invoice-view.tsx"

const { outputFiles } = await build({
  stdin: {
    contents: `
      import { renderToStaticMarkup } from "react-dom/server"
      import { InvoiceView } from "./src/components/viewer/invoice-view"
      export * from "./src/components/viewer/text"
      export { ruleUrl } from "./src/components/checker/report"
      export const render = (props) => renderToStaticMarkup(<InvoiceView {...props} />)`,
    loader: "tsx",
    resolveDir: join(import.meta.dirname, ".."),
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  logLevel: "error",
})
const module = { exports: {} as typeof import("../src/components/viewer/text.ts") & Pick<typeof import("../src/components/checker/report.tsx"), "ruleUrl"> & { render: (props: Parameters<typeof InvoiceView>[0]) => string } }
new Function("module", "exports", "require", outputFiles[0]!.text)(module, module.exports, process.getBuiltinModule("module").createRequire(import.meta.url))
export const { render, ruleUrl, text, kindOf, unitOf, termOf } = module.exports

/** What a person reads, with a mark between elements. */
export const textOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, "\u0001")
    .replace(/&(lt|gt|quot|amp|#x27);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: '"', amp: "&", "#x27": "'" })[name]!)
