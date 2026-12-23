import type { ReactNode } from "react"
import { Root, rootMetadata } from "@/site/root"

export const metadata = rootMetadata("en")

export default function Layout({ children }: { children: ReactNode }) {
  return <Root locale="en">{children}</Root>
}
