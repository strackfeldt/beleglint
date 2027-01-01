---
"beleglint": minor
---

**Custom rules no longer pass documents they are not for.** With a custom rule set for UBL invoices, `validate("<foo/>", { ruleSet: "acme" })` called the document valid, and any CII invoice too. It now rejects with `NoMatchingRuleSet` if the document has another `syntax` than the rule set, unless its `match` names the document. A rule set with an XML Schema still reports the errors of the schema instead, and one with only a schema works as before. Official rule sets chosen by hand no longer pass a single UBL element such as `<cbc:ID>` either. If the syntax is right but none of the rules is for anything in the invoice, the report says so in the new field `ruleSet.noRuleApplied`. If you used one rule set for several syntaxes, add one for each.
