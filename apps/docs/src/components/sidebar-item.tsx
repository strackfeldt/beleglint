"use client"

import { SidebarItem as BaseItem } from "fumadocs-ui/components/sidebar/base"
import type { Item } from "fumadocs-core/page-tree"
import { usePathname } from "next/navigation"

/** An entry of the docs sidebar, styled like the one of Fumadocs. The rule reference stays highlighted on the pages of single rules. */
export function SidebarItem({ item }: { item: Item }) {
  const pathname = usePathname()
  const active = pathname === item.url || (item.url.endsWith("/rules") && pathname.startsWith(`${item.url}/`))
  return (
    <BaseItem
      href={item.url}
      external={item.external}
      icon={item.icon}
      active={active}
      className="relative flex flex-row items-center gap-2 rounded-lg p-2 text-start text-fd-muted-foreground wrap-anywhere transition-colors hover:bg-fd-accent/50 hover:text-fd-accent-foreground/80 hover:transition-none data-[active=true]:bg-fd-primary/10 data-[active=true]:text-fd-primary data-[active=true]:hover:transition-colors [&_svg]:size-4 [&_svg]:shrink-0"
    >
      {item.name}
    </BaseItem>
  )
}
