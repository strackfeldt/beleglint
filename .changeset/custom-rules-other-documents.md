---
"beleglint": minor
---

**Custom rules no longer pass documents they are not for.** With a custom rule set for UBL invoices, `validate("<foo/>", { ruleSet: "acme" })` called the document valid, and any CII invoice too. It now rejects with `NoMatchingRuleSet` if the document has another `syntax` than the rule set, unless its `match` names the document or it has an XML Schema. If the syntax is right but none of the rules is for anything in the invoice, the report says so in the new field `ruleSet.noRuleApplied`. If you used one rule set for several syntaxes, add one for each.
