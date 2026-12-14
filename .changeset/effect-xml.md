---
"beleglint": minor
---

Parse invoices and Schematron files with Effect's XML decoder. This removes `slimdom` from runtime dependencies. The XPath and XSD engines are unchanged.

The low-level `parseInput` and `parseInputAsync` helpers now return a lightweight document for read-only navigation. Code that uses `slimdom` mutation or serialization methods must parse the original XML separately. XML with a `DOCTYPE` or more than 1,024 levels of nesting is rejected.
