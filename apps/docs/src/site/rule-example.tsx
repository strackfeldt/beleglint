import type { ComponentProps } from "react"
import { Tab, Tabs } from "fumadocs-ui/components/tabs"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import type { Locale } from "@/lib/i18n"
import { rulesText } from "@/lib/rules"
import type { RuleExample } from "../../scripts/generate-rules"

/** Highlights the lines of an example that the other one does not have. */
const mark = (code: string, other: string): NonNullable<ComponentProps<typeof ServerCodeBlock>["transformers"]>[number] => {
  const [a, b] = [code.split("\n"), other.split("\n")]
  let start = 0
  while (start < a.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++
  return {
    line(node, n) {
      if (n > start && n <= a.length - end) this.addClassToHast(node, "highlighted")
    },
  }
}

/** The same part of an invoice, wrong and right. */
export function ExampleBlocks({ example: { syntax, wrong, right }, locale }: { example: RuleExample; locale: Locale }) {
  const t = rulesText[locale]
  return (
    <>
      <ServerCodeBlock lang="xml" code={wrong} codeblock={{ title: `${t.wrong} (${syntax})` }} transformers={[mark(wrong, right)]} />
      <ServerCodeBlock lang="xml" code={right} codeblock={{ title: `${t.right} (${syntax})` }} transformers={[mark(right, wrong)]} />
    </>
  )
}

const tabs = { UBL: "UBL", CII: "CII (ZUGFeRD)" }

/** The examples of a rule. If there is one for each syntax, the reader chooses, and every page remembers it. */
export function ExampleTabs({ examples, locale }: { examples: ReadonlyArray<RuleExample>; locale: Locale }) {
  if (examples.length < 2) return examples.map((e) => <ExampleBlocks key={e.syntax} example={e} locale={locale} />)
  return (
    <Tabs items={examples.map((e) => tabs[e.syntax])} groupId="invoice-syntax" persist>
      {examples.map((e) => (
        <Tab key={e.syntax} value={tabs[e.syntax]}>
          <ExampleBlocks example={e} locale={locale} />
        </Tab>
      ))}
    </Tabs>
  )
}
