---
"beleglint": minor
---

**Limits for unusual invoices.** beleglint now limits the number of tags and attributes, the length of names, how deep elements are nested, and the size of a report. XML far beyond that used up all memory or took minutes. Update if you check invoices from others. A file within the limits can still take many seconds and more than 1 GB of memory, so check files from strangers [in a separate process with limits for memory and time](https://beleglint.vercel.app/docs/errors#files-from-strangers). Real invoices still work without a change, also with 10,000 lines and many details.

- An invoice may have up to 1.5 million tags and attributes, as XML or in a PDF. For larger ones, raise the limit with the option `maxTags` of `validate` and `readInvoice`, or with `--max-tags` on the command line. A `maxTags` that is not a whole number is a `TypeError`.
- Names may have 10,000 characters, elements may be nested 256 deep and have 50,000 attributes each. An invoice beyond a limit is an `InputError` that says which one.
- A report has at most 100,000 findings with 50 million characters in all. The new field `omittedFindings` says how many are left out. `valid`, `complete` and `counts` follow from all of them. In the same way, `problems` has at most 10,000 entries, and the new field `omittedProblems` has the number of the others.
- Unusually long values, names and paths are shortened in messages and locations, with "…" in their place. Findings of ordinary invoices do not change.
- An empty or blank CDATA section between elements, such as `<![CDATA[]]>`, is accepted, as by the KoSIT validator. Before, the invoice was rejected by mistake. With text beside it, the mistake is reported once, no longer twice.
