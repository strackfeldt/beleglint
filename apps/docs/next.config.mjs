import { createMDX } from "fumadocs-mdx/next"

/** @type {import("next").NextConfig} */
const config = {
  reactStrictMode: true,
  async redirects() {
    // The checker for many invoices is now the one for single ones, too.
    return ["", "/de"].map((prefix) => ({ source: `${prefix}/batch`, destination: `${prefix}/checker`, permanent: true }))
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
