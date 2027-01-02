import { syntaxHubMetadata, SyntaxHubPage } from "@/site/syntax-rules"

export const metadata = syntaxHubMetadata("de")

export default function Page() {
  return <SyntaxHubPage locale="de" />
}
