import type { ReactNode } from "react"
import { SidebarLayout } from "@/site/docs"

export default function Layout({ children }: { children: ReactNode }) {
  return <SidebarLayout area="rules" locale="de">{children}</SidebarLayout>
}
