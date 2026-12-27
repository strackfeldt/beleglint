---
"beleglint": minor
---

**Early payment discounts (Skonto), and the ZUGFeRD profile EXTENDED.** Give `createInvoice` a percentage with a number of days or a last day in the new field `paymentDiscounts`. XRechnung gets the `#SKONTO#` line that it prescribes. The new profile `"extended"` writes ZUGFeRD EXTENDED, where the recipient's software can read the discount from fields. In plain EN 16931 and Peppol it is a line of the payment terms. If the amount you give does not match the percentage, you get an error. The command line has `--profile extended` for `create` and `convert`.

`readInvoice` returns discounts in the same field, from EXTENDED and from `#SKONTO#` lines, so `convert` keeps them. These lines are no longer in `paymentTerms`; if your program looks for them there, use `paymentDiscounts`.

`createInvoicePdf` now says the discounts of EXTENDED invoices in words, such as "2 % discount for payment by 5 Jan 2027 (7.14 EUR)", instead of listing their fields under "Further information". If the last day of a discount is also given as a due date, it stands with the discount, and "Due date" shows when the full amount is due.
