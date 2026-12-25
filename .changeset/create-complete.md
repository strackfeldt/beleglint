---
"beleglint": minor
---

**Create more kinds of invoices.** `createInvoice` now also writes plain EN 16931 with `profile: "en16931"`, which is the XML of the ZUGFeRD/Factur-X profile EN 16931 (COMFORT), too. Fields that only XRechnung requires, such as the buyer reference and the seller's contact, are optional there, also in the types. XRechnung stays the default.

`createInvoice` now has a field for every term of EN 16931, in UBL and CII:

- Prices and VAT: gross price and price discount, the VAT total in a second currency, the tax point date, and the VAT categories `L`, `M` and `B`
- Payment: cards, several bank accounts, accounts without an IBAN, a payee, and the seller's tax representative
- Items: standard numbers such as a GTIN, classifications, attributes and country of origin
- References: sales order, despatch and receiving advice, tender, invoiced object, accounting reference and delivery location
- Attachments as a link or only a reference, notes with a subject code, and reason codes without a text

Plain EN 16931 also accepts every invoice type code of the standard.
