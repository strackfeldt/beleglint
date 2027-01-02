import { correctMetadata, CorrectPage } from "@/site/correct"

export const metadata = correctMetadata("en")

export default function Page() {
  return <CorrectPage locale="en" />
}
