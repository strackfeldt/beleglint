---
"@beleglint/server": minor
---

**Early payment discounts (Skonto).** `/v1/create` takes `paymentDiscounts`, and `/v1/read` returns them. `#SKONTO#` lines are no longer in the `paymentTerms` that `/v1/read` returns, but in this field.
