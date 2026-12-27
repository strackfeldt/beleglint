// ZUGFeRD PDFs of a draft or of an invoice someone else wrote. Runs in the engine process.
// Converting from UBL, and what it may change, is the same code as in the viewer on the website.
import type { Report } from "beleglint"
import { embedInvoice, PdfConformanceError, type PdfDesign, PdfInputError } from "beleglint/pdf"
import { readInvoice, type ReadResult } from "beleglint/read"
import { convertInvoice } from "@beleglint/docs/src/components/viewer/convert.ts"
import { paymentFacts, type Topic } from "@beleglint/docs/src/components/viewer/payment.ts"
import { drawPdf } from "@beleglint/docs/src/components/viewer/pdf.ts"
import { withoutInvisible } from "@beleglint/docs/src/components/viewer/untrusted.ts"
import type { CheckResult, NoPdf, OpenQuestion, PreparedPdf, WrittenPdf } from "../shared/types.ts"

/** Where the pages come from: drawn in a language, or those of a PDF. The design is only for invoices of the user. */
export type PageSource = { readonly language: "de" | "en"; readonly design?: PdfDesign } | { readonly pdf: Uint8Array }

/** The invoice must be CII and follow the rules; that is for the caller to check. Throws a `PdfDesignError` if the design cannot be used. */
export const writePdf = async (xml: Uint8Array | string, pages: PageSource, specificationId?: string): Promise<WrittenPdf | NoPdf> => {
  if ("language" in pages) {
    const drawn = await drawPdf(xml, pages.language, specificationId, { design: pages.design })
    return "refusal" in drawn ? { status: "refused", refusal: drawn.refusal } : { status: "written", pdf: drawn.pdf, changes: [], warnings: [] }
  }
  try {
    const { pdf, changes, warnings } = await embedInvoice(pages.pdf, xml)
    return { status: "written", pdf, changes, warnings }
  } catch (e) {
    if (e instanceof PdfConformanceError) return { status: "unsuitable", reason: "conformance", message: e.message, problems: e.problems }
    if (!(e instanceof PdfInputError)) throw e
    // Drawing answers the same for an invoice that cannot be in any PDF.
    if (e.reason === "xml") return { status: "refused", refusal: { reason: specificationId?.includes("urn:zugferd.de:2p0:") ? "zugferd20" : "profile" } }
    return { status: "unsuitable", reason: e.reason, message: e.message, problems: [] }
  }
}

const TOPICS: ReadonlyArray<Topic> = ["payee", "amount", "kind", "account", "due"]

/** What the original leaves open about the payment. A converted invoice would look certain. */
const openQuestions = (original: ReadResult): ReadonlyArray<OpenQuestion> => {
  const { doubts, direction } = paymentFacts(original)
  return TOPICS.flatMap((topic): ReadonlyArray<OpenQuestion> => {
    if (topic === "kind" && direction === undefined && !doubts.kind) return [{ topic, kind: "unknown" }]
    const kind = doubts[topic]?.kind
    return kind === "conflict" || (kind === "invalid" && (topic === "amount" || topic === "payee")) ? [{ topic, kind }] : []
  })
}

const isGood = (report: Report) => report.valid && report.complete

/**
 * The PDF of an existing XML invoice. The original must follow the rules it names, also if it is converted, because
 * converting can repair errors. CII goes into the PDF as it is, UBL is converted, and every difference is reported.
 */
export const preparePdf = async (bytes: Uint8Array, pages: PageSource, check: (content: Uint8Array) => Promise<CheckResult>): Promise<PreparedPdf> => {
  const checked = await check(bytes)
  if (!checked.ok) return { status: "unchecked", error: checked.error }
  const { report } = checked
  if (report.document.source === "pdf") return { status: "failed", message: "This is a PDF with an invoice inside already." }
  if (!isGood(report)) return { status: "invalid", report, isConverted: false }

  const original = await readInvoice(bytes)
  const hasFiles = original.invoice.attachments?.some((a) => a.content) ?? false
  if (original.document.syntax === "cii") {
    const written = await writePdf(bytes, pages, original.document.specificationId)
    return written.status === "written" ? { ...written, status: "ready", hasFiles } : written
  }

  const converted = await convertInvoice(bytes, "cii")
  const differences = withoutInvisible(converted.differences)
  if (converted.xml === undefined) return { status: "impossible", issues: withoutInvisible(converted.issues), differences }
  const again = await check(new TextEncoder().encode(converted.xml))
  if (!again.ok) return { status: "unchecked", error: again.error }
  if (!isGood(again.report)) return { status: "invalid", report: again.report, isConverted: true }
  const written = await writePdf(converted.xml, pages)
  if (written.status !== "written") return written
  const questions = openQuestions(original)
  const { specification } = converted
  return {
    ...written,
    status: "ready",
    hasFiles,
    converted: {
      differences,
      questions,
      // A question about the same topic says more.
      changed: TOPICS.filter((topic) => converted.changed.includes(topic) && !questions.some((q) => q.topic === topic)),
      ...(specification ? { specification: withoutInvisible(specification) } : {}),
      report: again.report,
    },
  }
}
