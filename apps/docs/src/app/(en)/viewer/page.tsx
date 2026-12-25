import { viewerMetadata, ViewerPage } from "@/site/viewer"

export const metadata = viewerMetadata("en")

export default function Page() {
  return <ViewerPage locale="en" />
}
