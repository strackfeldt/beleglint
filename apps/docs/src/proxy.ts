import { NextRequest, NextResponse } from "next/server"
import { isMarkdownPreferred, rewritePath } from "fumadocs-core/negotiation"
import { i18n, localize } from "@/lib/i18n"
import { docsRoute } from "@/lib/shared"

const rewrites = i18n.languages.flatMap((locale) => {
  const docs = localize(locale, docsRoute)
  return [
    rewritePath(localize(locale, "/"), `/md/${locale}`),
    rewritePath(`${docs}{/*path}`, `/llms.mdx${docs}{/*path}.md`),
    rewritePath(`${localize(locale, "/rules")}{/*path}`, `/md/${locale}/rules{/*path}`),
  ]
})

// A page and its Markdown version share a URL, selected by `Accept`; `/docs/page.md` and
// `/rules/BR-01.md` are served by the rewrites in next.config.mjs.
export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (!isMarkdownPreferred(request) || /\.(md|txt)$/.test(pathname)) return NextResponse.next()
  for (const { rewrite } of rewrites) {
    const target = rewrite(pathname)
    if (target) return NextResponse.rewrite(new URL(target, request.nextUrl), { headers: { Vary: "Accept" } })
  }
  return NextResponse.next()
}

// The rule files of the checker live under /rules/, too.
export const config = {
  matcher: [
    "/",
    "/de",
    "/docs/:path*",
    "/rules",
    "/rules/syntax",
    "/rules/syntax/:group",
    "/rules/:id",
    "/de/docs/:path*",
    "/de/rules",
    "/de/rules/syntax",
    "/de/rules/syntax/:group",
    "/de/rules/:id",
  ],
}
