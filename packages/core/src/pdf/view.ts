// What the readable invoice shows, taken from the CII document. Every element that is read is
// remembered, and so is every attribute. What nobody read ends up under "Further information", so
// nothing in the XML can be missing from the pages, whatever its profile (BR-HYBRID-17).
import { isCreditNote } from "../create/codes.ts"
import type { Document, Element } from "../dom.ts"
import { LABELS, type Labels, type Language } from "./labels.ts"

export type Pairs = ReadonlyArray<readonly [label: string, value: string]>
export interface LineView {
  readonly position: string
  readonly name: string
  /** Smaller, below the name. */
  readonly details: ReadonlyArray<string>
  readonly quantity: string
  readonly price: string
  readonly vat: string
  readonly amount: string
}
export interface InvoiceView {
  readonly labels: Labels
  /** Above the address of the buyer. */
  readonly recipient: string
  readonly title: string
  readonly number: string
  readonly seller: { readonly name: string; readonly address: ReadonlyArray<string> }
  readonly buyer: { readonly name: string; readonly address: ReadonlyArray<string> }
  readonly summary: Pairs
  readonly notes: ReadonlyArray<string>
  readonly currency: string
  readonly lines: ReadonlyArray<LineView>
  readonly adjustments: ReadonlyArray<readonly [label: string, details: string, amount: string]>
  readonly totals: Pairs
  readonly payable: readonly [label: string, value: string]
  readonly vat: ReadonlyArray<{ readonly rate: string; readonly taxable: string; readonly tax: string; readonly reason: string }>
  readonly sections: ReadonlyArray<{ readonly title: string; readonly pairs: Pairs }>
}

/** For the programs that exchange the invoice; they say nothing about the invoice itself. The guide names them. */
const TECHNICAL = new Set(["GuidelineSpecifiedDocumentContextParameter", "BusinessProcessSpecifiedDocumentContextParameter"])
/** Longer numbers are shown as they are: finding their zeros and thousands would take long. */
const MAX_DIGITS = 100
/** How a value is written, not what it says. */
const NOTATION = new Set(["format", "mimeCode"])

class Reader {
  private readonly read = new Set<Element>()
  private readonly attributes = new Map<Element, Set<string>>()
  /** Amounts in it need no currency of their own. */
  currency = ""

  all(e: Element | undefined, path: string): Element[] {
    let found = e ? [e] : []
    for (const name of path.split("/")) found = found.flatMap((x) => x.children.filter((c) => c.localName === name))
    return found
  }
  first(e: Element | undefined, path: string): Element | undefined {
    return this.all(e, path)[0]
  }
  value(e: Element | undefined): string {
    if (e) this.read.add(e)
    return e?.textContent?.trim() ?? ""
  }
  attribute(e: Element | undefined, name: string): string {
    const value = e?.getAttribute(name)?.trim() ?? ""
    if (e && value) this.mark(e, name)
    return value
  }
  private mark(e: Element, name: string) {
    this.attributes.set(e, (this.attributes.get(e) ?? new Set()).add(name))
  }
  text(e: Element | undefined, path: string): string {
    return this.value(this.first(e, path))
  }
  texts(e: Element | undefined, path: string): string[] {
    return this.all(e, path).map((x) => this.value(x)).filter((s) => s !== "")
  }
  /** Everything below that nobody has read, labelled with the names of its elements. */
  rest(e: Element | undefined): Array<[string, string]> {
    const out: Array<[string, string]> = []
    const visit = (x: Element, trail: string[]) => {
      if (TECHNICAL.has(x.localName) || (x.localName === "TypeCode" && x.textContent === "VAT")) return
      const label = trail.slice(-2).map(words).join(" – ")
      const attributes = x.attributes
        .filter((a) => a.name !== "xmlns" && a.prefix !== "xmlns" && a.prefix !== "xsi")
        .map((a) => [a.name, a.value.trim()] as const)
        .filter(([name, value]) => value && !NOTATION.has(name) && !(name === "currencyID" && value === this.currency) && !this.attributes.get(x)?.has(name))
      for (const [name] of attributes) this.mark(x, name)
      const { children } = x
      if (children.length || this.read.has(x)) {
        for (const [name, value] of attributes) out.push([`${label} – ${name}`, value])
        return children.forEach((c) => visit(c, [...trail, c.localName]))
      }
      this.read.add(x)
      const value = x.textContent?.trim()
      const extra = attributes.map(([, v]) => v).join(", ")
      if (value || extra) out.push([label, value && extra ? `${value} (${extra})` : value || extra])
    }
    if (e) for (const c of e.children) visit(c, [e.localName, c.localName])
    return out
  }
}
const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2")

export const viewOf = (doc: Document, language: Language): InvoiceView => {
  const t = LABELS[language]
  const r = new Reader()
  const root = doc.documentElement!
  const head = r.first(root, "ExchangedDocument")
  const trade = r.first(root, "SupplyChainTradeTransaction")
  const agreement = r.first(trade, "ApplicableHeaderTradeAgreement")
  const delivery = r.first(trade, "ApplicableHeaderTradeDelivery")
  const settlement = r.first(trade, "ApplicableHeaderTradeSettlement")

  // --- Values ----------------------------------------------------------------------------------
  /** Digits stay as they are in the XML; only separators are added. */
  const number = (s: string): string => {
    if (s.length > MAX_DIGITS) return s
    const m = /^([+-]?)0*(\d+)(?:\.(\d*))?$/.exec(s)
    if (!m) return s
    const [thousands, point] = language === "de" ? [".", ","] : [",", "."]
    return `${m[1] === "-" ? "−" : ""}${m[2]!.replace(/\B(?=(\d{3})+$)/g, thousands)}${m[3] ? point + m[3] : ""}`
  }
  /** At least two decimals, and more only if they are not zero. */
  const money = (s: string) => {
    const m = s.length > MAX_DIGITS ? null : /^([+-]?\d+)(?:\.(\d*))?$/.exec(s)
    return number(m ? `${m[1]}.${(m[2] ?? "").replace(/0+$/, "").padEnd(2, "0")}` : s)
  }
  const negative = (s: string) => (s.startsWith("−") ? s.slice(1) : /^[0.,]*$/.test(s) || s === "" ? s : `−${s}`)
  /** Without zeros that say nothing: 19.00 → 19. */
  const short = (s: string) => number(s.length <= MAX_DIGITS && /^[+-]?\d+\.\d+$/.test(s) ? s.replace(/\.?0+$/, "") : s)
  const dateText = (s: string): string => {
    const m = /^(\d{4})-?(\d\d)-?(\d\d)(?:T.*)?$/.exec(s)
    if (!m) return s
    return language === "de" ? `${m[3]}.${m[2]}.${m[1]}` : `${Number(m[3])} ${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Number(m[2]) - 1] ?? m[2]} ${m[1]}`
  }
  const date = (e: Element | undefined, path: string) => dateText(r.value(r.first(e, `${path}/DateTimeString`) ?? r.first(e, `${path}/DateString`) ?? r.first(e, path)))
  const period = (e: Element | undefined, path: string): string => {
    const p = r.first(e, path)
    const [start, end] = [date(p, "StartDateTime"), date(p, "EndDateTime")]
    return [start && end ? `${start} – ${end}` : start ? `${start} –` : end ? `– ${end}` : "", r.text(p, "Description")].filter(Boolean).join(", ")
  }
  const country = (code: string) => {
    try {
      return (/^[A-Z]{2}$/.test(code) && new Intl.DisplayNames([language], { type: "region" }).of(code)) || code
    } catch {
      return code
    }
  }
  const unit = (code: string | null | undefined) => (code ? (t.units[code] ?? code) : "")
  const identified = (e: Element) => {
    const [value, scheme] = [r.value(e), r.attribute(e, "schemeID")]
    return scheme && scheme !== "EM" ? `${value} (${scheme === "0088" ? "GLN" : scheme === "0060" ? "D-U-N-S" : scheme === "0204" ? "Leitweg-ID" : scheme === "0160" ? "GTIN" : scheme})` : value
  }
  const present = (pairs: ReadonlyArray<readonly [string, string]>): Array<readonly [string, string]> => pairs.filter(([, value]) => value !== "")
  const reference = (e: Element) => {
    const issued = date(e, "FormattedIssueDateTime") || date(e, "IssueDateTime")
    return [r.text(e, "IssuerAssignedID"), r.text(e, "Name"), issued].filter(Boolean).join(", ")
  }
  /** Only an invoiced object (130) may be named on a line. Any other type stays unread and is shown as it is. */
  const lineObject = (e: Element) => {
    const type = r.first(e, "TypeCode")
    if (type?.textContent?.trim() === "130") r.value(type)
    const scheme = r.text(e, "ReferenceTypeCode")
    return [reference(e), scheme && `(${scheme})`].filter(Boolean).join(" ")
  }
  const references = (e: Element | undefined, path: string) => r.all(e, path).map(reference).filter(Boolean).join("\n")

  // --- Parties -----------------------------------------------------------------------------------
  const party = (e: Element | undefined) => {
    const a = r.first(e, "PostalTradeAddress")
    const place = [r.text(a, "PostcodeCode"), r.text(a, "CityName")].filter(Boolean).join(" ")
    const address = [r.text(a, "LineOne"), r.text(a, "LineTwo"), r.text(a, "LineThree"), place, r.text(a, "CountrySubDivisionName"), country(r.text(a, "CountryID"))].filter(Boolean)
    const organisation = r.first(e, "SpecifiedLegalOrganization")
    const registration = r.first(organisation, "ID")
    const details = present([
      [t.tradingName, r.text(organisation, "TradingBusinessName")],
      [t.id, [...r.all(e, "ID"), ...r.all(e, "GlobalID")].map(identified).join("\n")],
      [t.registration, registration ? identified(registration) : ""],
      ...r.all(e, "SpecifiedTaxRegistration/ID").map((id): readonly [string, string] => {
        const scheme = id.getAttribute("schemeID")
        if (scheme === "FC" || scheme === "VA") r.attribute(id, "schemeID")
        return [scheme === "FC" ? t.taxNumber : t.vatId, r.value(id)]
      }),
      [t.legal, r.texts(e, "Description").join("\n")],
      ...r.all(e, "DefinedTradeContact").flatMap((c): Array<readonly [string, string]> => [
        [t.contact, [...r.texts(c, "PersonName"), ...r.texts(c, "DepartmentName")].join(", ")],
        [t.phone, r.text(c, "TelephoneUniversalCommunication/CompleteNumber")],
        [t.email, r.text(c, "EmailURIUniversalCommunication/URIID")],
      ]),
      [t.electronicAddress, r.all(e, "URIUniversalCommunication/URIID").map(identified).join("\n")],
    ])
    return { name: r.text(e, "Name"), address, details }
  }
  const currency = (r.currency = r.text(settlement, "InvoiceCurrencyCode"))
  const seller = party(r.first(agreement, "SellerTradeParty"))
  const buyer = party(r.first(agreement, "BuyerTradeParty"))
  const other = (title: string, e: Element | undefined) => {
    const p = party(e)
    return { title, pairs: present([[t.address, [p.name, ...p.address].filter(Boolean).join("\n")], ...p.details]) }
  }

  /** With the code of its subject (BT-21), if it has one. */
  const note = (e: Element) => {
    const subject = r.texts(e, "SubjectCode").join(", ")
    return [r.texts(e, "Content").join("\n"), subject && `(${t.subject}: ${subject})`].filter(Boolean).join(" ")
  }

  // --- Lines -------------------------------------------------------------------------------------
  const category = (e: Element | undefined) => {
    const [code, rate] = [r.text(e, "CategoryCode"), r.text(e, "RateApplicablePercent")]
    return rate && (code === "S" || !code) ? `${short(rate)} %` : rate && !/^0*(\.0*)?$/.test(rate) ? `${short(rate)} % (${code})` : code === "O" || code === "S" || !code ? code : `0 % (${code})`
  }
  const adjustment = (e: Element) => {
    const charge = ["true", "1"].includes(r.text(e, "ChargeIndicator/Indicator") ?? "")
    const [percent, base, amount] = [r.text(e, "CalculationPercent"), r.text(e, "BasisAmount"), money(r.text(e, "ActualAmount"))]
    const [reason, code] = [r.text(e, "Reason"), r.text(e, "ReasonCode")]
    const calculation = percent ? (base ? t.of(short(percent), money(base)) : `${short(percent)} %`) : base ? money(base) : ""
    return { charge, label: `${reason || (charge ? t.charge : t.allowance)}${code && ` (${code})`}`, plain: !reason && !code, calculation, amount: charge ? amount : negative(amount) }
  }
  const lines = r.all(trade, "IncludedSupplyChainTradeLineItem").map((line): LineView => {
    const product = r.first(line, "SpecifiedTradeProduct")
    const terms = r.first(line, "SpecifiedLineTradeAgreement")
    const settled = r.first(line, "SpecifiedLineTradeSettlement")
    const net = r.first(terms, "NetPriceProductTradePrice")
    const gross = r.first(terms, "GrossPriceProductTradePrice")
    const quantity = r.first(line, "SpecifiedLineTradeDelivery/BilledQuantity")
    const per = (e: Element | undefined) => {
      const basis = r.first(e, "BasisQuantity")
      const value = r.value(basis)
      if (value) r.attribute(basis, "unitCode")
      return value && !/^1(\.0*)?$/.test(value) ? t.per([short(value), unit(r.attribute(basis, "unitCode"))].filter(Boolean).join(" ")) : ""
    }
    const labelled = (label: string, value: string) => (value ? [`${label}: ${value}`] : [])
    const netPer = per(net)
    const price = [money(r.text(net, "ChargeAmount")), netPer].filter(Boolean).join("\n")
    // The gross price only matters if it differs from the net price.
    const grossAmount = r.text(gross, "ChargeAmount")
    const grossPer = per(gross)
    const discounts = r.all(gross, "AppliedTradeAllowanceCharge").map(adjustment)
    const details = [
      ...r.texts(product, "Description"),
      ...r.all(product, "ApplicableProductCharacteristic").map((c) => `${r.text(c, "Description")}: ${r.text(c, "Value")}`),
      ...labelled(t.itemSeller, r.text(product, "SellerAssignedID")),
      ...labelled(t.itemBuyer, r.text(product, "BuyerAssignedID")),
      ...r.all(product, "GlobalID").flatMap((id) => labelled(t.itemStandard, identified(id))),
      ...r.all(product, "DesignatedProductClassification").flatMap((c) => {
        const code = r.first(c, "ClassCode")
        const list = [r.attribute(code, "listID"), r.attribute(code, "listVersionID")].filter(Boolean).join(" ")
        return labelled(t.classification, [r.value(code), r.text(c, "ClassName"), list && `(${list})`].filter(Boolean).join(" "))
      }),
      ...labelled(t.origin, country(r.text(product, "OriginTradeCountry/ID"))),
      ...labelled(t.orderLine, r.text(terms, "BuyerOrderReferencedDocument/LineID")),
      ...labelled(t.object, r.all(settled, "AdditionalReferencedDocument").map(lineObject).join(", ")),
      ...labelled(t.linePeriod, period(settled, "BillingSpecifiedPeriod")),
      ...(discounts.length || (grossAmount && [money(grossAmount), grossPer].filter(Boolean).join("\n") !== price) ? labelled(t.grossPrice, [money(grossAmount), grossPer].filter(Boolean).join(" ")) : []),
      ...discounts.map((d) => `${d.plain ? t.discount : d.label}: ${[d.calculation, d.amount].filter(Boolean).join(", ")}`),
      ...r.all(settled, "SpecifiedTradeAllowanceCharge").map((e) => adjustment(e)).map((a) => `${a.label}: ${[a.calculation, a.amount].filter(Boolean).join(", ")}`),
      ...labelled(t.accounting, r.texts(settled, "ReceivableSpecifiedTradeAccountingAccount/ID").join(", ")),
      ...r.all(line, "AssociatedDocumentLineDocument/IncludedNote").map(note).filter(Boolean),
    ]
    const position = r.text(line, "AssociatedDocumentLineDocument/LineID")
    const vat = category(r.first(settled, "ApplicableTradeTax"))
    const amount = money(r.text(settled, "SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount"))
    const name = r.text(product, "Name")
    const billed = [short(r.value(quantity)), unit(r.attribute(quantity, "unitCode"))].filter(Boolean).join(" ")
    return {
      position,
      name,
      details: [...details, ...r.rest(line).map(([label, value]) => `${label}: ${value}`)],
      quantity: billed,
      price,
      vat,
      amount,
    }
  })

  // --- Totals ------------------------------------------------------------------------------------
  const sums = r.first(settlement, "SpecifiedTradeSettlementHeaderMonetarySummation")
  const sum = (name: string) => money(r.text(sums, name))
  const adjustments = r.all(settlement, "SpecifiedTradeAllowanceCharge").map((e) => {
    const a = adjustment(e)
    return [a.label, [a.calculation, category(r.first(e, "CategoryTradeTax"))].filter(Boolean).join(", "), a.amount] as const
  })
  const isZero = (s: string) => /^−?[0.,]*$/.test(s)
  const optional = (label: string, value: string): Array<readonly [string, string]> => (isZero(value) ? [] : [[label, value]])
  const taxes = r.all(sums, "TaxTotalAmount").map((e): readonly [string, string] => {
    const other = r.attribute(e, "currencyID")
    return [other && other !== currency ? `${t.vatTotal} (${other})` : t.vatTotal, money(r.value(e))]
  })
  // The VAT total in another currency is only for information and follows below.
  const [lineTotal, allowanceTotal, chargeTotal] = [sum("LineTotalAmount"), sum("AllowanceTotalAmount"), sum("ChargeTotalAmount")]
  const totals = present([
    [t.lineTotal, lineTotal],
    ...optional(t.allowances, negative(allowanceTotal)),
    ...optional(t.charges, chargeTotal),
    [t.net, sum("TaxBasisTotalAmount")],
    ...taxes.filter(([label]) => label === t.vatTotal),
    [t.gross, sum("GrandTotalAmount")],
    ...optional(t.prepaid, negative(sum("TotalPrepaidAmount"))),
    ...optional(t.rounding, sum("RoundingAmount")),
  ])
  const vat = r.all(settlement, "ApplicableTradeTax").map((e) => {
    const code = r.text(e, "CategoryCode")
    const rate = r.text(e, "RateApplicablePercent")
    const reason = r.texts(e, "ExemptionReason").join(", ")
    const codes = [code === "S" ? "" : code, r.text(e, "ExemptionReasonCode")].filter(Boolean).join(", ")
    const point = date(e, "TaxPointDate")
    const pointCode = r.text(e, "DueDateTypeCode")
    return {
      rate: rate ? `${short(rate)} %` : "",
      taxable: money(r.text(e, "BasisAmount")),
      tax: money(r.text(e, "CalculatedAmount")),
      reason: [reason || (t.categories[code] ?? ""), codes && `(${codes})`, (point || pointCode) && `${t.taxPoint}: ${point || pointCode}`].filter(Boolean).join(" "),
    }
  })

  // --- Payment -----------------------------------------------------------------------------------
  const iban = (s: string) => s.replace(/\s/g, "").replace(/(.{4})(?=.)/g, "$1 ")
  const discount = (s: string) =>
    s.replace(/#(SKONTO|VERZUG)#TAGE=(\d+)#PROZENT=(\d+(?:\.\d+)?)(?:#BASISBETRAG=(-?\d+(?:\.\d+)?))?#/g, (_, kind: string, days: string, percent: string, base?: string) =>
      (kind === "SKONTO" ? t.skonto : t.interest)(short(percent), days, base && `${money(base)} ${currency}`),
    )
  const terms = r.all(settlement, "SpecifiedTradePaymentTerms")
  const due = terms.map((e) => date(e, "DueDateDateTime")).filter(Boolean).join(", ")
  const payment = present([
    ...r.all(settlement, "SpecifiedTradeSettlementPaymentMeans").flatMap((e): Array<readonly [string, string]> => {
      const code = r.text(e, "TypeCode")
      return [
        [t.method, [t.methods[code] ?? (code && `UNTDID 4461: ${code}`), ...r.texts(e, "Information")].filter(Boolean).join(", ")],
        [t.accountName, r.text(e, "PayeePartyCreditorFinancialAccount/AccountName")],
        ["IBAN", iban(r.text(e, "PayeePartyCreditorFinancialAccount/IBANID"))],
        [t.account, r.text(e, "PayeePartyCreditorFinancialAccount/ProprietaryID")],
        ["BIC", r.text(e, "PayeeSpecifiedCreditorFinancialInstitution/BICID")],
        [t.debtor, iban(r.text(e, "PayerPartyDebtorFinancialAccount/IBANID"))],
        [t.card, r.text(e, "ApplicableTradeSettlementFinancialCard/ID")],
        [t.cardHolder, r.text(e, "ApplicableTradeSettlementFinancialCard/CardholderName")],
      ]
    }),
    [t.reference, r.texts(settlement, "PaymentReference").join("\n")],
    [t.mandate, terms.map((e) => r.text(e, "DirectDebitMandateID")).filter(Boolean).join("\n")],
    [t.creditor, r.text(settlement, "CreditorReferenceID")],
    [t.terms, terms.map((e) => discount(r.texts(e, "Description").join("\n")).trim()).filter(Boolean).join("\n")],
  ])

  // --- References --------------------------------------------------------------------------------
  const documents = r.all(agreement, "AdditionalReferencedDocument").map((e) => {
    const file = r.first(e, "AttachmentBinaryObject")
    r.value(file)
    return { kind: r.text(e, "TypeCode"), scheme: r.text(e, "ReferenceTypeCode"), text: [reference(e), r.text(e, "URIID"), r.attribute(file, "filename")].filter(Boolean).join(", ") }
  })
  const documentText = (d: (typeof documents)[number]) => {
    // 916 is a supporting document, which is what the list says. 50 and 130 have a label of their own.
    const codes = [["50", "130", "916"].includes(d.kind) ? "" : d.kind, d.scheme].filter(Boolean).join(", ")
    return [d.text, codes && `(${codes})`].filter(Boolean).join(" ")
  }
  const ofKind = (code: string) => documents.filter((d) => d.kind === code).map(documentText).join("\n")
  const project = r.first(agreement, "SpecifiedProcuringProject")
  const projectName = r.text(project, "Name")
  const typeCode = r.text(head, "TypeCode")
  const invoiceNumber = r.text(head, "ID")
  const summary = present([
    [t.date, date(head, "IssueDateTime")],
    [t.due, due],
    [t.delivery, date(delivery, "ActualDeliverySupplyChainEvent/OccurrenceDateTime")],
    [t.period, period(settlement, "BillingSpecifiedPeriod")],
    [t.buyerReference, r.text(agreement, "BuyerReference")],
    [t.order, references(agreement, "BuyerOrderReferencedDocument")],
    [t.salesOrder, references(agreement, "SellerOrderReferencedDocument")],
    [t.contract, references(agreement, "ContractReferencedDocument")],
    // createInvoice writes this name because the schema wants one.
    [t.project, [r.text(project, "ID"), projectName === "Project reference" ? "" : projectName].filter(Boolean).join(", ")],
    [t.tender, ofKind("50")],
    [t.object, ofKind("130")],
    [t.despatch, references(delivery, "DespatchAdviceReferencedDocument")],
    [t.receipt, references(delivery, "ReceivingAdviceReferencedDocument")],
    [t.preceding, references(settlement, "InvoiceReferencedDocument")],
    [t.accounting, r.texts(settlement, "ReceivableSpecifiedTradeAccountingAccount/ID").join("\n")],
  ])
  const notes = r.all(head, "IncludedNote").map(note).filter(Boolean).map(discount)
  const credit = isCreditNote(typeCode)

  const sections = [
    { title: t.payment, pairs: payment },
    other(t.shipTo, r.first(delivery, "ShipToTradeParty")),
    other(t.payee, r.first(settlement, "PayeeTradeParty")),
    { title: t.seller, pairs: present([[t.address, [seller.name, ...seller.address].join("\n")], ...seller.details]) },
    { title: t.buyerDetails, pairs: buyer.details },
    other(t.representative, r.first(agreement, "SellerTaxRepresentativeTradeParty")),
    { title: t.attachments, pairs: documents.filter((d) => d.kind !== "50" && d.kind !== "130").map((d, i) => [String(i + 1), documentText(d)] as const) },
  ]
  const payable = [credit ? t.credited : t.payable, `${sum("DuePayableAmount")} ${currency}`.trim()] as const
  // The label of the VAT total in that currency names it already.
  const taxCurrency = r.first(settlement, "TaxCurrencyCode")
  if (r.all(sums, "TaxTotalAmount").some((e) => e.getAttribute("currencyID") === taxCurrency?.textContent?.trim())) r.value(taxCurrency)
  const rest = [...taxes.filter(([label]) => label !== t.vatTotal), ...r.rest(root)]
  return {
    labels: t,
    recipient: credit ? t.creditTo : t.buyer,
    title: `${t.types[typeCode] ?? `${t.document}${typeCode && ` (${typeCode})`}`} ${invoiceNumber}`.trim(),
    number: invoiceNumber,
    seller,
    buyer,
    summary,
    notes,
    currency,
    lines,
    adjustments,
    totals,
    payable,
    vat,
    sections: [...sections, { title: t.other, pairs: rest }].filter((s) => s.pairs.length),
  }
}
