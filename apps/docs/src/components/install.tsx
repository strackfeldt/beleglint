import { CodeBlockTab, CodeBlockTabs, CodeBlockTabsList, CodeBlockTabsTrigger } from "fumadocs-ui/components/codeblock"
import { ServerCodeBlock } from "fumadocs-ui/components/codeblock.rsc"
import { packageManagerGroup, packageManagers } from "@/lib/package-managers"

/** What a `package-install` block in the docs shows, for pages that are not MDX. */
export function Install({ name }: { name: string }) {
  return (
    <CodeBlockTabs defaultValue="npm" groupId={packageManagerGroup} persist>
      <CodeBlockTabsList>
        {packageManagers.map((manager) => (
          <CodeBlockTabsTrigger key={manager.name} value={manager.name}>
            {manager.name}
          </CodeBlockTabsTrigger>
        ))}
      </CodeBlockTabsList>
      {packageManagers.map((manager) => (
        <CodeBlockTab key={manager.name} value={manager.name}>
          <ServerCodeBlock lang="bash" code={manager.command(`npm install ${name}`)} />
        </CodeBlockTab>
      ))}
    </CodeBlockTabs>
  )
}
