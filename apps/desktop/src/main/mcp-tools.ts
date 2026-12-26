import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { z } from "zod"
import type { Draft } from "../shared/types.ts"
import { readInvoice, writeNewInvoice } from "./files.ts"
import { draftSchema, invoiceSchema } from "./invoice-schema.ts"
import type { Work } from "./work.ts"

export interface McpHost {
  readonly version: string
  readonly engine: Pick<Work, "validate" | "create">
  readonly openDraft: (draft: Draft) => void
  readonly onCall: (tool: string, ok: boolean) => void
}

const answer = (value: unknown, isError = false): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }], isError })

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
      description: "Check an e-invoice with the official rules. Give the path of an XML or ZUGFeRD/Factur-X PDF file, or the XML itself. The invoice is only a pass if valid is true.",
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
        const result = await engine.validate(input, { ...(ruleSet ? { ruleSet } : {}), ...(date ? { date } : {}) })
        if (!result.ok) return answer({ error: result.error }, true)
        const { valid, complete, counts, findings, omittedFindings, problems, omittedProblems, document, ruleSet: used } = result.report
        return answer({ valid, complete, ruleSet: used && `${used.id}@${used.version}`, document, counts, findings, omittedFindings, problems, omittedProblems })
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
