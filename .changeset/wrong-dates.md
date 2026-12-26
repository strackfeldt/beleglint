---
"beleglint": minor
---

**A wrong `date` is an error.** `validate(xml, { date: "31.12.2026" })` used some version of the rules without a word, and the invoice could count as valid. Now anything but an existing day as `YYYY-MM-DD` is a `TypeError`, also in the Effect API, where it is a defect. The command line already refused such dates.
