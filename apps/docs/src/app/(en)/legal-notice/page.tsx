import { legalMetadata, LegalNotice } from "@/site/legal"

export const metadata = legalMetadata("en", "/legal-notice")

export default function Page() {
  return <LegalNotice locale="en" />
}
