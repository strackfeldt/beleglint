import { createMDX } from "fumadocs-mdx/next"

/** @type {import("next").NextConfig} */
const config = {
  reactStrictMode: true,
  // app/global-not-found.tsx: the languages have separate layouts, so no layout fits an unknown address.
  experimental: { globalNotFound: true },
  // A test build (lib/operator.ts) shows made-up details in its legal notice. Search engines have to be able to
  // load a page to see this, so robots.txt does not shut them out.
  async headers() {
    return process.env.OPERATOR_TEST_VALUES === "1" ? [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }] : []
  },
  async rewrites() {
    return [
      ["", "en"],
      ["/de", "de"],
    ].flatMap(([prefix, locale]) => [
      { source: `${prefix}/docs.md`, destination: `/llms.mdx${prefix}/docs.md` },
      { source: `${prefix}/docs/:path*.md`, destination: `/llms.mdx${prefix}/docs/:path*.md` },
      { source: `${prefix}/docs/:path*.txt`, destination: `/llms.mdx${prefix}/docs/:path*.txt` },
      { source: `${prefix}/rules.md`, destination: `/md/${locale}/rules` },
      { source: `${prefix}/rules/:id.md`, destination: `/md/${locale}/rules/:id` },
    ])
  },
}

export default createMDX()(config)
