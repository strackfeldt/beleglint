import { desktopMetadata, DesktopPage } from "@/site/desktop"

export const metadata = desktopMetadata("en")

export default function Page() {
  return <DesktopPage locale="en" />
}
