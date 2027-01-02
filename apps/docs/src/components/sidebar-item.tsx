"use client"

import { SidebarItem as BaseItem, useFolderDepth } from "fumadocs-ui/components/sidebar/base"
import type { Item } from "fumadocs-core/page-tree"
import { usePathname } from "next/navigation"

/** An entry of the sidebar, styled like the one of Fumadocs, but with the title of a rule below its ID, which alone says little. */
export function SidebarItem({ item }: { item: Item }) {
  const depth = useFolderDepth()
  const isRule = item.url.includes("/rules/")
  const hasSubtitle = isRule && Boolean(item.description)
  return (
    <BaseItem
      href={item.url}
      external={item.external}
      icon={item.icon}
      active={usePathname() === item.url}
      // A long list of rules would otherwise load all their pages.
      prefetch={isRule ? false : undefined}
      style={{ paddingInlineStart: `calc(${2 + 3 * depth} * var(--spacing))` }}
      className="group relative flex flex-row items-center gap-2 rounded-lg p-2 text-start text-fd-muted-foreground wrap-anywhere transition-colors hover:bg-fd-accent/50 hover:text-fd-accent-foreground/80 hover:transition-none data-[active=true]:bg-fd-primary/10 data-[active=true]:text-fd-primary data-[active=true]:hover:transition-colors [&_svg]:size-4 [&_svg]:shrink-0"
    >
      {hasSubtitle ? (
        <span>
          <span className="block font-medium text-fd-foreground group-data-[active=true]:text-fd-primary">{item.name}</span>
          <span className="block text-[13px] leading-snug first-letter:uppercase">{item.description}</span>
        </span>
      ) : (
        item.name
      )}
    </BaseItem>
  )
}
