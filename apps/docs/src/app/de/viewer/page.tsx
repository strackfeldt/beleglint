import { viewerMetadata, ViewerPage } from "@/site/viewer"

export const metadata = viewerMetadata("de")

export default function Page() {
  return <ViewerPage locale="de" />
}
