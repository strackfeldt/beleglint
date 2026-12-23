import { docsPage } from "@/site/docs"

const { Page, generateMetadata, generateStaticParams } = docsPage("en")
export { generateMetadata, generateStaticParams }
export default Page
