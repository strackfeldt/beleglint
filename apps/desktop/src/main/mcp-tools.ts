import { createHash } from "node:crypto"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { z } from "zod"
import { describe } from "@beleglint/docs/src/components/viewer/fields.ts"
import { text as viewerTexts } from "@beleglint/docs/src/components/viewer/text.ts"
import type { Converted, Draft } from "../shared/types.ts"
import { checkNewPath, readInvoice, readPdf, readXml, writeNewInvoice } from "./files.ts"
import { draftSchema, invoiceSchema } from "./invoice-schema.ts"
import type { Work } from "./work.ts"

export interface McpHost {
  readonly version: string
  readonly engine: Pick<Work, "validate" | "create" | "preparePdf">
  readonly openDraft: (draft: Draft) => void
  readonly onCall: (tool: string, ok: boolean) => void
}

const answer = (value: unknown, isError = false): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }], isError })

/** An assistant has to show these to the user. Nobody can agree to more here; the app shows them all. */
const MAX_DIFFERENCES = 200

const differencesOf = ({ differences }: Pick<Converted, "differences">) => ({
  differences: differences.slice(0, MAX_DIFFERENCES).map((d) => describe(d, "en")),
  ...(differences.length > MAX_DIFFERENCES ? { omittedDifferences: differences.length - MAX_DIFFERENCES } : {}),
})

/** What someone who pays by the new file has to know. */
const paymentWarnings = ({ questions, changed }: Converted): ReadonlyArray<string> => {
  const t = viewerTexts.en
  return [...questions.map(({ topic, kind }) => (kind === "unknown" ? t.directionUnknown : t[kind][topic])), ...changed.map((topic) => t.convert.changed[topic])]
}

export const createMcpServer = ({ version, engine, openDraft, onCall }: McpHost): McpServer => {
  const server = new McpServer(
    { name: "beleglint", version },
    { instructions: "Checks and creates e-invoices (XRechnung, ZUGFeRD, Factur-X, EN 16931) with the official rules, on this computer. Never guess invoice data such as VAT categories, tax IDs or bank details: ask the user, or leave it empty with open_draft." },
  )
  const logged = (tool: string, run: () => Promise<CallToolResult>) => async () => {
    const result = await run().catch((e: unknown) => answer({ error: e instanceof Error ? e.message : String(e) }, true))
    onCall(tool, !result.isError)
    return result
  }

  server.registerTool(
    "check_invoice",
    {
      title: "Check an invoice",
      description: "Check an e-invoice with the official rules. Give the path of an XML or ZUGFeRD/Factur-X PDF file, or the XML itself. The invoice is only a pass if valid is true. If there is rulesNotInForce, beleglint has no rules for that date and used those that apply from validFrom until before validUntil: tell the user.",
      inputSchema: {
        path: z.string().optional().describe("Absolute path of a .xml or .pdf file"),
        xml: z.string().optional().describe("The invoice XML, instead of path"),
        ruleSet: z.string().optional().describe("Rule set id or id@version. Default: chosen by the invoice"),
        date: z.string().optional().describe("Use the rules in force on this day (YYYY-MM-DD). Default: issue date"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ path, xml, ruleSet, date }) =>
      logged("check_invoice", async () => {
        if ((path === undefined) === (xml === undefined)) throw new Error("Give either path or xml.")
        const input = path === undefined ? xml! : await readInvoice(path)
        const result = await engine.validate(input, { ...(ruleSet ? { ruleSet } : {}), ...(date === undefined ? {} : { date }) })
        if (!result.ok) return answer({ error: result.error }, true)
        const { valid, complete, counts, findings, omittedFindings, problems, omittedProblems, document, ruleSet: used } = result.report
        return answer({ valid, complete, ruleSet: used && `${used.id}@${used.version}`, rulesNotInForce: used?.notInForce, document, counts, findings, omittedFindings, problems, omittedProblems })
      })(),
  )

  server.registerTool(
    "create_invoice",
    {
      title: "Create an invoice",
      description:
        "Write an XRechnung 3.0 or plain EN 16931 invoice as XML and check it with the official rules. Totals are calculated. Errors name the input field. With saveTo the XML goes to a new file instead of the answer; prefer that over copying the XML. Attachments can only be links or references: this tool cannot embed files.",
      inputSchema: {
        invoice: invoiceSchema,
        syntax: z.enum(["ubl", "cii"]).default("ubl").describe("Whichever the recipient asks for"),
        profile: z.enum(["xrechnung", "en16931"]).default("xrechnung").describe("xrechnung: XRechnung 3.0, which German authorities require. en16931: plain EN 16931, which requires fewer fields. Ask the user if it is not clear."),
        saveTo: z.string().optional().describe("Absolute path of a new .xml file. Existing files are never replaced."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ invoice, syntax, profile, saveTo }) =>
      logged("create_invoice", async () => {
        const result = await engine.create(invoice, syntax, profile)
        if (result.status !== "created") return answer({ error: result.message, ...(result.status === "rejected" ? { issues: result.issues } : {}) }, true)
        const { xml, totals, issues } = result
        if (saveTo === undefined) return answer({ totals, issues, xml })
        await writeNewInvoice(saveTo, xml)
        return answer({ totals, issues, savedTo: saveTo })
      })(),
  )

  server.registerTool(
    "create_pdf",
    {
      title: "Create a ZUGFeRD PDF",
      description:
        "Make a ZUGFeRD / Factur-X PDF (PDF/A-3b) from a valid XML invoice and save it as a new file. For a new invoice, use create_invoice with syntax cii first. Either have plain pages drawn (language), or put the invoice into the user's own PDF of it (pages); nobody checks that its pages show the same as the invoice, so tell the user to compare them. A UBL invoice is converted. If that changes something, nothing is saved and the differences are returned: show them to the user, and only if they agree, call again with the returned approval as acceptDifferences.",
      inputSchema: {
        path: z.string().describe("Absolute path of the .xml invoice"),
        language: z.enum(["de", "en"]).optional().describe("Draw the pages in this language"),
        pages: z.string().optional().describe("Absolute path of the user's .pdf, instead of language. The file itself is not changed."),
        saveTo: z.string().describe("Absolute path of a new .pdf file. Existing files are never replaced."),
        acceptDifferences: z.string().optional().describe("The approval that came with the differences. Only if the user has seen them and agrees"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ path, language, pages, saveTo, acceptDifferences }) =>
      logged("create_pdf", async () => {
        if ((language === undefined) === (pages === undefined)) throw new Error("Give either language or pages.")
        checkNewPath(saveTo, ".pdf")
        const source = language === undefined ? { pdf: await readPdf(pages!) } : { language }
        const invoice = await readXml(path)
        const result = await engine.preparePdf(invoice, source)
        switch (result.status) {
          case "unchecked":
            return answer({ error: result.error }, true)
          case "invalid": {
            const { valid, complete, counts, findings, problems } = result.report
            return answer({ error: `${result.isConverted ? "Converted to CII, the invoice" : "The invoice"} ${complete ? "breaks official rules" : "could not be checked completely"}, so there is no PDF.`, valid, complete, counts, findings, problems }, true)
          }
          case "impossible":
            return answer({ error: "The invoice cannot be written as CII, which a ZUGFeRD PDF needs.", issues: result.issues, ...differencesOf(result) }, true)
          case "refused": {
            const { refused } = viewerTexts.en.convert.pdf
            const { refusal } = result
            return answer({ error: refusal.reason === "characters" ? refused.characters(refusal.characters) : refused[refusal.reason] }, true)
          }
          case "unsuitable":
            return answer({ error: result.problems.length ? "The PDF cannot be made PDF/A-3." : result.message, problems: result.problems, hint: "With language instead of pages, plain pages are drawn from the invoice." }, true)
          case "failed":
            return answer({ error: result.message }, true)
        }
        const { pdf, converted, changes, warnings } = result
        const about = converted && { ...differencesOf(converted), paymentWarnings: paymentWarnings(converted), ...(converted.specification ? { specification: converted.specification } : {}) }
        if (about && (converted.differences.length || about.paymentWarnings.length || converted.specification)) {
          if (converted.differences.length > MAX_DIFFERENCES)
            return answer({ error: "Nothing was saved. The PDF would not say the same as the original, and there are too many differences to list here. Ask the user to open the invoice in the Check tab of the beleglint app, which shows them all and can save the PDF.", ...about }, true)
          // The user agreed to what this invoice loses, not to what another one in the same place does.
          const approval = createHash("sha256").update(invoice).digest("hex").slice(0, 16)
          if (acceptDifferences !== approval)
            return answer({ error: `Nothing was saved. ${acceptDifferences === undefined ? "" : "This approval is not for the invoice as it is now. "}The PDF would not say the same as the original. Show the user what is different, and ask whether to save it anyway.`, ...about, approval }, true)
        }
        await writeNewInvoice(saveTo, pdf)
        return answer({ savedTo: saveTo, pdfa: "PDF/A-3b", changes, warnings, ...about })
      })(),
  )

  server.registerTool(
    "open_draft",
    {
      title: "Open a draft in the app",
      description: "Offer the user an invoice in the Create tab of the beleglint app, where they complete, check and save it. Any field may be missing; without seller or payment the app fills in the user's own. With a payee or another seller, also give the account that gets the money as payment; otherwise the user has to enter it. Nothing is saved, and the user decides whether to open it.",
      inputSchema: { invoice: draftSchema },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ invoice }) =>
      logged("open_draft", async () => {
        openDraft(invoice)
        return answer({ offered: true })
      })(),
  )
  return server
}
