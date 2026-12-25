"use client"

// Replaces the page when its code fails in the browser. For errors on the server see pages/500.tsx.
import { ErrorPage, errorTitle } from "@/site/error-page"

export default function GlobalError() {
  return (
    <html lang="en">
      <head>
        <title>{errorTitle}</title>
      </head>
      <body>
        <ErrorPage />
      </body>
    </html>
  )
}
