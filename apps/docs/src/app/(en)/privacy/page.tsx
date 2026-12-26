import { legalMetadata, Privacy } from "@/site/legal"

export const metadata = legalMetadata("en", "/privacy")

export default function Page() {
  return <Privacy locale="en" />
}
