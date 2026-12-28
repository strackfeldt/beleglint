import type { ReactNode } from "react"
import { SidebarLayout } from "@/site/docs"

export default function Layout({ children }: { children: ReactNode }) {
  return <SidebarLayout area="docs" locale="en">{children}</SidebarLayout>
}
