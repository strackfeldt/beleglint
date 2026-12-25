---
"beleglint": minor
---

**A limit for very large invoices.** An invoice may now have up to 1.5 million tags and attributes, as XML or in a PDF; a larger one is an `InputError`. Before, a small XML file with very many tags could use up all memory. 10,000 lines with many details still work without a change. For larger invoices, raise the limit with the option `maxTags`, or with `--max-tags` on the command line. Large attachments do not count.

Elements nested more than 256 deep and names of more than 10,000 characters are now an `InputError` as well, and unusual names or namespaces no longer slow down the validation. Neither do very many errors: an invoice with 50,000 wrong dates could take over a minute. A `maxTags` that is not a number is reported as such.
