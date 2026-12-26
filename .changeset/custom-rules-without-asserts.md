---
"beleglint": patch
---

**Custom rules that check nothing are an error.** If a Schematron file had no `<assert>` or `<report>` that could run, for example because `<pattern>` was misspelled, every invoice counted as valid. Now it is a `RuleSetCompileError`, also if only some rules are in the wrong place.
