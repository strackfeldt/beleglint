// Pure categorization of all syntax rules (UBL-*, CII-*, FX-SCH-* and Peppol required-element rules) into
// browseable subindex categories and in-page sections. Kept free of bundler path aliases so test scripts
// can import and verify it directly in Node as well as in Next.js.
import type { Rule } from "../../scripts/generate-rules.ts"
import { localize, type Locale, type Localized } from "./i18n.ts"
import { isSyntaxRule, syntaxHelp } from "./syntax-help.ts"

export type SyntaxFamilyId = "ubl" | "cii" | "zugferd" | "peppol"

export interface SyntaxSection {
  id: string
  title: string
  rules: ReadonlyArray<Rule>
}

export interface SyntaxCategory {
  slug: string
  family: SyntaxFamilyId
  /** Short label used in compact indexes and the sidebar, e.g. "UBL-CR". */
  code: string
  title: string
  shortTitle: string
  description: string
  range: string
  rules: ReadonlyArray<Rule>
  sections: ReadonlyArray<SyntaxSection>
}

export interface SyntaxFamily {
  id: SyntaxFamilyId
  title: string
  description: string
  count: number
  categories: ReadonlyArray<SyntaxCategory>
}

interface SectionSpec {
  id: string
  title: Localized
  match: (rule: Rule, path: string) => boolean
}

interface CategorySpec {
  slug: string
  family: SyntaxFamilyId
  code: string
  title: Localized
  shortTitle: Localized
  description: Localized
  match: (rule: Rule) => boolean
  sections?: ReadonlyArray<SectionSpec>
}

export const familySpecs: ReadonlyArray<{ id: SyntaxFamilyId; title: Localized; description: Localized }> = [
  {
    id: "ubl",
    title: { en: "UBL syntax", de: "UBL-Syntax" },
    description: {
      en: "EN 16931 rules for UBL 2.1 invoices and credit notes: unsupported elements, counts, data types and attributes.",
      de: "EN-16931-Regeln für UBL-2.1-Rechnungen und -Gutschriften: nicht vorgesehene Elemente, Häufigkeiten, Datentypen und Attribute.",
    },
  },
  {
    id: "cii",
    title: { en: "CII syntax", de: "CII-Syntax" },
    description: {
      en: "EN 16931 rules for UN/CEFACT Cross Industry Invoice (CII): structure, counts, data types and attributes.",
      de: "EN-16931-Regeln für UN/CEFACT Cross Industry Invoice (CII): Struktur, Häufigkeiten, Datentypen und Attribute.",
    },
  },
  {
    id: "zugferd",
    title: { en: "ZUGFeRD syntax", de: "ZUGFeRD-Syntax" },
    description: {
      en: "Profile rules (FX-SCH-*) for ZUGFeRD MINIMUM, BASIC WL, BASIC and EXTENDED: required elements, allowed codes and unsupported elements.",
      de: "Profilregeln (FX-SCH-*) für ZUGFeRD MINIMUM, BASIC WL, BASIC und EXTENDED: Pflichtelemente, erlaubte Codes und nicht vorgesehene Elemente.",
    },
  },
  {
    id: "peppol",
    title: { en: "Peppol syntax", de: "Peppol-Syntax" },
    description: {
      en: "Peppol BIS Billing 3 rules requiring elements to appear exactly once in UBL invoices and credit notes.",
      de: "Regeln von Peppol BIS Billing 3 für Elemente, die in UBL-Rechnungen und -Gutschriften genau einmal vorkommen müssen.",
    },
  },
]

const ublCrSections: ReadonlyArray<SectionSpec> = [
  {
    id: "invoice-lines",
    title: { en: "Invoice lines", de: "Positionen" },
    match: (_r, p) =>
      /^cac:(InvoiceLine|CreditNoteLine)\b/.test(p) ||
      /^(cac:BuyersItemIdentification|cac:SellersItemIdentification|cac:Price|cac:ClassifiedTaxCategory)\b/.test(p),
  },
  {
    id: "references",
    title: { en: "Document references", de: "Dokumentverweise" },
    match: (_r, p) =>
      /^cac:(BillingReference|OrderReference|DespatchDocumentReference|ReceiptDocumentReference|OriginatorDocumentReference|ContractDocumentReference|AdditionalDocumentReference|StatementDocumentReference|ProjectReference)\b/.test(p),
  },
  {
    id: "seller",
    title: { en: "Seller", de: "Verkäufer" },
    match: (_r, p) => /^cac:(AccountingSupplierParty|SellerSupplierParty)\b/.test(p),
  },
  {
    id: "buyer",
    title: { en: "Buyer", de: "Käufer" },
    match: (_r, p) => /^cac:(AccountingCustomerParty|BuyerCustomerParty)\b/.test(p),
  },
  {
    id: "payee-and-tax-representative",
    title: { en: "Payee and tax representative", de: "Zahlungsempfänger und Steuervertreter" },
    match: (_r, p) => /^cac:(PayeeParty|TaxRepresentativeParty)\b/.test(p),
  },
  {
    id: "delivery",
    title: { en: "Delivery", de: "Lieferung" },
    match: (_r, p) => /^cac:(Delivery|DeliveryTerms)\b/.test(p),
  },
  {
    id: "payment",
    title: { en: "Payment", de: "Zahlung" },
    match: (_r, p) =>
      /^cac:(PaymentMeans|PaymentTerms|PaymentMandate|PrepaidPayment|PaymentExchangeRate|PaymentAlternativeExchangeRate|FinancialInstitution|CardAccount)\b/.test(p) ||
      /^cbc:PrimaryAccountNumberID\b/.test(p),
  },
  {
    id: "allowances-and-vat",
    title: { en: "Allowances, charges and VAT", de: "Nachlässe, Zuschläge und Umsatzsteuer" },
    match: (_r, p) =>
      /^cac:(AllowanceCharge|TaxTotal|WithholdingTaxTotal|LegalMonetaryTotal|TaxExchangeRate|PricingExchangeRate|TaxCategory)\b/.test(p) ||
      /^cbc:AllowanceChargeReasonCode\b/.test(p),
  },
  {
    id: "document-and-general",
    title: { en: "Document and general", de: "Dokument und allgemein" },
    match: () => true,
  },
]
const ublCrOrder = [
  "document-and-general",
  "references",
  "seller",
  "buyer",
  "payee-and-tax-representative",
  "delivery",
  "payment",
  "allowances-and-vat",
  "invoice-lines",
]

const ciiSections: ReadonlyArray<SectionSpec> = [
  {
    id: "invoice-lines",
    title: { en: "Invoice lines", de: "Positionen" },
    match: (_r, p) => p.includes("IncludedSupplyChainTradeLineItem") || p.includes("GrossPriceProductTradePrice"),
  },
  {
    id: "settlement",
    title: { en: "Settlement (payment, VAT and totals)", de: "Abrechnung (Zahlung, Umsatzsteuer und Summen)" },
    match: (_r, p) =>
      p.includes("ApplicableHeaderTradeSettlement") ||
      p.includes("SpecifiedTradeAllowanceCharge") ||
      p.includes("SpecifiedTradeSettlementPaymentMeans"),
  },
  {
    id: "agreement",
    title: { en: "Trade agreement (parties and references)", de: "Vertrag, Parteien und Verweise" },
    match: (_r, p) => p.includes("ApplicableHeaderTradeAgreement"),
  },
  {
    id: "delivery",
    title: { en: "Delivery", de: "Lieferung" },
    match: (_r, p) => p.includes("ApplicableHeaderTradeDelivery"),
  },
  {
    id: "document-and-context",
    title: { en: "Document and context", de: "Dokument und Kontext" },
    match: () => true,
  },
]
const ciiOrder = ["document-and-context", "agreement", "delivery", "settlement", "invoice-lines"]

const ciiDtSections: ReadonlyArray<SectionSpec> = [
  {
    id: "tax-details",
    title: { en: "Tax details", de: "Steuerangaben" },
    match: (_r, p) => p.includes("TradeTax") || p.includes("CategoryCode"),
  },
  {
    id: "postal-addresses",
    title: { en: "Postal addresses", de: "Anschriften" },
    match: (_r, p) => p.includes("PostalTradeAddress"),
  },
  {
    id: "referenced-documents",
    title: { en: "Referenced documents and attachments", de: "Referenzierte Dokumente und Anhänge" },
    match: (_r, p) => p.includes("ReferencedDocument") || p.includes("BinaryObject"),
  },
  {
    id: "amounts-and-dates",
    title: { en: "Amounts, quantities, periods and dates", de: "Beträge, Mengen, Zeiträume und Daten" },
    match: (_r, p) => p.includes("Amount") || p.includes("Quantity") || p.includes("DateTime") || p.includes("BillingSpecifiedPeriod"),
  },
  {
    id: "identifiers-and-codes",
    title: { en: "Identifiers and codes", de: "Kennungen und Codes" },
    match: () => true,
  },
]
const ciiDtOrder = ["identifiers-and-codes", "referenced-documents", "tax-details", "amounts-and-dates", "postal-addresses"]

const peppolSections: ReadonlyArray<SectionSpec> = [
  {
    id: "ubl-invoice",
    title: { en: "UBL invoice", de: "UBL-Rechnung" },
    match: (r) => r.severities.some((s) => s.ruleSets.some((key) => key.includes("-ubl-invoice@"))),
  },
  {
    id: "ubl-credit-note",
    title: { en: "UBL credit note", de: "UBL-Gutschrift" },
    match: () => true,
  },
]
const peppolOrder = ["ubl-invoice", "ubl-credit-note"]

const sectionOrders: Record<string, ReadonlyArray<string>> = {
  "ubl-cr": ublCrOrder,
  "cii-sr": ciiOrder,
  "cii-dt": ciiDtOrder,
  "zugferd-elements": ciiOrder,
  "zugferd-codes": ciiOrder,
  "zugferd-unsupported": ciiOrder,
  peppol: peppolOrder,
}

export const categorySpecs: ReadonlyArray<CategorySpec> = [
  {
    slug: "ubl-cr",
    family: "ubl",
    code: "UBL-CR",
    title: { en: "UBL: unsupported elements", de: "UBL: nicht vorgesehene Elemente" },
    shortTitle: { en: "Unsupported elements", de: "Nicht vorgesehene Elemente" },
    description: {
      en: "Elements and attributes that EN 16931 does not use in UBL invoices and credit notes.",
      de: "Elemente und Attribute, die EN 16931 in UBL-Rechnungen und -Gutschriften nicht verwendet.",
    },
    match: (r) => r.id.startsWith("UBL-CR-"),
    sections: ublCrSections,
  },
  {
    slug: "ubl-sr",
    family: "ubl",
    code: "UBL-SR",
    title: { en: "UBL: structure and counts", de: "UBL: Struktur und Anzahl" },
    shortTitle: { en: "Structure and counts", de: "Struktur und Anzahl" },
    description: {
      en: "How often elements may occur and which elements belong together in UBL.",
      de: "Wie oft Elemente vorkommen dürfen und welche Elemente in UBL zusammengehören.",
    },
    match: (r) => r.id.startsWith("UBL-SR-"),
  },
  {
    slug: "ubl-dt",
    family: "ubl",
    code: "UBL-DT",
    title: { en: "UBL: data types and attributes", de: "UBL: Datentypen und Attribute" },
    shortTitle: { en: "Data types and attributes", de: "Datentypen und Attribute" },
    description: {
      en: "Decimal places, required attachment attributes and unsupported attributes in UBL.",
      de: "Nachkommastellen, Pflichtattribute an Anhängen und nicht vorgesehene Attribute in UBL.",
    },
    match: (r) => r.id.startsWith("UBL-DT-"),
  },
  {
    slug: "cii-sr",
    family: "cii",
    code: "CII-SR",
    title: { en: "CII: elements and structure", de: "CII: Elemente und Struktur" },
    shortTitle: { en: "Elements and structure", de: "Elemente und Struktur" },
    description: {
      en: "Unsupported elements and allowed element counts in CII invoices.",
      de: "Nicht vorgesehene Elemente und erlaubte Häufigkeiten in CII-Rechnungen.",
    },
    match: (r) => r.id.startsWith("CII-SR-"),
    sections: ciiSections,
  },
  {
    slug: "cii-dt",
    family: "cii",
    code: "CII-DT",
    title: { en: "CII: data types and attributes", de: "CII: Datentypen und Attribute" },
    shortTitle: { en: "Data types and attributes", de: "Datentypen und Attribute" },
    description: {
      en: "Attributes, date format, tax details and postal address elements in CII.",
      de: "Attribute, Datumsformat, Steuerangaben und Elemente von Anschriften in CII.",
    },
    match: (r) => r.id.startsWith("CII-DT-"),
    sections: ciiDtSections,
  },
  {
    slug: "zugferd-elements",
    family: "zugferd",
    code: "FX-SCH-A",
    title: { en: "ZUGFeRD: required elements and counts", de: "ZUGFeRD: Pflichtelemente und Anzahl" },
    shortTitle: { en: "Required elements and counts", de: "Pflichtelemente und Anzahl" },
    description: {
      en: "Required elements, required attributes and cardinality rules across ZUGFeRD profiles.",
      de: "Pflichtelemente, Pflichtattribute und Häufigkeitsregeln in den ZUGFeRD-Profilen.",
    },
    match: (r) => r.id.startsWith("FX-SCH-A-") && !r.codes,
    sections: ciiSections,
  },
  {
    slug: "zugferd-codes",
    family: "zugferd",
    code: "FX-SCH-A",
    title: { en: "ZUGFeRD: allowed codes", de: "ZUGFeRD: erlaubte Codes" },
    shortTitle: { en: "Allowed codes", de: "Erlaubte Codes" },
    description: {
      en: "Code lists and fixed values checked in ZUGFeRD profiles.",
      de: "Codelisten und feste Werte, die in den ZUGFeRD-Profilen geprüft werden.",
    },
    match: (r) => r.id.startsWith("FX-SCH-A-") && Boolean(r.codes),
    sections: ciiSections,
  },
  {
    slug: "zugferd-unsupported",
    family: "zugferd",
    code: "FX-SCH-R",
    title: { en: "ZUGFeRD: unsupported elements", de: "ZUGFeRD: nicht vorgesehene Elemente" },
    shortTitle: { en: "Unsupported elements", de: "Nicht vorgesehene Elemente" },
    description: {
      en: "Elements and attributes that a ZUGFeRD profile does not allow.",
      de: "Elemente und Attribute, die ein ZUGFeRD-Profil nicht erlaubt.",
    },
    match: (r) => r.id.startsWith("FX-SCH-R-"),
    sections: ciiSections,
  },
  {
    slug: "peppol",
    family: "peppol",
    code: "PEPPOL-EN16931",
    title: { en: "Peppol: required elements", de: "Peppol: Pflichtelemente" },
    shortTitle: { en: "Required elements", de: "Pflichtelemente" },
    description: {
      en: "Elements that must appear exactly once in Peppol BIS Billing UBL invoices and credit notes.",
      de: "Elemente, die in Rechnungen und Gutschriften nach Peppol BIS Billing genau einmal vorkommen müssen.",
    },
    match: (r) => r.once !== undefined,
    sections: peppolSections,
  },
]

export const syntaxCategorySlugs = categorySpecs.map((spec) => spec.slug)

const primaryPath = (rule: Rule) => {
  const path = syntaxHelp(rule).paths[0] ?? ""
  return rule.id.startsWith("UBL-") ? path.replace(/^\/(ubl:Invoice|cn:CreditNote)\//, "").replace(/^\/\//, "") : path
}

interface BuiltCategory {
  spec: CategorySpec
  rules: ReadonlyArray<Rule>
  range: string
  sections: ReadonlyArray<{ id: string; title: Localized; rules: ReadonlyArray<Rule> }>
}

export function buildSyntaxCatalog(allRules: ReadonlyArray<Rule>) {
  const syntaxRules = allRules.filter(isSyntaxRule)
  const assigned = new Set<string>()
  const builtCategories: BuiltCategory[] = categorySpecs.map((spec) => {
    const list = syntaxRules.filter((r) => !assigned.has(r.id) && spec.match(r))
    for (const r of list) assigned.add(r.id)
    const range = list.length > 1 ? `${list[0]!.id}–${list.at(-1)!.id}` : (list[0]?.id ?? "")
    let sections: ReadonlyArray<{ id: string; title: Localized; rules: ReadonlyArray<Rule> }>
    if (!spec.sections) {
      sections = [{ id: spec.slug, title: spec.title, rules: list }]
    } else {
      const buckets = new Map<string, { spec: SectionSpec; rules: Rule[] }>()
      for (const r of list) {
        const path = primaryPath(r)
        const sec = spec.sections.find((s) => s.match(r, path))!
        const entry = buckets.get(sec.id) ?? { spec: sec, rules: [] }
        entry.rules.push(r)
        buckets.set(sec.id, entry)
      }
      const order = sectionOrders[spec.slug] ?? []
      sections = [...buckets.values()]
        .sort((a, b) => order.indexOf(a.spec.id) - order.indexOf(b.spec.id))
        .map(({ spec: sec, rules: secRules }) => ({ id: sec.id, title: sec.title, rules: secRules }))
    }
    return { spec, rules: list, range, sections }
  })
  const missed = syntaxRules.filter((r) => !assigned.has(r.id))
  if (missed.length) throw new Error(`Unclassified syntax rules: ${missed.map((r) => r.id).join(", ")}`)

  const categoryBySlug = new Map(builtCategories.map((c) => [c.spec.slug, c]))
  const ruleLocation = new Map<string, { category: BuiltCategory; sectionId?: string; sectionTitle?: Localized }>()
  for (const cat of builtCategories) {
    const multi = cat.sections.length > 1
    for (const sec of cat.sections) {
      for (const r of sec.rules) {
        ruleLocation.set(r.id, { category: cat, ...(multi ? { sectionId: sec.id, sectionTitle: sec.title } : {}) })
      }
    }
  }

  const localizeCategory = (cat: BuiltCategory, locale: Locale): SyntaxCategory => ({
    slug: cat.spec.slug,
    family: cat.spec.family,
    code: cat.spec.code,
    title: cat.spec.title[locale],
    shortTitle: cat.spec.shortTitle[locale],
    description: cat.spec.description[locale],
    range: cat.range,
    rules: cat.rules,
    sections: cat.sections.map((s) => ({ id: s.id, title: s.title[locale], rules: s.rules })),
  })

  return {
    syntaxRules,
    syntaxCategories: (locale: Locale): SyntaxCategory[] => builtCategories.map((c) => localizeCategory(c, locale)),
    getSyntaxCategory: (slug: string, locale: Locale): SyntaxCategory | undefined => {
      const cat = categoryBySlug.get(slug)
      return cat && localizeCategory(cat, locale)
    },
    syntaxFamilies: (locale: Locale): SyntaxFamily[] =>
      familySpecs.map((spec) => {
        const categories = builtCategories.filter((c) => c.spec.family === spec.id).map((c) => localizeCategory(c, locale))
        return {
          id: spec.id,
          title: spec.title[locale],
          description: spec.description[locale],
          count: categories.reduce((sum, c) => sum + c.rules.length, 0),
          categories,
        }
      }),
    syntaxRuleLocation: (id: string, locale: Locale) => {
      const loc = ruleLocation.get(id)
      if (!loc) return undefined
      const slug = loc.category.spec.slug
      return {
        slug,
        categoryTitle: loc.category.spec.title[locale],
        url: localize(locale, `/rules/syntax/${slug}${loc.sectionId ? `#${loc.sectionId}` : ""}`),
        categoryUrl: localize(locale, `/rules/syntax/${slug}`),
        ...(loc.sectionId ? { sectionId: loc.sectionId, sectionTitle: loc.sectionTitle![locale] } : {}),
      }
    },
  }
}
