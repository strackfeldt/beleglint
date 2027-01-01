# @beleglint/desktop

## 0.7.3

### Patch Changes

- Updated dependencies [83c5baf]
- Updated dependencies [344af06]
- Updated dependencies [5ad951e]
  - beleglint@0.10.0

## 0.7.2

### Patch Changes

- d5fd867: **The verdict always belongs to the invoice you see.** If a file changes after it was checked, the app no longer shows or prints the new invoice beside the old verdict: it checks the file again and says so. The same goes for ZUGFeRD PDFs made from it.
- d5fd867: **A failed save keeps your old file.** If replacing a file fails partway, for example because the disk is full, the old one stays as it was. No half-written files are left behind.
- Updated dependencies [797c01b]
  - beleglint@0.9.0

## 0.7.1

### Patch Changes

- 5ed4c70: **What a result does not promise.** Below the result of a check, the app now says that it cannot guarantee that every result is correct or that the recipient accepts the invoice, and that it gives no tax or legal advice.
- Updated dependencies [7e15a16]
  - beleglint@0.8.2

## 0.7.0

### Minor Changes

- 88bc882: **Results as CSV.** After checking many invoices, save one table for Excel with the result, the findings and the rule set of every file.
- 88bc882: **Read an invoice.** Next to the result of the check, the app now shows each invoice as a page you can read, like a letter: who wants money, how much, by when and for what. You can print it and save the files attached to it.

## 0.6.0

### Minor Changes

- d480318: **A calmer window.** The tabs now sit in the title bar, and the window keeps its colour while you resize it or while it opens, instead of flashing white.

## 0.5.0

### Minor Changes

- 2b337a3: **Automatic updates on macOS.** The app now downloads new versions itself and installs them when you quit, or at once with the button in the header. It is signed and checked by Apple, so macOS no longer warns when you first open it. Install this version by hand once and keep the app in the Applications folder; later versions come by themselves.

### Patch Changes

- 42d9912: **The website is now at beleglint.com.** Links to the documentation and to the explanations of rules lead to https://beleglint.com.
- Updated dependencies [42d9912]
  - beleglint@0.8.1

## 0.4.0

### Minor Changes

- b0683cf: **Your logo and colour on ZUGFeRD PDFs.** In the Create tab, "Layout and preview" shows the pages of your invoice while you choose between a business letter and a banner in your colour, and add a logo, an accent colour and a footer text. The preview is marked as a draft and says if the invoice cannot be saved yet. The settings stay on your computer.
  
  **Drawn PDFs look different from before.** Without any settings, invoices from the Create tab are now a business letter with the address placed for a window envelope. PDFs of invoices from others, in the Check tab, and those that assistants create stay as they were.
- 572301d: **Early payment discounts (Skonto).** When you write an invoice, you can add discounts for early payment, such as 2 % within 14 days. The form shows the last day, the discount and what is then left to pay. AI assistants can add discounts, too, when they create an invoice or prepare a draft.
- 39b922c: **See when there are no rules for the date.** If beleglint has no version of the rules for the date of an invoice, it uses the latest one that had started by then, or else the earliest. The new field `ruleSet.notInForce` of the report now says so, with the date and when the rules used apply. The command line and the desktop app show it, and the answers of the server have the field. This is normal for older invoices and changes neither `valid` nor the exit code.

### Patch Changes

- Updated dependencies [df3e42d]
- Updated dependencies [572301d]
- Updated dependencies [37bd64a]
- Updated dependencies [d23e004]
- Updated dependencies [39b922c]
- Updated dependencies [39b922c]
  - beleglint@0.8.0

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
