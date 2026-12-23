import { docsPage } from "@/site/docs"

const { Page, generateMetadata, generateStaticParams } = docsPage("de")
export { generateMetadata, generateStaticParams }
export default Page
