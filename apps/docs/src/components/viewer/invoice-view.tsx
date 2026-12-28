// The invoice as a sheet of paper. It shows every value that the file states: scripts/check-viewer.ts
// renders many invoices and looks for each one.
import { useEffect, useState, type ReactNode, type Ref } from "react"
import { flushSync } from "react-dom"
import type { ReadResult, ReceivedAdjustment, ReceivedAttachment, ReceivedBankAccount, ReceivedInvoice, ReceivedLine, ReceivedPayment, ReceivedVat, UnmappedContent } from "beleglint/read"
import type { Locale } from "@/lib/i18n"
import { daysAfter, formats, iban, isNegative, isPositive, opposite, percentage, sameNumber, type Formats } from "./format"
import { dateIn, isSeller, paymentFacts, placeOf, type Doubt, type PaymentFacts, type Topic } from "./payment"
import { codeInWords, kindOf, own, pathOf, termOf, text, unitOf, type ViewerText } from "./text"
import { safeFileName, save, webAddress } from "./untrusted"

interface Words {
  readonly locale: Locale
  readonly t: ViewerText
  readonly f: Formats
  /** For a value that every invoice needs. */
  readonly missing: ReactNode
}
type Fact = readonly [label: string, value: ReactNode] | undefined | false

/** Entries at the end that are shown at once; a hostile file could have a million. */
const SHOWN = 1000
/** Entries of one doubt in the panel at the top. The others are only at the end. */
const DOUBTS = 8
const REST = "viewer-rest"

interface Props {
  readonly result: ReadResult
  readonly name: string
  readonly locale: Locale
  readonly heading?: Ref<HTMLHeadingElement>
  /** Saves an attached file; without it, the browser downloads the file. */
  readonly onSave?: (name: string, content: Uint8Array) => void
}

export function InvoiceView({ result, name, locale, heading, onSave = save }: Props) {
  const t = text[locale]
  const f = formats(locale)
  const { document, invoice, totals, unmapped } = result
  // A value that the file states twice, or in a wrong form, is not simply missing.
  const isUnclear = unmapped.some((u) => u.reason !== "no-field")
  const missing = isUnclear ? (
    <a href={`#${REST}`} className="missing">
      {t.unclear}
    </a>
  ) : (
    <span className="missing">{t.missing}</span>
  )
  const words: Words = { locale, t, f, missing }
  const facts = paymentFacts(result)

  return (
    <article className="paper" aria-labelledby="viewer-title">
      <header>
        <div className="title">
          <h2 id="viewer-title" ref={heading} tabIndex={-1}>
            {kindOf(invoice.typeCode, facts.direction, locale)} <span className="number">{invoice.number ?? missing}</span>
          </h2>
          <Facts items={references(invoice, words)} />
        </div>
        <div className="letterhead">
          <Address label={t.from} name={invoice.seller?.name} address={invoice.seller?.address} words={words} />
          <Address label={t.to} name={invoice.buyer?.name} address={invoice.buyer?.address} words={words} />
        </div>
      </header>

      <Payment result={result} facts={facts} words={words} />
      <Lines result={result} words={words} />
      <Totals result={result} words={words} />
      <Notes notes={invoice.notes} words={words} />
      <Attachments attachments={invoice.attachments} words={words} onSave={onSave} />
      {document.otherFiles && (
        <Section title={t.otherFiles} hint={t.otherFilesHint}>
          <ul>
            {document.otherFiles.map((file, i) => (
              <li key={i}>
                <bdi>{file}</bdi>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Parties invoice={invoice} words={words} />
      {unmapped.length > 0 && <Rest unmapped={unmapped} words={words} />}

      <footer>
        <Facts
          items={[
            [t.syntax, t.syntaxes[document.syntax]],
            [t.specification, document.specificationId],
            [t.process, invoice.businessProcess],
          ]}
        />
        <p>{t.original(name, document.attachment)}</p>
      </footer>
    </article>
  )
}

function Section({ title, hint, id, children, className }: { title: string; hint?: string; id?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={className}>
      <h3>{title}</h3>
      {hint && <p className="hint">{hint}</p>}
      {children}
    </section>
  )
}

function Facts({ items, className }: { items: ReadonlyArray<Fact>; className?: string }) {
  const stated = items.filter((item) => item !== undefined && item !== false && item[1] !== undefined && item[1] !== false)
  if (!stated.length) return null
  return (
    <dl className={className}>
      {(stated as ReadonlyArray<Exclude<Fact, undefined | false>>).map(([label, value], i) => (
        <div key={i}>
          <dt>{label}</dt>
          <dd>{typeof value === "string" ? <bdi>{value}</bdi> : value}</dd>
        </div>
      ))}
    </dl>
  )
}

const joined = (...parts: ReadonlyArray<string | undefined | false>) => parts.filter(Boolean).join(", ") || undefined

const identifier = (id: { readonly value?: string; readonly scheme?: string } | undefined, t: ViewerText) =>
  id && (id.scheme === undefined ? id.value : `${id.value ?? ""} (${t.scheme(id.scheme)})`.trim())

const periodOf = (period: { readonly start?: string; readonly end?: string } | undefined, { t, f }: Words) =>
  period && (period.start || period.end) ? t.range(period.start && f.date(period.start), period.end && f.date(period.end)) : undefined

function Address({ label, name, address, words: { f, missing } }: { label: string; name: string | undefined; address: NonNullable<ReceivedInvoice["seller"]>["address"]; words: Words }) {
  return (
    <div className="address">
      <p className="label">{label}</p>
      <p className="name">{name ?? missing}</p>
      <AddressLines address={address} f={f} />
    </div>
  )
}

function AddressLines({ address: a, f }: { address: NonNullable<ReceivedInvoice["seller"]>["address"]; f: Formats }) {
  if (!a) return null
  const lines = [a.line1, a.line2, a.line3, [a.postalCode, a.city].filter(Boolean).join(" "), a.subdivision, a.country && f.country(a.country)].filter(Boolean)
  return (
    <>
      {lines.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </>
  )
}

/** Another document by its number, with the line in it and its date. */
const documentOf = (reference: ReceivedInvoice["lines"][number]["deliveryNoteReference"], { t, f, missing }: Words) =>
  reference && (
    <>
      <bdi>{reference.number ?? missing}</bdi>
      {reference.lineId && t.documentLine(reference.lineId)}
      {reference.issueDate && ` ${t.dated(f.date(reference.issueDate))}`}
    </>
  )

/** What someone needs to file the invoice and to match it with an order. */
const references = (invoice: ReceivedInvoice, words: Words): Fact[] => {
  const { t, f, missing } = words
  return [
    [t.issued, invoice.issueDate ? f.date(invoice.issueDate) : missing],
    [t.delivered, invoice.delivery?.date && f.date(invoice.delivery.date)],
    [t.period, periodOf(invoice.period, words)],
    [t.yourReference, invoice.buyerReference],
    [t.order, invoice.orderReference],
    [t.salesOrder, invoice.salesOrderReference],
    [t.contract, invoice.contractReference],
    [t.project, invoice.projectReference],
    [t.tender, invoice.tenderReference],
    [t.despatch, invoice.despatchAdviceReference],
    [t.receiving, invoice.receivingAdviceReference],
    [t.deliveryNote, documentOf(invoice.deliveryNoteReference, words)],
    [t.object, identifier(invoice.invoicedObject, t)],
    [t.booking, invoice.accountingReference],
    [t.taxPoint, invoice.taxPointDate && f.date(invoice.taxPointDate)],
    [t.taxPoint, invoice.taxPointEvent && t.taxPointEvent[invoice.taxPointEvent]],
    ...(invoice.precedingInvoices ?? []).map((preceding): Fact => [t.preceding, documentOf(preceding, words)]),
  ]
}

// ---------------------------------------------------------------------------------------------

/**
 * How much, until when, to whom: the reason why most people open an invoice. What the file says in two
 * ways is never stated as a fact here, and nothing takes its place.
 */
function Payment({ result, facts: { doubts, direction, withoutClaim, debt, lacksPayee, owes, termsUnclear }, words }: { result: ReadResult; facts: PaymentFacts; words: Words }) {
  const { invoice, totals } = result
  const { t, f, missing } = words
  const { payee, payment } = invoice
  const { due } = totals
  const isSure = (topic: Topic) => !doubts[topic] || doubts[topic].kind === "also"
  const sum = due === undefined || !isSure("amount") ? undefined : f.money(due, invoice.currency)
  const payeeFacts: Fact[] = payee ? [[t.identifier, identifier(payee.identifier, t)], [t.registration, identifier(payee.registrationId, t)]] : []
  const isOther = payee !== undefined && !isSeller(invoice)
  // Only if nothing in the file says otherwise.
  const seller = !payee && !doubts.payee && owes ? invoice.seller?.name : undefined
  const ways = payment ? waysToPay(payment, seller, words) : []
  const wrongDiscounts = conflictingDiscounts(result)
  const doubt = (topic: Topic, read: ReadonlyArray<Fact> = []) => doubts[topic] && <Doubtful topic={topic} doubt={doubts[topic]} read={read} words={words} />
  return (
    <section className="pay" aria-label={t.payBy}>
      <div className="due">
        <p className="label">{t.due}</p>
        <p className={sum === undefined || sum.length > 13 ? "sum long" : "sum"}>{sum ?? (isSure("amount") ? missing : <span className="missing">{t.contradictory}</span>)}</p>
        {doubt("amount", [[t.due, due !== undefined && f.money(due, invoice.currency)]])}
        {invoice.currency === undefined && sum !== undefined && (
          <p>
            {t.currency}: {missing}
          </p>
        )}
        {isSure("due") && <p>{invoice.dueDate ? (withoutClaim ? t.dueInFile : t.dueBy)(f.date(invoice.dueDate)) : doubts.due ? null : t.noDueDate}</p>}
        {doubt("due", [[t.dueDate, invoice.dueDate && f.date(invoice.dueDate)]])}
        {doubt("kind", [[t.syntax, result.document.syntax !== "cii" && t.syntaxes[result.document.syntax]], [t.kind, invoice.typeCode && codeInWords(invoice.typeCode, words.locale)]])}
        {direction === undefined && !doubts.kind && <p className="aside doubt">{t.directionUnknown}</p>}
        {sum !== undefined && due !== undefined && !isPositive(due) && !isNegative(due) && <p className="aside">{t.nothingDue}</p>}
        {debt && due !== undefined && <p className="aside">{t.owed[debt.debtor](isNegative(due) ? f.money(opposite(due), invoice.currency) : undefined, debt.toPayee)}</p>}
        {withoutClaim && <p className="aside">{t.noClaim}</p>}
      </div>
      <div className="how-to-pay">
        {payment?.method === "sepa-direct-debit" && owes && isSure("account") && <p className="strong">{t.collected}</p>}
        {doubt("payee", isSure("payee") ? [] : [[t.payee, payee?.name], ...payeeFacts])}
        {payee && isSure("payee") && isOther && owes !== false && (
          <div className="payee">
            <p className="strong">{owes ? t.otherPayee : t.payeeNamed}</p>
            <p className="name">{payee.name ?? missing}</p>
            <Facts items={payeeFacts} />
            <p>{t.otherPayeeHint(invoice.seller?.name ?? t.seller)}</p>
          </div>
        )}
        {payee && isSure("payee") && (!isOther || owes === false) && <Facts items={[[t.payee, payee.name ?? missing], ...payeeFacts]} />}
        {lacksPayee && <Facts items={[[t.payee, missing]]} />}
        {isSure("account") ? payment ? <Facts items={ways} /> : !doubts.account && <p>{t.noPayment}</p> : null}
        {doubt("account", isSure("account") ? [] : ways)}
        <Facts items={(invoice.paymentDiscounts ?? []).map((d): Fact => [t.discount, discountIn(d, result, words)])} />
        {wrongDiscounts.slice(0, DOUBTS).map((u, i) => (
          <p key={i} className="aside doubt">
            {t.discountConflict(f.money(u.value, u.attributes?.currencyID ?? invoice.currency))}
          </p>
        ))}
        <Facts items={[[t.terms, termsUnclear ? missing : invoice.paymentTerms && <span className="text">{invoice.paymentTerms}</span>]]} />
      </div>
    </section>
  )
}

/** What the file says about one topic besides, or instead of, what was read. */
function Doubtful({ topic, doubt: { entries, kind }, read, words }: { topic: Topic; doubt: Doubt; read: ReadonlyArray<Fact>; words: Words }) {
  const { t } = words
  const seen = new Set<string>()
  const all = entries.flatMap((u): Array<readonly [string, string]> => {
    const entry = doubtOf(topic, u, words)
    const key = entry.join("\n")
    return seen.has(key) ? [] : (seen.add(key), [entry])
  })
  // Who it is comes before the address.
  if (topic === "payee") all.sort(([a], [b]) => Number(b.endsWith("Name") || b.endsWith("name")) - Number(a.endsWith("Name") || a.endsWith("name")))
  const isAlso = kind === "also"
  return (
    <div className={isAlso ? "also" : "payee"}>
      <p className={isAlso ? "label" : "strong"}>{isAlso ? t.also : t[kind][topic]}</p>
      <Facts items={[...(isAlso ? [] : read), ...all.slice(0, DOUBTS)]} />
      <p>
        {!isAlso && (topic === "payee" || topic === "account") && `${t.askSeller} `}
        <a href={`#${REST}`}>{all.length > DOUBTS ? t.moreEntries(all.length - DOUBTS) : t.compare}</a>
      </p>
    </div>
  )
}

const doubtOf = (topic: Topic, u: UnmappedContent, { t, f, locale }: Words): readonly [label: string, value: string] => {
  const place = placeOf(u.location)
  const value = u.value.trim()
  const label = termOf(u.term, locale) ?? pathOf(u.location, locale).at(-1) ?? u.location
  if (topic === "kind") return [t.kind, codeInWords(value, locale)]
  if (/Amount$/.test(place)) return [topic === "amount" ? t.due : label, f.money(value, u.attributes?.currencyID)]
  if (topic === "amount") return [t.currency, value]
  if (topic === "due") return [t.dueDate, f.date(dateIn(value))]
  if (/^PaymentMeans\/PaymentMeansCode$|PaymentMeans\/TypeCode$/.test(place)) return [t.payBy, own(t.codes, value) ? `${t.codes[value]} (${t.code(value)})` : t.code(value)]
  if (/^(PaymentReference|PaymentMeans\/PaymentID)$/.test(place)) return [t.paymentReference, value]
  return [label, /^[A-Z]{2}\d{2}[A-Z\d]+$/.test(value) && (u.term === "BT-84" || u.term === "BT-91") ? iban(value) : value]
}

const accountFacts = ({ iban: number, accountId, bic, accountName }: ReceivedBankAccount, t: ViewerText): Fact[] => [
  [t.accountName, accountName],
  [t.iban, number && <span className="iban">{iban(number)}</span>],
  [t.account, accountId],
  [t.bic, bic],
]

/** Amounts of discounts that contradict the percentage beside them. */
const conflictingDiscounts = ({ unmapped }: ReadResult) => unmapped.filter((u) => u.reason === "conflict" && placeOf(u.location) === "SpecifiedTradePaymentTerms/ApplicableTradePaymentDiscountTerms/ActualDiscountAmount")

/** With the last day and the amount if they follow from what the file says. */
const discountIn = ({ percent, amount, baseAmount, days, until }: NonNullable<ReceivedInvoice["paymentDiscounts"]>[number], result: ReadResult, { t, f }: Words) => {
  const { invoice, totals } = result
  const money = (value: string | undefined) => (value === undefined ? undefined : f.money(value, invoice.currency))
  const base = baseAmount ?? totals.due
  const last = until ?? (days === undefined || invoice.issueDate === undefined ? undefined : daysAfter(invoice.issueDate, Number(days)))
  return t.discounted({
    percent: percent === undefined ? undefined : `${f.number(percent)}${f.percent}`,
    amount: money(amount ?? (percent === undefined || base === undefined || conflictingDiscounts(result).length ? undefined : percentage(percent, base))),
    base: baseAmount === undefined || (totals.due !== undefined && sameNumber(baseAmount, totals.due)) ? undefined : money(baseAmount),
    days,
    until: last && f.date(last),
  })
}

const waysToPay = (payment: ReceivedPayment, seller: string | undefined, { t, missing }: Words): Fact[] => {
  const { method, code } = payment
  const known = code === undefined ? undefined : own(t.codes, code)
  const isUsual = method === "transfer" ? code === "30" : method === "card" ? code === "48" : false
  const way = known ?? (code === undefined || isUsual ? t.method[method] : `${t.method[method]} (${t.code(code)})`)
  return [
    method !== "sepa-direct-debit" && seller !== undefined && [t.payee, seller],
    [t.payBy, joined(way, payment.text)],
    ...(method === "transfer" ? accountFacts(payment, t) : []),
    ...(method === "transfer" && !payment.iban && !payment.accountId ? [[t.account, missing] as Fact] : []),
    ...(method === "card" ? ([[t.card, payment.cardNumber && t.cardEnds(payment.cardNumber)], [t.cardholder, payment.cardholder]] as Fact[]) : []),
    ...(method === "sepa-direct-debit"
      ? ([
          [t.debtorIban, payment.debtorIban && <span className="iban">{iban(payment.debtorIban)}</span>],
          [t.mandate, payment.mandateId],
          [t.creditorId, payment.creditorId && [payment.creditorId, payment.creditorIdOwner && t.creditorOwner[payment.creditorIdOwner]].filter(Boolean).join(" ")],
        ] as Fact[])
      : []),
    [t.paymentReference, payment.reference],
    ...(method === "transfer" ? (payment.furtherAccounts ?? []).map((account): Fact => [t.furtherAccount, <Facts key="account" items={accountFacts(account, t)} />]) : []),
  ]
}

// ---------------------------------------------------------------------------------------------

const vatOf = (vat: ReceivedVat | undefined, { t, f }: Words) => {
  if (!vat) return undefined
  const rate = "rate" in vat && vat.rate !== undefined ? `${f.number(vat.rate)}${f.percent}` : undefined
  const name = vat.category === "S" ? undefined : (own(t.shortCategories, vat.category) ?? own(t.categories, vat.category) ?? t.category(vat.category))
  return joined(rate, name)
}

/** Why there is no VAT, unless the table of rates says it for all of them. */
const exemptionOf = (vat: ReceivedVat | undefined, { vatBreakdown }: ReadResult["totals"]) => {
  const isKnown = (key: "exemptionReason" | "exemptionCode", value: string | undefined) => vatBreakdown.some((v) => v[key] === value)
  if (!vat) return undefined
  const { exemptionReason, exemptionCode } = vat as { readonly exemptionReason?: string; readonly exemptionCode?: string }
  return joined(!isKnown("exemptionReason", exemptionReason) && exemptionReason, !isKnown("exemptionCode", exemptionCode) && exemptionCode)
}

const adjustmentOf = (a: ReceivedAdjustment, currency: string | undefined, { t, f }: Words) => {
  const [percent, base] = ["percent" in a ? a.percent : undefined, "baseAmount" in a ? a.baseAmount : undefined]
  return {
    reason: joined(a.reason, a.reasonCode && t.code(a.reasonCode)),
    basis: percent !== undefined && base !== undefined ? t.percentOf(f.number(percent), f.money(base, currency)) : undefined,
    amount: "amount" in a ? a.amount : percent !== undefined && base !== undefined ? percentage(percent, base) : undefined,
  }
}

/** What an amount does to the sum: something taken off gets a minus, and if it is negative, it is added. */
const signed = (sign: string, amount: string, currency: string | undefined, { f }: Words) => {
  const effect = sign === "−" && (isPositive(amount) || isNegative(amount)) ? opposite(amount) : amount
  return `${sign && isPositive(effect) ? "+" : ""}${f.money(effect, currency)}`
}
/** The amount as it is in the file, if it has the other sign there. */
const statedAs = (sign: string, amount: string | undefined, currency: string | undefined, { t, f }: Words) => (sign === "−" && isNegative(amount) ? t.stated(f.money(amount!, currency)) : undefined)

function Lines({ result, words }: { result: ReadResult; words: Words }) {
  const { invoice, totals } = result
  const { t, f, missing, locale } = words
  if (!invoice.lines.length) return <p className="none">{t.noLines}</p>
  return (
    // The roles keep the meaning of a table where CSS lays out its rows as blocks.
    <table className="lines" role="table">
      <thead role="rowgroup">
        <tr role="row">
          {(["position", "item", "quantity", "price", "vat", "net"] as const).map((column) => (
            <th key={column} role="columnheader" scope="col" className={column}>
              {t[column]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {invoice.lines.map((line, i) => {
          const { id = line.id, net } = totals.lines[i] ?? {}
          const unit = line.unit === undefined ? undefined : unitOf(line.unit, line.quantity, locale)
          return (
            <tr key={i} role="row">
              <td role="cell" className="position">
                {id}
              </td>
              <td role="cell" className="item">
                <p className="name">{line.name ?? missing}</p>
                {line.description && <p className="text">{line.description}</p>}
                <Facts items={lineFacts(line, result, words)} />
              </td>
              <td role="cell" className="quantity">
                {line.quantity === undefined ? missing : f.number(line.quantity)}
                {unit && `${unit.length > 12 ? " " : "\u00a0"}${unit}`}
              </td>
              <td role="cell" className="price">
                <span className="times" aria-hidden="true">
                  ×{" "}
                </span>
                {line.unitPrice === undefined ? missing : f.amount(line.unitPrice)}
                {line.priceBaseQuantity !== undefined && !sameNumber(line.priceBaseQuantity, "1") && ` ${t.per(f.number(line.priceBaseQuantity))}`}
              </td>
              <td role="cell" className="vat">
                <span className="times" aria-hidden="true">
                  {t.vat}{" "}
                </span>
                {vatOf(line.vat, words) ?? missing}
              </td>
              <td role="cell" className="net">
                {net === undefined ? missing : f.amount(net)}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

const lineFacts = (line: ReceivedLine, { invoice: { currency }, totals }: ReadResult, words: Words): Fact[] => {
  const { t, f } = words
  const adjustments = (list: ReadonlyArray<ReceivedAdjustment> | undefined, label: string, sign: string) =>
    (list ?? []).map((a): Fact => {
      const { reason, basis, amount } = adjustmentOf(a, currency, words)
      return [label, joined(reason, basis, amount !== undefined && [signed(sign, amount, currency, words), statedAs(sign, amount, currency, words)].filter(Boolean).join(" "))]
    })
  return [
    [t.period, periodOf(line.period, words)],
    [t.exemption, exemptionOf(line.vat, totals)],
    ...adjustments(line.allowances, t.allowance, "−"),
    ...adjustments(line.charges, t.charge, "+"),
    [t.grossPrice, line.grossPrice && f.amount(line.grossPrice)],
    [t.priceDiscount, line.priceDiscount && f.amount(line.priceDiscount)],
    [t.sellerItem, line.sellerItemId],
    [t.buyerItem, line.buyerItemId],
    [t.standardItem, identifier(line.standardItemId, t)],
    ...(line.classifications ?? []).map((c): Fact => [t.classification, joined(c.code, c.list, c.listVersion && t.version(c.listVersion))]),
    ...(line.attributes ?? []).map((a): Fact => [a.name ?? "", a.value ?? ""]),
    [t.origin, line.originCountry && f.country(line.originCountry)],
    [t.order, documentOf(line.orderReference, words)],
    [t.orderLine, line.orderLineId],
    [t.deliveryNote, documentOf(line.deliveryNoteReference, words)],
    [t.object, identifier(line.invoicedObject, t)],
    [t.booking, line.accountingReference],
    [t.note, line.note && <span className="text">{line.note}</span>],
  ]
}

// ---------------------------------------------------------------------------------------------

function Totals({ result: { invoice, totals }, words }: { result: ReadResult; words: Words }) {
  const { t, f, missing } = words
  const { currency } = invoice
  const adjustments = [
    ...(invoice.allowances ?? []).map((a) => ({ a, label: t.allowance, sign: "−" })),
    ...(invoice.charges ?? []).map((a) => ({ a, label: t.charge, sign: "+" })),
  ]
  /** The sum of one allowance would only look as if it were taken off twice. */
  const isOnly = (list: ReadonlyArray<ReceivedAdjustment> | undefined, total: string | undefined) => {
    const amount = list?.length === 1 ? adjustmentOf(list[0]!, currency, words).amount : undefined
    return amount !== undefined && total !== undefined && sameNumber(amount, total)
  }
  const row = (label: string, value: string | undefined, { sign = "", isNeeded = false, className }: { sign?: string; isNeeded?: boolean; className?: string } = {}) =>
    (value !== undefined || isNeeded) && (
      <div className={className}>
        <dt>
          {label}
          {statedAs(sign, value, currency, words) && <span className="hint"> {statedAs(sign, value, currency, words)}</span>}
        </dt>
        <dd>{value === undefined ? missing : signed(sign, value, currency, words)}</dd>
      </div>
    )
  return (
    <div className="totals">
      <dl className="sums">
        {row(t.sum, totals.lineTotal, { isNeeded: true })}
        {adjustments.map(({ a, label, sign }, i) => {
          const { reason, basis, amount } = adjustmentOf(a, currency, words)
          const vat = vatOf(a.vat, words)
          return (
            <div key={i}>
              <dt>
                {label}
                <span className="hint"> {joined(reason, basis, vat && `${t.vat} ${vat}`, exemptionOf(a.vat, totals))} {statedAs(sign, amount, currency, words)}</span>
              </dt>
              <dd>{amount !== undefined && signed(sign, amount, currency, words)}</dd>
            </div>
          )
        })}
        {!isOnly(invoice.allowances, totals.allowances) && row(t.allowances, totals.allowances, { sign: "−" })}
        {!isOnly(invoice.charges, totals.charges) && row(t.charges, totals.charges, { sign: "+" })}
        {row(t.netTotal, totals.net, { isNeeded: true })}
        {row(t.vatTotal, totals.vat)}
        {row(t.gross, totals.gross, { isNeeded: true })}
        {row(t.prepaid, totals.prepaid, { sign: "−" })}
        {invoice.prepaidAmount !== undefined && (totals.prepaid === undefined || !sameNumber(invoice.prepaidAmount, totals.prepaid)) && row(t.prepaidOnly, invoice.prepaidAmount, { sign: "−" })}
        {row(t.rounding, totals.rounding)}
        {row(t.due, totals.due, { isNeeded: true, className: "total" })}
        {invoice.taxCurrency && (
          <div>
            <dt>{t.vatIn(invoice.taxCurrency.currency === undefined ? "?" : f.currency(invoice.taxCurrency.currency))}</dt>
            <dd>{invoice.taxCurrency.vat === undefined ? missing : f.money(invoice.taxCurrency.vat, invoice.taxCurrency.currency)}</dd>
          </div>
        )}
      </dl>
      {totals.vatBreakdown.length > 0 && (
        <table className="breakdown">
          <caption>{t.breakdown}</caption>
          <thead>
            <tr>
              <th scope="col">{t.rate}</th>
              <th scope="col">{t.taxable}</th>
              <th scope="col">{t.tax}</th>
            </tr>
          </thead>
          <tbody>
            {totals.vatBreakdown.map((v, i) => {
              const category = v.category === undefined ? undefined : (own(t.categories, v.category) ?? t.category(v.category))
              return (
                <tr key={i}>
                  <th scope="row">
                    {v.rate === undefined ? !category && missing : `${f.number(v.rate)}${f.percent}`}
                    {category && <span> {category}</span>}
                    {(v.exemptionReason ?? v.exemptionCode) && <span className="hint">{joined(v.exemptionReason, v.exemptionCode)}</span>}
                  </th>
                  <td>{v.taxable === undefined ? missing : f.money(v.taxable, currency)}</td>
                  <td>{v.tax === undefined ? missing : f.money(v.tax, currency)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------

function Notes({ notes, words: { t } }: { notes: ReceivedInvoice["notes"]; words: Words }) {
  if (!notes?.length) return null
  return (
    <Section title={t.notes}>
      {notes.map((note, i) => {
        const { text: content, subjectCode } = typeof note === "string" ? { text: note } : note
        return (
          <p key={i} className="text">
            {subjectCode && <b>{own(t.subjects, subjectCode) ?? t.code(subjectCode)}: </b>}
            {content}
          </p>
        )
      })}
    </Section>
  )
}

function Attachments({ attachments, words, onSave }: { attachments: ReadonlyArray<ReceivedAttachment> | undefined; words: Words; onSave: NonNullable<Props["onSave"]> }) {
  const { t, f } = words
  if (!attachments?.length) return null
  return (
    <Section title={t.attachments} {...(attachments.some((a) => a.content) ? { hint: t.attachmentHint } : {})} className="attachments">
      <ul>
        {attachments.map(({ id, description, url, filename, mimeType, content }, i) => {
          const name = safeFileName(filename, mimeType)
          const link = url === undefined ? undefined : webAddress(url)
          return (
            <li key={i}>
              <div>
                <p className="name">{filename ?? description ?? id ?? t.missing}</p>
                <p className="hint">{joined(filename !== undefined && description, id !== (filename ?? description ?? id) && id, mimeType, content && f.bytes(content.length), content && filename !== name && t.savedAs(name))}</p>
                {url !== undefined &&
                  (link ? (
                    <a href={link} target="_blank" rel="noopener noreferrer nofollow">
                      {url}
                    </a>
                  ) : (
                    <p>{url}</p>
                  ))}
              </div>
              {content && (
                <button type="button" className="button outline" aria-label={t.saveNamed(name)} onClick={() => onSave(name, content)}>
                  {t.save}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

/** Everything about the parties that is not in the letterhead: German invoices have it at the bottom. */
function Parties({ invoice, words }: { invoice: ReceivedInvoice; words: Words }) {
  const { t, f, missing } = words
  const { seller, buyer, taxRepresentative, delivery } = invoice
  const shared = (party: NonNullable<ReceivedInvoice["buyer"]>): Fact[] => [
    [t.tradingName, party.tradingName],
    [t.vatId, party.vatId],
    [t.registration, identifier(party.registrationId, t)],
    [t.contact, party.contact?.name],
    [t.phone, party.contact?.phone],
    [t.email, party.contact?.email],
    [t.electronicAddress, party.electronicAddress && (party.electronicAddress.scheme === "EM" ? party.electronicAddress.value : identifier(party.electronicAddress, t))],
  ]
  const blocks: ReadonlyArray<readonly [title: string, facts: Fact[], more?: ReactNode] | undefined> = [
    seller && [t.seller, [...shared(seller), [t.taxNumber, seller.taxNumber], ...(seller.identifiers ?? []).map((id): Fact => [t.identifier, identifier(id, t)]), [t.legal, seller.legalInfo && <span className="text">{seller.legalInfo}</span>]]],
    buyer && [t.buyer, [...shared(buyer), [t.identifier, identifier(buyer.identifier, t)]]],
    taxRepresentative && [
      t.taxRepresentative,
      [[t.vatId, taxRepresentative.vatId ?? missing]],
      <div key="address">
        <p className="name">{taxRepresentative.name ?? missing}</p>
        <AddressLines address={taxRepresentative.address} f={f} />
      </div>,
    ],
    delivery && (delivery.name || delivery.address || delivery.locationId)
      ? [
          t.delivery,
          [[t.location, identifier(delivery.locationId, t)]],
          <div key="address">
            {delivery.name && <p className="name">{delivery.name}</p>}
            <AddressLines address={delivery.address} f={f} />
          </div>,
        ]
      : undefined,
  ]
  const shown = blocks.filter((b) => b !== undefined && (b[2] !== undefined || b[1].some((fact) => fact && fact[1] !== undefined))) as ReadonlyArray<readonly [string, Fact[], ReactNode?]>
  if (!shown.length) return null
  return (
    <section className="parties" aria-label={t.parties}>
      {shown.map(([title, facts, more]) => (
        <div key={title}>
          <h3>{title}</h3>
          {more}
          <Facts items={facts} />
        </div>
      ))}
    </section>
  )
}

/** What the file says beyond the fields above, grouped by the element it belongs to. */
function Rest({ unmapped, words: { t, locale } }: { unmapped: ReadonlyArray<UnmappedContent>; words: Words }) {
  const [all, setAll] = useState(false)
  // Paper has no button to show more.
  useEffect(() => {
    const showAll = () => flushSync(() => setAll(true))
    addEventListener("beforeprint", showAll)
    return () => removeEventListener("beforeprint", showAll)
  }, [])
  const groups: Array<{ readonly path: string; readonly entries: UnmappedContent[] }> = []
  for (const entry of all ? unmapped : unmapped.slice(0, SHOWN)) {
    const path = pathOf(entry.location, locale).slice(0, -1).join(", ")
    const last = groups.at(-1)
    if (last?.path === path) last.entries.push(entry)
    else groups.push({ path, entries: [entry] })
  }
  return (
    <Section id={REST} title={t.rest} hint={t.restHint} className="rest">
      {groups.map(({ path, entries }, i) => (
        <div key={i}>
          {path && <h4>{path}</h4>}
          <Facts
            items={entries.map((u): Fact => {
              const attributes = Object.entries(u.attributes ?? {}).map(([name, value]) => `${name} ${value}`)
              const doubt = u.reason === "no-field" ? undefined : (own(t.reasons, u.reason) ?? u.reason)
              return [
                termOf(u.term, locale) ?? pathOf(u.location, locale).at(-1) ?? u.location,
                <span key="value" title={u.location}>
                  <bdi className="text">{u.value}</bdi>
                  {attributes.length > 0 && <span className="hint"> ({attributes.join(", ")})</span>}
                  {doubt && <span className="doubt"> {doubt}</span>}
                </span>,
              ]
            })}
          />
        </div>
      ))}
      {!all && unmapped.length > SHOWN && (
        <button type="button" className="button outline" onClick={() => setAll(true)}>
          {t.more(unmapped.length)}
        </button>
      )}
    </Section>
  )
}
