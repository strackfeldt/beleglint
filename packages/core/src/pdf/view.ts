// What the readable invoice shows, taken from the CII document. Every element that is read is
// remembered, and so is every attribute. What nobody read ends up under "Further information", so
// nothing in the XML can be missing from the pages, whatever its profile (BR-HYBRID-17).
import { explained } from "../advice.ts"
import { INVOICE_CODES, isCreditNote } from "../create/codes.ts"
import { cents, exact, format, minus } from "../create/decimal.ts"
import { addDays, discountCents, discountSentence, skontoLine } from "../create/discounts.ts"
import type { Document, Element } from "../dom.ts"
import { isoDate, isVat as isVatCode, prepaidAmount } from "../read/values.ts"
import { FACTORED, WITHOUT_CLAIM } from "./claims.ts"
import { PdfInputError } from "./errors.ts"
import { LABELS, type Labels, type Language } from "./labels.ts"

export type Pairs = ReadonlyArray<readonly [label: string, value: string]>
/** Pairs that belong together, such as the details of one account. They stay on one page. */
export type Groups = ReadonlyArray<Pairs>
export interface Section {
  readonly title: string
  readonly groups: Groups
  /** Who gets the money, and how many of the groups are about accounts. Repeated wherever these continue on another page. */
  readonly payee?: { readonly pair: Pairs[number]; readonly groups: number }
}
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
  /** Who owes whom. Empty if nothing is due, or if the type of the document does not say it. */
  readonly owed: string
  readonly vat: ReadonlyArray<{ readonly rate: string; readonly taxable: string; readonly tax: string; readonly reason: string }>
  readonly sections: ReadonlyArray<Section>
  /** Every number that has a meaning here, as it is written, but without its sign. It must be legible and never break. */
  readonly amounts: ReadonlySet<string>
}

/** For the programs that exchange the invoice; they say nothing about the invoice itself. The guide names them. */
const TECHNICAL = new Set(["GuidelineSpecifiedDocumentContextParameter", "BusinessProcessSpecifiedDocumentContextParameter"])
/** How a value is written, not what it says. */
const NOTATION = new Set(["format", "mimeCode"])

export const OWN_PDF = "Use embedInvoice with a PDF of your own."
/** Of one text, which is changed and taken apart as a whole. It fills more than 500 pages. */
const MAX_TEXT = 5_000_000
export const checkText = (s: string): string => {
  if (s.length > MAX_TEXT) throw new PdfInputError("size", explained(`A text of the invoice has more than ${MAX_TEXT.toLocaleString("en")} characters.`, "own-pdf", OWN_PDF))
  return s
}

class Reader {
  readonly read = new Set<Element>()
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
    return checkText(e?.textContent?.trim() ?? "")
  }
  attribute(e: Element | undefined, name: string): string {
    const value = checkText(e?.getAttribute(name)?.trim() ?? "")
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
      if (TECHNICAL.has(x.localName) || (x.localName === "TypeCode" && /^\s*VAT\s*$/i.test(x.textContent ?? ""))) return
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
      // Of an attached file, only the name is shown.
      const value = x.localName === "AttachmentBinaryObject" ? "" : x.textContent?.trim()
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
  const amounts = new Set<string>()
  /**
   * The digits of the XML without zeros that say nothing at the beginning and the end, of which there may be any
   * number. Loops, as regular expressions would try each zero as the beginning of the end.
   */
  const plain = (s: string): { readonly minus: boolean; readonly whole: string; readonly fraction: string } | undefined => {
    const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s)
    if (!m || !(m[2] || m[3])) return undefined
    const [whole, fraction] = [m[2]!, m[3] ?? ""]
    let from = 0
    while (from < whole.length - 1 && whole[from] === "0") from++
    let to = fraction.length
    while (to > 0 && fraction[to - 1] === "0") to--
    const digits = whole.slice(from) || "0"
    return { minus: m[1] === "-" && !(digits === "0" && to === 0), whole: digits, fraction: fraction.slice(0, to) }
  }
  /** For calculations. */
  const decimal = (s: string) => {
    const n = plain(s)
    return n && `${n.minus ? "-" : ""}${n.whole}${n.fraction && `.${n.fraction}`}`
  }
  const number = (s: string, decimals = 0): string => {
    const n = plain(s)
    if (!n) return s
    const [thousands, point] = language === "de" ? [".", ","] : [",", "."]
    const parts: string[] = []
    for (let end = n.whole.length; end > 0; end -= 3) parts.push(n.whole.slice(Math.max(0, end - 3), end))
    const rest = n.fraction.padEnd(decimals, "0")
    const shown = parts.reverse().join(thousands) + (rest && point + rest)
    amounts.add(shown)
    return n.minus ? `−${shown}` : shown
  }
  /** At least two decimals, and more only if they are not zero. */
  const money = (s: string) => number(s, 2)
  const isZero = (s: string) => /^−?[0.,]*$/.test(s)
  /** An amount that is taken off. A negative one is added, and without its own sign beside it, it would look like a positive one. */
  const takenOff = (label: string, s: string): readonly [string, string] => (s.startsWith("−") ? [`${label} (${t.negative(s)})`, `+${s.slice(1)}`] : [label, isZero(s) ? s : `−${s}`])
  /** Without zeros that say nothing: 19.00 → 19. */
  const short = (s: string) => number(s)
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
  const unit = (code: string) => t.units[code] ?? code
  const isOne = (s: string) => decimal(s) === "1"
  /** A number of units, such as "1 day" or "12 h". */
  const counted = (value: string, code: string) => [short(value), (isOne(value.replace("-", "")) && t.one[code]) || unit(code)].filter(Boolean).join(" ")
  const identified = (e: Element) => {
    const [value, scheme] = [r.value(e), r.attribute(e, "schemeID")]
    return scheme && scheme !== "EM" ? `${value} (${scheme === "0088" ? "GLN" : scheme === "0060" ? "D-U-N-S" : scheme === "0204" ? "Leitweg-ID" : scheme === "0160" ? "GTIN" : scheme})` : value
  }
  const present = (pairs: ReadonlyArray<readonly [string, string]>): Array<readonly [string, string]> => pairs.filter(([, value]) => value !== "")
  /** Pairs that stand for themselves. */
  const each = (pairs: ReadonlyArray<readonly [string, string]>): Groups => present(pairs).map((pair) => [pair])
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
  const partyGroups = ({ name, address, details }: ReturnType<typeof party>): Groups => {
    const first = present([[t.name, name], [t.address, address.join("\n")]])
    return [...(first.length ? [first] : []), ...each(details)]
  }
  const other = (title: string, e: Element | undefined) => {
    const p = party(e)
    return { title, name: p.name, groups: partyGroups(p) }
  }

  /** With the code of its subject (BT-21), if it has one. */
  const note = (e: Element) => {
    const subject = r.texts(e, "SubjectCode").join(", ")
    return [r.texts(e, "Content").join("\n"), subject && `(${t.subject}: ${subject})`].filter(Boolean).join(" ")
  }

  // --- Lines -------------------------------------------------------------------------------------
  const category = (e: Element | undefined) => {
    const [code, rate] = [r.text(e, "CategoryCode"), r.text(e, "RateApplicablePercent")]
    // Without a rate, only the code is known.
    if (!rate) return code
    if (code === "S" || !code) return `${short(rate)} %`
    return !/^0*(\.0*)?$/.test(rate) ? `${short(rate)} % (${code})` : code === "O" ? code : `0 % (${code})`
  }
  /** EXTENDED can state other taxes as well, each with its type, such as ENV. readInvoice tells them apart in the same way. */
  const isVat = (e: Element) => isVatCode(r.text(e, "TypeCode") || "VAT")
  /** The name of a tax other than VAT. */
  const otherTax = (e: Element) => (isVat(e) ? "" : `${t.otherTax} (${r.text(e, "TypeCode")})`)
  /** The VAT of a line or an adjustment, for calculations. */
  const vatOf = (e: Element | undefined) => {
    const [code, rate] = [r.text(e, "CategoryCode"), decimal(r.text(e, "RateApplicablePercent"))]
    return { ...(code ? { category: code } : {}), ...(rate === undefined ? {} : { rate }) }
  }
  const adjustment = (e: Element, allowance = t.allowance) => {
    const charge = ["true", "1"].includes(r.text(e, "ChargeIndicator/Indicator") ?? "")
    const [percent, base, amount] = [r.text(e, "CalculationPercent"), r.text(e, "BasisAmount"), money(r.text(e, "ActualAmount"))]
    const [reason, code] = [r.text(e, "Reason"), r.text(e, "ReasonCode")]
    const calculation = percent ? (base ? t.of(short(percent), money(base)) : `${short(percent)} %`) : base ? money(base) : ""
    const name = `${reason || (charge ? t.charge : code ? t.allowance : allowance)}${code && ` (${code})`}`
    const [label, signed] = charge ? [name, amount] : takenOff(name, amount)
    return { label, calculation, amount: signed }
  }
  const lines = r.all(trade, "IncludedSupplyChainTradeLineItem").map((line): LineView => {
    const product = r.first(line, "SpecifiedTradeProduct")
    const terms = r.first(line, "SpecifiedLineTradeAgreement")
    const settled = r.first(line, "SpecifiedLineTradeSettlement")
    // EXTENDED can state other prices as well, each with a type. Only the one without applies (BR-FXEXT-13 and 14).
    const [nets, grosses] = [r.all(terms, "NetPriceProductTradePrice"), r.all(terms, "GrossPriceProductTradePrice")]
    const isOther = (e: Element) => r.first(e, "TypeCode") !== undefined
    const [net, gross] = [nets.find((e) => !isOther(e)), grosses.find((e) => !isOther(e))]
    const quantity = r.first(line, "SpecifiedLineTradeDelivery/BilledQuantity")
    const billedCode = r.attribute(quantity, "unitCode")
    /** Left out if it is 1 of what is billed. */
    const per = (e: Element | undefined) => {
      const basis = r.first(e, "BasisQuantity")
      const value = r.value(basis)
      const code = value && r.attribute(basis, "unitCode")
      return value && !(isOne(value) && (!code || unit(code) === unit(billedCode))) ? t.per(counted(value, code)) : ""
    }
    const labelled = (label: string, value: string) => (value ? [`${label}: ${value}`] : [])
    const netPer = per(net)
    const price = [money(r.text(net, "ChargeAmount")), netPer].filter(Boolean).join("\n")
    // The gross price only matters if it differs from the net price.
    const grossAmount = r.text(gross, "ChargeAmount")
    const grossPer = per(gross)
    const discounts = r.all(gross, "AppliedTradeAllowanceCharge").map((e) => adjustment(e, t.discount))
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
      ...labelled(t.order, references(terms, "BuyerOrderReferencedDocument")),
      ...labelled(t.orderLine, r.text(terms, "BuyerOrderReferencedDocument/LineID")),
      ...r.all(line, "SpecifiedLineTradeDelivery/DeliveryNoteReferencedDocument").flatMap((e) => {
        const id = r.text(e, "LineID")
        return labelled(t.deliveryNote, [reference(e), id && t.noteLine(id)].filter(Boolean).join(", "))
      }),
      ...labelled(t.object, r.all(settled, "AdditionalReferencedDocument").map(lineObject).join(", ")),
      ...labelled(t.linePeriod, period(settled, "BillingSpecifiedPeriod")),
      ...(discounts.length || (grossAmount && [money(grossAmount), grossPer].filter(Boolean).join("\n") !== price) ? labelled(t.grossPrice, [money(grossAmount), grossPer].filter(Boolean).join(" ")) : []),
      ...([[t.price, nets], [t.grossPrice, grosses]] as const).flatMap(([label, prices]) =>
        prices.filter(isOther).flatMap((e) => labelled(`${label} (${r.text(e, "TypeCode")})`, [money(r.text(e, "ChargeAmount")), per(e)].filter(Boolean).join(" "))),
      ),
      ...discounts.map((d) => `${d.label}: ${[d.calculation, d.amount].filter(Boolean).join(", ")}`),
      ...r.all(settled, "ApplicableTradeTax").filter((e) => !isVat(e)).map((e) => {
        const [taxable, tax] = [money(r.text(e, "BasisAmount")), money(r.text(e, "CalculatedAmount"))]
        return [otherTax(e), [category(e), ...labelled(t.taxable, taxable), ...labelled(t.taxAmount, tax)].filter(Boolean).join(", ")].filter(Boolean).join(": ")
      }),
      ...r.all(settled, "SpecifiedTradeAllowanceCharge").map((e) => adjustment(e)).map((a) => `${a.label}: ${[a.calculation, a.amount].filter(Boolean).join(", ")}`),
      ...labelled(t.accounting, r.texts(settled, "ReceivableSpecifiedTradeAccountingAccount/ID").join(", ")),
      ...r.all(line, "AssociatedDocumentLineDocument/IncludedNote").map(note).filter(Boolean),
    ]
    const position = r.text(line, "AssociatedDocumentLineDocument/LineID")
    const vat = r.all(settled, "ApplicableTradeTax").filter(isVat).map(category).filter(Boolean).join("\n")
    const amount = money(r.text(settled, "SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount"))
    const name = r.text(product, "Name")
    const billed = counted(r.value(quantity), billedCode)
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
    const taxes = r.all(e, "CategoryTradeTax").map((x) => [otherTax(x), category(x)].filter(Boolean).join(": "))
    return [a.label, [a.calculation, ...taxes].filter(Boolean).join(", "), a.amount] as const
  })
  const optional = (label: string, value: string): Array<readonly [string, string]> => (isZero(value) ? [] : [[label, value]])
  const taxes = r.all(sums, "TaxTotalAmount").map((e): readonly [string, string] => {
    const other = r.attribute(e, "currencyID")
    return [other && other !== currency ? `${t.vatTotal} (${other})` : t.vatTotal, money(r.value(e))]
  })
  // The VAT total in another currency is only for information and follows below.
  const [lineTotal, allowanceTotal, chargeTotal] = [sum("LineTotalAmount"), sum("AllowanceTotalAmount"), sum("ChargeTotalAmount")]
  const vat = r.all(settlement, "ApplicableTradeTax").map((e) => {
    const code = r.text(e, "CategoryCode")
    const rate = r.text(e, "RateApplicablePercent")
    const reason = r.texts(e, "ExemptionReason").join(", ")
    const codes = [code === "S" ? "" : code, r.text(e, "ExemptionReasonCode")].filter(Boolean).join(", ")
    const point = date(e, "TaxPointDate")
    const pointCode = r.text(e, "DueDateTypeCode")
    const other = otherTax(e)
    return {
      rate: rate ? `${short(rate)} %` : "",
      taxable: money(r.text(e, "BasisAmount")),
      tax: money(r.text(e, "CalculatedAmount")),
      reason: [other && (reason ? `${other}:` : other), reason || (other ? "" : (t.categories[code] ?? "")), codes && `(${codes})`, (point || pointCode) && `${t.taxPoint}: ${point || pointCode}`].filter(Boolean).join(" "),
    }
  })
  /**
   * What was paid before. With split payment (category B), the amount in the XML includes the VAT that the buyer pays to
   * the tax office. It is taken apart where readInvoice does so, too; where that is not clear, the label names both.
   */
  const paidBefore = (): Array<readonly [string, string]> => {
    const stated = r.text(sums, "TotalPrepaidAmount")
    const shown = money(stated)
    if (isZero(shown)) return []
    const groups = r.all(settlement, "ApplicableTradeTax").filter(isVat)
    const parts = [
      ...r.all(trade, "IncludedSupplyChainTradeLineItem/SpecifiedLineTradeSettlement/ApplicableTradeTax"),
      ...r.all(settlement, "SpecifiedTradeAllowanceCharge/CategoryTradeTax"),
    ].filter(isVat).map((e) => ({ vat: vatOf(e) }))
    const breakdown = groups.map((e) => {
      const [taxable, tax] = [decimal(r.text(e, "BasisAmount")), decimal(r.text(e, "CalculatedAmount"))]
      return { ...vatOf(e), ...(taxable === undefined ? {} : { taxable }), ...(tax === undefined ? {} : { tax }) }
    })
    const split = breakdown.filter((g) => g.category === "B")
    if (!split.length && !parts.some((p) => p.vat.category === "B")) return [takenOff(t.prepaid, shown)]

    const prepaid = decimal(stated)
    const total = r.all(sums, "TaxTotalAmount").find((e) => [currency, ""].includes(e.getAttribute("currencyID")?.trim() ?? ""))
    const calculable = (s: string | undefined): s is string => s !== undefined && s.length <= 100
    if (calculable(prepaid) && split.length && split.every((g) => calculable(g.tax))) {
      const left = split.reduce((rest, g) => minus(rest, exact(g.tax!)), exact(prepaid))
      if (left.units === 0n) return [takenOff(t.splitVat, shown)]
      const [vat, gross, rounding, due] = [r.value(total), r.text(sums, "GrandTotalAmount"), r.text(sums, "RoundingAmount"), r.text(sums, "DuePayableAmount")].map(decimal)
      const paid = prepaidAmount({ prepaid, ...(vat === undefined ? {} : { vat }), ...(gross === undefined ? {} : { gross }), ...(rounding === undefined ? {} : { rounding }), ...(due === undefined ? {} : { due }) }, breakdown, parts)
      // More VAT than was deducted in all cannot be a part of it.
      if (paid !== undefined && paid.startsWith("-") === prepaid.startsWith("-"))
        return [takenOff(t.splitVat, money(format(minus(exact(prepaid), exact(paid))))), takenOff(t.prepaid, money(paid))] // prettier-ignore
    }
    return [takenOff(t.prepaidOrSplitVat, shown)]
  }
  const totals = present([
    [t.lineTotal, lineTotal],
    ...optional(...takenOff(t.allowances, allowanceTotal)),
    ...optional(t.charges, chargeTotal),
    [t.net, sum("TaxBasisTotalAmount")],
    ...taxes.filter(([label]) => label === t.vatTotal),
    [t.gross, sum("GrandTotalAmount")],
    ...paidBefore(),
    ...optional(t.rounding, sum("RoundingAmount")),
  ])

  // --- Payment -----------------------------------------------------------------------------------
  const iban = (s: string) => s.replace(/\s/g, "").replace(/(.{4})(?=.)/g, "$1 ")
  const discount = (s: string) =>
    checkText(s).replace(/#(SKONTO|VERZUG)#TAGE=(\d+)#PROZENT=(\d+(?:\.\d+)?)(?:#BASISBETRAG=(-?\d+(?:\.\d+)?))?#/g, (_, kind: string, days: string, percent: string, base?: string) =>
      (kind === "SKONTO" ? t.skonto : t.interest)(short(percent), days, base && `${money(base)} ${currency}`),
    )
  const terms = r.all(settlement, "SpecifiedTradePaymentTerms")
  /** A day in the usual form, without reading it; undefined for any other. */
  const dayOf = (e: Element | undefined): string | undefined => {
    const at = r.first(e, "DateTimeString")
    const [, year, month, day] = /^(\d{4})(\d\d)(\d\d)$/.exec((at?.getAttribute("format") ?? "102") === "102" ? (at?.textContent?.trim() ?? "") : "") ?? []
    return year === undefined ? undefined : isoDate(`${year}-${month}-${day}`)
  }
  const issued = dayOf(r.first(head, "IssueDateTime"))
  /**
   * The discount of these payment terms in words, from the fields that only EXTENDED has. Marks as read what the
   * words say, and nothing else. Undefined if they cannot say how much it is and until when.
   */
  const discountOf = (term: Element): { readonly words: string; readonly isCopy: (text: string) => boolean; readonly isEnd: boolean } | undefined => {
    const [at, ...others] = r.all(term, "ApplicableTradePaymentDiscountTerms")
    if (!at || others.length || new Set(at.children.map((c) => c.localName)).size < at.children.length) return undefined
    const [percentAt, baseAt, amountAt, periodAt, fromAt, dueAt] = [...["CalculationPercent", "BasisAmount", "ActualDiscountAmount", "BasisPeriodMeasure", "BasisDateTime"].map((name) => r.first(at, name)), r.first(term, "DueDateDateTime")]
    const numberIn = (e: Element | undefined) => {
      const value = e?.textContent?.trim() ?? ""
      return value.length <= 40 ? decimal(value) : undefined
    }
    const isOurs = (e: Element) => [null, "", currency].includes(e.getAttribute("currencyID"))
    const [percent, base] = [numberIn(percentAt), numberIn(baseAt)]
    if (percent === undefined || (baseAt && (base === undefined || !isOurs(baseAt)))) return undefined

    const days = periodAt?.getAttribute("unitCode") === "DAY" ? /^\d{1,4}$/.exec(numberIn(periodAt) ?? "")?.[0] : undefined
    const from = fromAt ? dayOf(fromAt) : issued
    if (periodAt && (days === undefined || from === undefined)) return undefined
    const dueDay = dayOf(dueAt)
    const until = days === undefined ? dueDay : isoDate(addDays(from!, days))
    if (until === undefined) return undefined

    const payable = numberIn(r.first(sums, "DuePayableAmount"))
    const calculated = discountCents({ percent, baseAmount: base }, payable)
    const stated = amountAt && isOurs(amountAt) ? numberIn(amountAt) : undefined
    // One that the percentage does not give stays a field of its own: it contradicts the words.
    const hasAmount = stated !== undefined && (calculated === undefined || cents(exact(stated)) === calculated)
    const isPartial = base !== undefined && (payable === undefined || minus(exact(base), exact(payable)).units !== 0n)

    const isLater = days !== undefined && fromAt !== undefined && from !== issued
    for (const e of [percentAt, baseAt, ...(hasAmount ? [amountAt] : [])]) r.value(e)
    if (days !== undefined) {
      r.value(periodAt)
      r.attribute(periodAt, "unitCode")
      if (fromAt) date(fromAt, "DateTimeString")
    }
    const discount = { percent, until, baseAmount: base }
    // createInvoice writes the same as text. It has two decimals, so it does not say more than that.
    const isExact = [percent, base].every((value) => value === undefined || (value.split(".")[1]?.length ?? 0) <= 2)
    return {
      words: t.skontoUntil(short(percent), dateText(until), isPartial ? `${money(base)} ${currency}` : undefined, hasAmount ? `${money(stated)} ${currency}` : undefined, isLater ? { date: dateText(from!), days: short(days) } : undefined),
      isCopy: (text) => isExact && issued !== undefined && [skontoLine(discount, issued, payable), discountSentence(discount, issued, payable, currency)].includes(text.trim()),
      // With an amount of its own it is an instalment, and really due on that day.
      isEnd: dueAt !== undefined && dueDay === until && !r.first(term, "PartialPaymentAmount"),
    }
  }
  const discounted = new Map(terms.map((term) => [term, discountOf(term)]))
  const dueDates = terms.map((term) => ({ text: date(term, "DueDateDateTime"), isEnd: discounted.get(term)?.isEnd === true })).filter((d) => d.text)
  // The last day of a discount stands with it, and is not when the rest is due. If there is no other, it may be both.
  const due = (dueDates.some((d) => !d.isEnd) ? dueDates.filter((d) => !d.isEnd) : dueDates).map((d) => d.text).join(", ")
  const payee = other(t.payee, r.first(settlement, "PayeeTradeParty"))
  /** Longer texts do not have to be on the same page as the account. */
  const isShort = (s: string) => s.length <= 200 && !s.includes("\n")
  const means = r
    .all(settlement, "SpecifiedTradeSettlementPaymentMeans")
    .map((e) => {
      const code = r.text(e, "TypeCode")
      const method = t.methods[code] ?? (code && `UNTDID 4461: ${code}`)
      const information = r.texts(e, "Information").join(", ")
      const together = [method, information].filter(Boolean).join(", ")
      const pairs = present([
        ...(isShort(together) ? [[t.method, together] as const] : [[t.method, method] as const, [t.methodDetails, information] as const]),
        [t.accountName, r.text(e, "PayeePartyCreditorFinancialAccount/AccountName")],
        ["IBAN", iban(r.text(e, "PayeePartyCreditorFinancialAccount/IBANID"))],
        [t.account, r.text(e, "PayeePartyCreditorFinancialAccount/ProprietaryID")],
        ["BIC", r.text(e, "PayeeSpecifiedCreditorFinancialInstitution/BICID")],
        [t.debtor, iban(r.text(e, "PayerPartyDebtorFinancialAccount/IBANID"))],
        [t.card, r.text(e, "ApplicableTradeSettlementFinancialCard/ID")],
        [t.cardHolder, r.text(e, "ApplicableTradeSettlementFinancialCard/CardholderName")],
      ])
      return { account: pairs.filter(([, value]) => isShort(value)), texts: each(pairs.filter(([, value]) => !isShort(value))) }
    })
  // --- Who owes whom -----------------------------------------------------------------------------
  const typeCode = r.text(head, "TypeCode")
  const credit = isCreditNote(typeCode)
  const amountDue = sum("DuePayableAmount")
  const isNegative = amountDue.startsWith("−")
  const debtor = credit === isNegative ? "buyer" : "seller"
  const claims = !WITHOUT_CLAIM.includes(typeCode) && (credit || (INVOICE_CODES as ReadonlyArray<string>).includes(typeCode))
  // An address or a phone number does not say who it is.
  const isIdentified = payee.name !== "" || payee.groups.flat().some(([label]) => [t.tradingName, t.id, t.registration].includes(label))
  /** Someone other than the seller is to be paid, but the invoice does not say who. */
  const lacksPayee = claims && debtor === "buyer" && !(amountDue && isZero(amountDue)) && !isIdentified && (payee.groups.length > 0 || FACTORED.includes(typeCode))

  // Who gets the money stands next to the account, as it is not the seller.
  const payeeName = payee.name || (lacksPayee ? t.missing : "")
  const first = present([[t.payee, payeeName], ...(means[0]?.account ?? [])])
  const accounts: Groups = [first, ...(means[0]?.texts ?? []), ...means.slice(1).flatMap((m) => [m.account, ...m.texts])].filter((pairs) => pairs.length)
  const payment: Groups = [
    ...accounts,
    ...each([
      [t.reference, r.texts(settlement, "PaymentReference").join("\n")],
      [t.mandate, terms.map((e) => r.text(e, "DirectDebitMandateID")).filter(Boolean).join("\n")],
      [t.creditor, r.text(settlement, "CreditorReferenceID")],
      [t.terms, terms.flatMap((e) => {
        const [text, structured] = [r.texts(e, "Description").join("\n"), discounted.get(e)]
        return [structured?.isCopy(text) ? "" : discount(text).trim(), structured?.words ?? ""]
      }).filter(Boolean).join("\n")],
    ]),
  ]

  // --- References --------------------------------------------------------------------------------
  const documents = r.all(agreement, "AdditionalReferencedDocument").map((e) => {
    const file = r.first(e, "AttachmentBinaryObject")
    // Its content is not shown, and may be long.
    if (file) r.read.add(file)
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
  const invoiceNumber = r.text(head, "ID")
  const hasDeliveryNote = [delivery, ...r.all(trade, "IncludedSupplyChainTradeLineItem/SpecifiedLineTradeDelivery")].some((e) => r.first(e, "DeliveryNoteReferencedDocument"))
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
    [hasDeliveryNote ? t.despatchAdvice : t.despatch, references(delivery, "DespatchAdviceReferencedDocument")],
    [t.deliveryNote, references(delivery, "DeliveryNoteReferencedDocument")],
    [t.receipt, references(delivery, "ReceivingAdviceReferencedDocument")],
    [t.preceding, references(settlement, "InvoiceReferencedDocument")],
    [t.accounting, r.texts(settlement, "ReceivableSpecifiedTradeAccountingAccount/ID").join("\n")],
  ])
  const notes = r.all(head, "IncludedNote").map(note).filter(Boolean).map(discount)

  const sections = [
    { title: t.payment, groups: payment, ...(payeeName ? { payee: { pair: [t.payee, payeeName] as const, groups: accounts.length } } : {}) },
    // The name alone stands above.
    ...(payee.groups.flat().some(([label]) => label !== t.name) ? [payee] : []),
    other(t.shipTo, r.first(delivery, "ShipToTradeParty")),
    { title: t.seller, groups: partyGroups(seller) },
    { title: t.buyerDetails, groups: each(buyer.details) },
    other(t.representative, r.first(agreement, "SellerTaxRepresentativeTradeParty")),
    { title: t.attachments, groups: documents.filter((d) => d.kind !== "50" && d.kind !== "130").map((d, i) => [[String(i + 1), documentText(d)] as const]) },
  ]
  const payable = [credit ? t.credited : t.payable, `${amountDue} ${currency}`.trim()] as const
  const owed = claims && !isZero(amountDue) && !lacksPayee ? t.owed[debtor](isNegative ? `${amountDue.slice(1)} ${currency}`.trim() : undefined, isIdentified) : ""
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
    owed,
    vat,
    sections: [...sections, { title: t.other, groups: each(rest) }].filter((s) => s.groups.length).map((s) => ({ title: s.title, groups: s.groups, ...("payee" in s && s.payee ? { payee: s.payee } : {}) })),
    amounts,
  }
}
