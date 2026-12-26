---
"@beleglint/server": patch
---

**A request that uses up the memory no longer ends the server.** A malicious or very large request could stop the whole server, also in the Docker image, and requests in progress were lost. Each worker is now a process of its own: when its memory runs out, only its request fails, with `limit-exceeded`. JSON with more than 1,000,000 values is refused before it is read. Allow about 900 MB of memory for each worker, and keep a restart policy: when the container reaches its memory limit, the system can in rare cases still end the server.
