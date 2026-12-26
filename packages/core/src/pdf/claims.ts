// Types of documents (BT-3) for which it is not clear who pays whom. The viewer of the website has the same lists;
// its tests compare them with these, so that the viewer and a PDF of the same invoice agree. Not part of the public API.

/**
 * Types that claim no payment, such as a pro forma invoice, a valuation or a document for customs, or that do not say
 * clearly who pays, such as a commission note or the reversal of a debit.
 */
export const WITHOUT_CLAIM: ReadonlyArray<string> = ["102", "130", "202", "203", "204", "325", "382", "456", "457", "458", "553", "751", "817", "870", "935"]
/** Types whose claim was sold to someone else, who is named as the payee. */
export const FACTORED: ReadonlyArray<string> = ["393", "396", "472", "473", "501", "502"]
