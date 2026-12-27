---
"beleglint": minor
---

**Order and delivery note per line, in ZUGFeRD EXTENDED.** With `profile: "extended"`, each line can name its own order (`orderReference`) and its delivery note (`deliveryNoteReference`), with their dates and the line in the delivery note. The invoice can have a `deliveryNoteReference`, too. If the invoice and a line name different orders or delivery notes, you get an error, and so you do in the other profiles, which have no fields for this.

`readInvoice` returns them from the same fields instead of `unmapped`. `beleglint convert` keeps them in EXTENDED and lists them as differences in any other result.

Pages drawn by `createInvoicePdf` show them at each line, in every layout.
