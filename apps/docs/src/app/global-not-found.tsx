// For addresses that belong to no page. The languages have layouts of their own, so this needs one, too.
import type { Metadata } from "next"
import { i18n } from "@/lib/i18n"
import { NotFound } from "@/site/not-found"
import { Root, rootMetadata } from "@/site/root"

export const metadata: Metadata = { ...rootMetadata("en"), title: "Page not found" }

export default function Page() {
  return (
    <Root locale="en">
      <NotFound locales={i18n.languages} />
    </Root>
  )
}
