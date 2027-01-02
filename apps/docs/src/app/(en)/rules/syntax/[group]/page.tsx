import { syntaxCategoryPage } from "@/site/syntax-rules"

export const dynamicParams = false

const { Page, generateMetadata, generateStaticParams } = syntaxCategoryPage("en")
export { generateMetadata, generateStaticParams }
export default Page
