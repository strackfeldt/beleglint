// Invoice type codes (BT-3) as EN 16931 lists them for UBL, from UNTDID 1001 (BR-CL-01).

/** Written as a UBL CreditNote. EN 16931 lists 81 for both documents; it is a credit note. */
export const CREDIT_NOTE_CODES = [
  "81", "83", "261", "262", "296", "308", "381", "396", "420", "458", "502", "503", "532",
] as const

/** Written as a UBL Invoice. */
export const INVOICE_CODES = [
  "71", "80", "82", "84", "102", "130", "202", "203", "204", "211", "218", "219", "295", "325", "326", "331", "380", "382",
  "383", "384", "385", "386", "387", "388", "389", "390", "393", "394", "395", "456", "457", "471", "472", "473", "500", "501",
  "527", "553", "575", "623", "633", "751", "780", "817", "870", "875", "876", "877", "935",
] as const

/** The codes of XRechnung (BR-DE-17). */
export const XRECHNUNG_CODES = ["326", "380", "381", "384", "389", "875", "876", "877"] as const

/**
 * The codes of Peppol BIS Billing 3 (PEPPOL-EN16931-P0100, P0101), without 389: self-billed invoices have a
 * specification of their own there. Of these, 326 and 384 are only for some countries (P0112).
 */
export const PEPPOL_CODES = [
  "71", "80", "82", "84", "102", "218", "219", "326", "331", "380", "382", "383", "384", "386", "388", "393", "395", "553",
  "575", "623", "780", "817", "870", "875", "876", "877", "81", "83", "381", "396", "532",
] as const

/** Payment means (BT-81, UNTDID 4461) that credit an account: the codes of the method "transfer". */
export const TRANSFER_CODES = ["2", "6", "13", "15", "17", "19", "28", "30", "32", "34", "35", "37", "39", "41", "42", "45", "50", "52", "53", "56", "58", "93", "94", "95"] as const

export const isCreditNote = (typeCode: string | undefined): boolean => (CREDIT_NOTE_CODES as ReadonlyArray<string | undefined>).includes(typeCode)
