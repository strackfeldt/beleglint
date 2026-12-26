---
"beleglint": patch
---

**Custom rules that check nothing are an error.** If a custom rule set had no `<assert>` or `<report>` that could run, for example because `<pattern>` was misspelled, every invoice counted as valid. Now it is a `RuleSetCompileError`, also if only some of the rules are in the wrong place. Files that others include still need no rules of their own.
