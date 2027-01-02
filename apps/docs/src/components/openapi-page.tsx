"use client"
import { createOpenAPIPage } from "fumadocs-openapi/ui"
import { createCodeUsageGeneratorRegistry } from "fumadocs-openapi/requests/generators"

export const OpenAPIPage = createOpenAPIPage({
  // Without a form that sends requests: this website uploads no invoices, and its privacy policy says so.
  playground: { enabled: false },
  // Only the samples of lib/api-reference.ts.
  codeUsages: createCodeUsageGeneratorRegistry(),
  generateTypeScriptDefinitions: false,
})
