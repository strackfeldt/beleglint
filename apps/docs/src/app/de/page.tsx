import { HomeLayout } from "fumadocs-ui/layouts/home"
import { baseOptions } from "@/lib/layout.shared"
import { pageMetadata } from "@/lib/page-metadata"
import { Home } from "@/site/home"

export const metadata = pageMetadata("de", "/")

export default function Page() {
  return (
    <HomeLayout {...baseOptions("de")} className="[--fd-layout-width:72rem]">
      <Home locale="de" />
    </HomeLayout>
  )
}
