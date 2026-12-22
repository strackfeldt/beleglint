import { createMDX } from "fumadocs-mdx/next"

/** @type {import("next").NextConfig} */
const config = {
  reactStrictMode: true,
  transpilePackages: ["@beleglint/checker-ui"],
  async rewrites() {
    return [
      { source: "/docs.md", destination: "/llms.mdx/docs.md" },
      { source: "/docs/:path*.md", destination: "/llms.mdx/docs/:path*.md" },
      { source: "/docs/:path*.txt", destination: "/llms.mdx/docs/:path*.txt" },
      { source: "/rules.md", destination: "/md/rules" },
      { source: "/rules/:id.md", destination: "/md/rules/:id" },
    ]
  },
}

export default createMDX()(config)
