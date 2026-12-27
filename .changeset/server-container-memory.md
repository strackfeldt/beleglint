---
"@beleglint/server": patch
---

**A file that uses up the memory of the container no longer ends the server.** When the container reached its memory limit, the system could end the server, most often in the seconds after a start, or refuse small invoices of others at the same time. Now the server ends the worker with that file shortly before, and only its request fails, with `limit-exceeded`. Keep a restart policy all the same.
