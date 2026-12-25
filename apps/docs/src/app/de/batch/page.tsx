import { batchMetadata, BatchPage } from "@/site/batch"

export const metadata = batchMetadata("de")

export default function Page() {
  return <BatchPage locale="de" />
}
