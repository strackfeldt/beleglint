---
"beleglint": minor
---

**Unusual values are checked like by the KoSIT validator.** In rare cases, beleglint accepted an invoice that the official validator rejects, or the other way around:

- Numbers with more than about 15 digits are now calculated and compared exactly. Before, `19.0000000000000001` counted as `19`, and a difference of a cent in very large amounts could go unnoticed, while correct totals from about 10 trillion on were rejected. The report is no longer incomplete for integers above 2<sup>53</sup>.
- Only spaces, tabs and line breaks count as white space, as XML says. A field with nothing but a no-break space was treated as empty.
- Emoji and other rare characters count as one character, and texts with them are sorted and searched correctly. Digits and letters that are new in Unicode are treated like by the official validator, whatever browser or version of Node you use.
- Files with XML 1.1 worked before and are no longer supported. Any version other than 1.0 is rejected with a clear message, however they are encoded and also if they are passed as text.
- Files whose bytes do not fit the encoding that they declare are rejected, and UTF-16 is also read without a byte order mark.
- Names of elements, attributes and processing instructions follow the official validator, also in extensions with Czech, Greek or Cyrillic names.
- XML that is passed as text is read correctly if it declares another encoding than UTF-8.
- If the match of a custom rule set cannot be evaluated, the report is no longer complete and says so. Before, another rule set was used without a word.
- The XML Schema check of the official rule sets now treats white space around dates, unusual web addresses, and invalid characters in embedded files like the official validator.
- Rules that look at more than about 100,000 values at once no longer fail.
