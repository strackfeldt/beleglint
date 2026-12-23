import { rulesMetadata, RulesPage } from "@/site/rules"

export const metadata = rulesMetadata("de")

export default function Page() {
  return <RulesPage locale="de" />
}
