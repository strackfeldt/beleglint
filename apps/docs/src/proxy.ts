import { NextRequest, NextResponse } from "next/server"
import { isMarkdownPreferred, rewritePath } from "fumadocs-core/negotiation"
import { docsRoute } from "@/lib/shared"

const { rewrite: rewriteDocs } = rewritePath(`${docsRoute}{/*path}`, `/llms.mdx${docsRoute}{/*path}.md`)
const { rewrite: rewriteRules } = rewritePath("/rules{/*path}", "/md/rules{/*path}")

// A page and its Markdown version share a URL, selected by `Accept`; `/docs/page.md` and
// `/rules/BR-01.md` are served by the rewrites in next.config.mjs.
export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (!isMarkdownPreferred(request) || /\.(md|txt)$/.test(pathname)) return NextResponse.next()
  const target = rewriteDocs(pathname) || rewriteRules(pathname)
  if (!target) return NextResponse.next()
  return NextResponse.rewrite(new URL(target, request.nextUrl), { headers: { Vary: "Accept" } })
}

// The rule files of the checker live under /rules/, too.
export const config = { matcher: ["/docs/:path*", "/rules", "/rules/:id"] }
