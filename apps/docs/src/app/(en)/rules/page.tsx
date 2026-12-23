import { rulesMetadata, RulesPage } from "@/site/rules"

export const metadata = rulesMetadata("en")

export default function Page() {
  return <RulesPage locale="en" />
}
