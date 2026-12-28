import { useEffect } from "react"
import type { ReadResult } from "beleglint/read"
import type { Locale } from "@/lib/i18n"
import { paymentFacts } from "./payment"
import { kindOf } from "./text"

/** While printing, the title of the page names the invoice: a PDF of it gets that name. */
export const usePrintTitle = (result: ReadResult | undefined, locale: Locale) =>
  useEffect(() => {
    if (!result) return
    const { invoice } = result
    const title = document.title
    const before = () => void (document.title = [kindOf(invoice.typeCode, paymentFacts(result).direction, locale), invoice.number].filter(Boolean).join(" "))
    const after = () => void (document.title = title)
    addEventListener("beforeprint", before)
    addEventListener("afterprint", after)
    return () => {
      after()
      removeEventListener("beforeprint", before)
      removeEventListener("afterprint", after)
    }
  }, [result, locale])
