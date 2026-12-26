import { legalMetadata, LegalNotice } from "@/site/legal"

export const metadata = legalMetadata("de", "/legal-notice")

export default function Page() {
  return <LegalNotice locale="de" />
}
