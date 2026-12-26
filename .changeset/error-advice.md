---
"beleglint": minor
---

**Error messages in your own words.** Some messages advise an option or function of this package, such as `maxTags`, which means nothing to the users of your program. Such an `InputError`, `NoMatchingRuleSet` or `PdfInputError` now also has `advice`, with the message without that part (`problem`) and a `code` for what would help. The messages stay the same.
