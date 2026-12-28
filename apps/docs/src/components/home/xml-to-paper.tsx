import { formats, iban } from "@/components/viewer/format"
import { text } from "@/components/viewer/text"
import type { Locale } from "@/lib/i18n"

/** From public/samples/valid.xml, shortened. */
const xml = `<cbc:ID>2026-0042</cbc:ID>
<cbc:IssueDate>2026-12-01</cbc:IssueDate>
<cbc:DueDate>2026-12-31</cbc:DueDate>
<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
…
<cac:PartyLegalEntity>
  <cbc:RegistrationName>Musterbüro GmbH</cbc:RegistrationName>
</cac:PartyLegalEntity>
…
<cac:PayeeFinancialAccount>
  <cbc:ID>DE02120300000000202051</cbc:ID>
</cac:PayeeFinancialAccount>
…
<cbc:PayableAmount currencyID="EUR">1297.00</cbc:PayableAmount>`

/** The sample invoice as it arrives, and as the viewer shows it. */
export function XmlToPaper({ locale, label }: { locale: Locale; label: string }) {
  const t = text[locale]
  const f = formats(locale)
  return (
    <div role="img" aria-label={label} className="grid overflow-hidden rounded-xl border bg-fd-card md:grid-cols-2">
      <pre className="overflow-hidden p-6 font-mono text-xs leading-6 text-fd-muted-foreground max-md:max-h-44 max-md:mask-b-from-50% md:self-center md:p-8">{xml}</pre>
      <div className="grid place-items-center border-fd-border p-4 max-md:border-t md:border-s md:p-10">
        <div className="w-full max-w-md bg-white p-7 shadow-[0_12px_32px_-12px_rgb(0_30_28/0.25)] ring-1 ring-black/5 md:p-9 dark:bg-[oklch(0.24_0.006_185)] dark:ring-white/10">
          <p className="border-b border-fd-foreground pb-4 text-lg font-medium">{t.invoice} 2026-0042</p>
          <p className="mt-5 text-sm text-fd-muted-foreground">{t.due}</p>
          <p className="mt-1 text-4xl font-semibold tracking-[-0.03em]">{f.money("1297", "EUR")}</p>
          <p className="mt-1 text-sm">{t.dueBy(f.date("2026-12-31"))}</p>
          <div className="mt-5 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 border-t pt-4 text-sm">
            <span className="text-fd-muted-foreground">{t.payee}</span>
            <span>Musterbüro GmbH</span>
            <span className="text-fd-muted-foreground">{t.iban}</span>
            <span>{iban("DE02120300000000202051")}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
