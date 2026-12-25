---
"beleglint": patch
---

**Custom rules with long numbers.** Check digits such as those of an IBAN are now calculated exactly in your own Schematron rules, and `format-integer(5, '00')` returns `05`. Before, the first gave a wrong or incomplete result and the second returned `5`.
