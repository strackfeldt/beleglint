# @beleglint/server

## 0.4.4

### Patch Changes

- Updated dependencies [83c5baf]
- Updated dependencies [344af06]
- Updated dependencies [5ad951e]
  - beleglint@0.10.0

## 0.4.3

### Patch Changes

- Updated dependencies [797c01b]
  - beleglint@0.9.0

## 0.4.2

### Patch Changes

- Updated dependencies [7e15a16]
  - beleglint@0.8.2

## 0.4.1

### Patch Changes

- 42d9912: **The website is now at beleglint.com.** Links to the documentation and to the explanations of rules lead to https://beleglint.com.
- Updated dependencies [42d9912]
  - beleglint@0.8.1

## 0.4.0

### Minor Changes

- 39b922c: **See when there are no rules for the date.** If beleglint has no version of the rules for the date of an invoice, it uses the latest one that had started by then, or else the earliest. The new field `ruleSet.notInForce` of the report now says so, with the date and when the rules used apply. The command line and the desktop app show it, and the answers of the server have the field. This is normal for older invoices and changes neither `valid` nor the exit code.
- 37bd64a: **Order and delivery note per line.** `/v1/read` returns those of ZUGFeRD EXTENDED invoices in `orderReference` and `deliveryNoteReference` instead of `unmapped`.
- 572301d: **Early payment discounts (Skonto).** `/v1/create` takes `paymentDiscounts`, and `/v1/read` returns them. `#SKONTO#` lines are no longer in the `paymentTerms` that `/v1/read` returns, but in this field.

### Patch Changes

- 6e57086: **A file that uses up the memory of the container no longer ends the server.** When the container reached its memory limit, the system could end the server, most often in the seconds after a start, or refuse small invoices of others at the same time. Now the server ends the worker with that file shortly before, and only its request fails, with `limit-exceeded`. Keep a restart policy all the same.
- Updated dependencies [df3e42d]
- Updated dependencies [572301d]
- Updated dependencies [37bd64a]
- Updated dependencies [d23e004]
- Updated dependencies [39b922c]
- Updated dependencies [39b922c]
  - beleglint@0.8.0

## 0.3.0

### Minor Changes

- 98e9178: **Check Peppol invoices with the server.** Get the rules of OpenPeppol once with `npx beleglint --peppol peppol-rules --download`, mount the directory and name it in `BELEGLINT_PEPPOL_RULES`. `/v1/validate` then also checks Peppol BIS Billing 3 invoices in UBL. The server never downloads rules itself, and does not start if it cannot use those it was given. Errors no longer name options of the npm package, but what helps with the server.
- 3e27ea8: **Read invoices and create ZUGFeRD PDFs over HTTP.** The server can now do what the package can:
  
  - `/v1/read` returns the content of a UBL, CII or ZUGFeRD invoice as JSON, with a list of everything that has no field.
  - `/v1/create` also creates plain EN 16931 invoices, which need fewer fields than an XRechnung (`"profile": "en16931"`), and a ZUGFeRD PDF in German or English together with the invoice (`"zugferd": { "language": "de" }`).
  - `/v1/create-pdf` turns a CII invoice of any program into a readable ZUGFeRD PDF.
  - `/v1/embed` puts a CII invoice into your own PDF and makes it PDF/A-3, or says why that is not possible.
  
  The description at `/openapi.json` has all of it, with examples for every request, answer and error.

### Patch Changes

- 65fe696: **New address of the website.** Links to the documentation and to the explanations of rules now lead to https://beleglint.tstr.app. The old address keeps working.
- 6fbcee2: **A request that uses up the memory no longer ends the server.** A malicious or very large request could stop the whole server, also in the Docker image, and requests in progress were lost. Each worker is now a process of its own: when its memory runs out, only its request fails, with `limit-exceeded`. JSON with more than 1,000,000 values is refused before it is read. Allow about 900 MB of memory for each worker, and keep a restart policy: when the container reaches its memory limit, the system can still end the server.
- Updated dependencies [d2e9093]
- Updated dependencies [fadb3ca]
- Updated dependencies [2144fac]
- Updated dependencies [98e9178]
- Updated dependencies [0f5dd89]
- Updated dependencies [2144fac]
- Updated dependencies [305ab55]
- Updated dependencies
- Updated dependencies [65fe696]
- Updated dependencies [b352371]
- Updated dependencies [d2e9093]
- Updated dependencies [fadb3ca]
- Updated dependencies [98e9178]
- Updated dependencies [b70bae5]
  - beleglint@0.7.0

## 0.2.0

### Minor Changes

- 1584cf3: **Reports with very many findings.** If an invoice has more findings than a report has room for, the new field `omittedFindings` in the answer says how many are missing, and `counts` has all. The GitHub Action counts them in its summary.

### Patch Changes

- Updated dependencies [8469cbc]
- Updated dependencies [add69a9]
- Updated dependencies [add69a9]
- Updated dependencies [07927f2]
- Updated dependencies [7d1c2c2]
- Updated dependencies [4f377ca]
- Updated dependencies [9d95667]
- Updated dependencies [c7615c8]
- Updated dependencies [080b3a9]
- Updated dependencies [f681ad5]
- Updated dependencies [0616573]
- Updated dependencies [07927f2]
- Updated dependencies [af89830]
  - beleglint@0.6.0

## 0.1.0

### Minor Changes

- 4028e2a: **First release.** Check invoices (XML and PDF) and create XRechnung invoices over HTTP, from any programming language. Runs on your own server, stores nothing and describes its API at `/openapi.json`.

### Patch Changes

- Updated dependencies [1872f1a]
- Updated dependencies [e709a25]
- Updated dependencies [ee17eb5]
  - beleglint@0.5.0
