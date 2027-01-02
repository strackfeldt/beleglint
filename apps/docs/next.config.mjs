import { createMDX } from "fumadocs-mdx/next"

/** @type {import("next").NextConfig} */
const config = {
  reactStrictMode: true,
  // app/global-not-found.tsx: the languages have separate layouts, so no layout fits an unknown address.
  experimental: { globalNotFound: true },
  // Referrer-Policy: other pages and servers, also our own, learn which website a visitor came from, but not the
  // address of the page with its parameters.
  //
  // A test build (lib/operator.ts) shows made-up details in its legal notice. Search engines have to be able to
  // load a page to see this, so robots.txt does not shut them out.
  async headers() {
    const isTestBuild = process.env.OPERATOR_TEST_VALUES === "1"
    return [
      {
        source: "/:path*",
        headers: [{ key: "Referrer-Policy", value: "strict-origin" }, ...(isTestBuild ? [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] : [])],
      },
    ]
  },
  async redirects() {
    // The checker for many invoices is now the one for single ones, too.
    return ["", "/de"].map((prefix) => ({ source: `${prefix}/batch`, destination: `${prefix}/checker`, permanent: true }))
  },
  async rewrites() {
    const markdown = [
      ["", "en"],
      ["/de", "de"],
    ].flatMap(([prefix, locale]) => [
      { source: `${prefix}/docs.md`, destination: `/llms.mdx${prefix}/docs.md` },
      { source: `${prefix}/docs/:path*.md`, destination: `/llms.mdx${prefix}/docs/:path*.md` },
      { source: `${prefix}/docs/:path*.txt`, destination: `/llms.mdx${prefix}/docs/:path*.txt` },
      { source: `${prefix}/rules.md`, destination: `/md/${locale}/rules` },
      { source: `${prefix}/rules/syntax.md`, destination: `/md/${locale}/rules/syntax` },
      { source: `${prefix}/rules/syntax/:group.md`, destination: `/md/${locale}/rules/syntax/:group` },
      { source: `${prefix}/rules/:id.md`, destination: `/md/${locale}/rules/:id` },
    ])
    return {
      beforeFiles: [],
      afterFiles: markdown,
      // For addresses that belong to no page. Whoever lists Markdown gets a short answer in it, and browsers the page.
      fallback: [
        { source: "/:path*", has: [{ type: "header", key: "accept", value: ".*text/markdown.*" }], destination: "/md/not-found" },
        { source: "/:path*.md", destination: "/md/not-found" },
      ],
    }
  },
}

export default createMDX()(config)
