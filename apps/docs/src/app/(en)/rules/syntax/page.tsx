import { syntaxHubMetadata, SyntaxHubPage } from "@/site/syntax-rules"

export const metadata = syntaxHubMetadata("en")

export default function Page() {
  return <SyntaxHubPage locale="en" />
}
