// The page for errors on the server. Next.js only lets the Pages Router replace its own one, which has no links
// to the legal notice. Everything else is in app/.
import Head from "next/head"
import { ErrorPage, errorTitle } from "@/site/error-page"

export default function Page() {
  return (
    <>
      <Head>
        <title>{errorTitle}</title>
      </Head>
      <ErrorPage />
    </>
  )
}
