import Link from "next/link"
import type { Metadata } from "next"
import { DocsBody, DocsDescription, DocsPage, DocsTitle, MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page"
import { businessRules, ruleGroups, rules, syncedAt } from "@/lib/rules"

export const metadata: Metadata = {
  title: "Rule reference",
  description: "Every EN 16931 and XRechnung business rule beleglint checks, with its message, severity and test.",
}

const groups = ruleGroups(businessRules).map((g) => ({ ...g, id: g.title.toLowerCase().replace(/[^a-z]+/g, "-") }))

export default function RulesPage() {
  return (
    <DocsPage toc={groups.map((g) => ({ title: g.title, url: `#${g.id}`, depth: 2 }))}>
      <DocsTitle>Rule reference</DocsTitle>
      <DocsDescription className="mb-0">
        The {businessRules.length} business rules, taken from the official rule files (last sync {syncedAt.slice(0, 10)}). Got a rule ID from a report? Search for it.
      </DocsDescription>
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl="/rules.md" />
      </div>
      <DocsBody>
        <p>
          The {rules.length - businessRules.length} syntax rules (<code>CII-*</code> and <code>UBL-*</code>) mostly say which optional elements not to use. They are not listed here, but each has a page, for
          example <Link href="/rules/UBL-CR-001">UBL-CR-001</Link>.
        </p>
        {groups.map((g) => (
          <section key={g.id}>
            <h2 id={g.id}>{g.title}</h2>
            <dl className="not-prose">
              {g.rules.map((r) => (
                <div key={r.id} className="grid gap-x-6 border-b py-2.5 sm:grid-cols-[11rem_1fr]">
                  <dt>
                    <Link href={`/rules/${r.id}`} prefetch={false} className="font-medium text-fd-primary underline underline-offset-4">
                      {r.id}
                    </Link>
                  </dt>
                  <dd className="line-clamp-2 text-sm text-fd-muted-foreground">{r.messages[0]}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </DocsBody>
    </DocsPage>
  )
}
