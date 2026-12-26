---
"beleglint": patch
---

**Lines with several prices.** ZUGFeRD EXTENDED can state further prices of a line for information. `readInvoice` now reads the one that applies. Before, the price was missing and all of them were in `unmapped`; now only the others are there.
