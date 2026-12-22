import { rulesIndexMarkdown } from "@/lib/rules"

export const revalidate = false

export function GET() {
  return new Response(rulesIndexMarkdown(), { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
}
