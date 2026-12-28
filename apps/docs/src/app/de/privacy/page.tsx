import { legalMetadata, Privacy } from "@/site/legal"

export const metadata = legalMetadata("de", "/privacy")

export default function Page() {
  return <Privacy locale="de" />
}
