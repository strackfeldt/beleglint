---
"beleglint": patch
---

**Texts of nothing but line breaks no longer use up the memory.** A PDF of 4 KB could end the process with "JavaScript heap out of memory", because its XML had millions of line breaks in one text. The memory now depends on the size of the XML, not on what characters are in it. The same goes for texts of white space, for accented letters, for other encodings than UTF-8, and for namespaces that are not valid addresses. `beleglint read` also writes such texts, however long they become as JSON. If the payment terms have more than a million lines, the report is incomplete and names the rule that was not checked.
