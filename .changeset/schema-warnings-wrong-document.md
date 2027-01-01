---
"beleglint": patch
---

**Custom rules no longer pass a wrong document if schema errors are only warnings.** With `severityOverrides: { XSD: "warning" }` and Schematron rules that run despite schema errors, a document that the rule set is not for, such as `<foo/>` or a CII invoice with rules for UBL, was still `valid`. It now rejects with `NoMatchingRuleSet`, as without a schema.
