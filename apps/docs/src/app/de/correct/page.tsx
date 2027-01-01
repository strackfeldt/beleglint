import { correctMetadata, CorrectPage } from "@/site/correct"

export const metadata = correctMetadata("de")

export default function Page() {
  return <CorrectPage locale="de" />
}
