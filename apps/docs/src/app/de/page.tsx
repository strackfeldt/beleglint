import { HomeLayout } from "fumadocs-ui/layouts/home"
import { alternates } from "@/lib/i18n"
import { baseOptions } from "@/lib/layout.shared"
import { Home } from "@/site/home"

export const metadata = { alternates: alternates("de", "/") }

export default function Page() {
  return (
    <HomeLayout {...baseOptions("de")} className="[--fd-layout-width:72rem]">
      <Home locale="de" />
    </HomeLayout>
  )
}
