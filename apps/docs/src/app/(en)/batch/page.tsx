import { batchMetadata, BatchPage } from "@/site/batch"

export const metadata = batchMetadata("en")

export default function Page() {
  return <BatchPage locale="en" />
}
