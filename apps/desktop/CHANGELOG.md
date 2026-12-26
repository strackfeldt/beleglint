# @beleglint/desktop

## 0.3.0

### Minor Changes

- 740eb54: **ZUGFeRD PDFs.** In the Create tab, save an invoice as a ZUGFeRD PDF, with plain pages in German or English or with those of your own PDF. If yours cannot become PDF/A-3, the app says why and offers the plain pages. In the Check tab, save a valid XML invoice as a ZUGFeRD PDF; if converting it from UBL changes something, you see that first. Assistants can do the same with the new tool `create_pdf`. On Linux, the app now always asks before it replaces a file.

### Patch Changes

- 65fe696: **New address of the website.** Links to the documentation and to the explanations of rules now lead to https://beleglint.tstr.app. The old address keeps working.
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

- ef2aad2: **Hint for the ZUGFeRD profiles MINIMUM and BASIC WL.** For a valid file in one of these profiles, the app now says that FeRD, the publisher of ZUGFeRD, regards the profile as an accounting aid, and that it does not count as a full invoice in Germany. The result is still "Valid".
- 27426f8: **Less contact with other servers.** On Windows and Linux, the app no longer downloads a spelling dictionary from Google when it first starts, so spelling mistakes in the text fields are no longer underlined there. When it looks for updates, it no longer sends the random number by which GitHub could have recognised your installation.

### Patch Changes

- 1584cf3: **Invoices with very many mistakes stay readable.** The app shows the 1,000 most important findings and says how many more there are. `check_invoice` tells an AI assistant if findings are missing in its answer.
- 3a3add8: **Notice on ZUGFeRD.** The start page of Check now has the notice that the publisher of ZUGFeRD asks for: which publication the rules come from, and that CEN and DIN permit the use of EN 16931.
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

- 434c28b: **First release.** Check XML and PDF invoices, create XRechnung invoices, and let an AI assistant do both through a local MCP server. The app looks for updates on GitHub.
  
  Bank details stay with whoever they belong to. A new invoice or an assistant's draft no longer takes over the account of a factoring company or of another seller, not even a second account that is easy to overlook. If you remove the payee from an invoice, their bank details go too, and you can put them back with one click if they are yours.

### Patch Changes

- Updated dependencies [1872f1a]
- Updated dependencies [e709a25]
- Updated dependencies [ee17eb5]
  - beleglint@0.5.0
