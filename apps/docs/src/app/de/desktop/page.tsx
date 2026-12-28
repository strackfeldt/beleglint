import { desktopMetadata, DesktopPage } from "@/site/desktop"

export const metadata = desktopMetadata("de")

export default function Page() {
  return <DesktopPage locale="de" />
}
