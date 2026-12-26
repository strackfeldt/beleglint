---
"@beleglint/server": patch
---

**Large invoices no longer end the server on Node 24.** If an invoice used up the memory of a worker, the whole server could stop, and requests in progress were lost. Now only that request fails, with `limit-exceeded`. The Docker image was not affected.
