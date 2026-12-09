# @beleglint/rules

Unmodified upstream validation artefacts for [beleglint](https://www.npmjs.com/package/beleglint),
plus a generated `manifest.json` (rule sets, versions, validity dates, SHA-256 of every file).
Updated automatically from upstream releases; every update is checked against the official KoSIT
validator before release.

## Contents and licences

The files under `data/` are copied byte-for-byte from the upstream releases listed in
`manifest.json` (`sources`) and keep their own licences. This package adds no rules of its own.

| Directory | Upstream | Licence |
| --- | --- | --- |
| `data/en16931/<version>/` | [ConnectingEurope/eInvoicing-EN16931](https://github.com/ConnectingEurope/eInvoicing-EN16931) — preprocessed Schematron (UBL, CII) | EUPL-1.2 (`LICENSE.txt` beside the files) |
| `data/xrechnung-schematron/<version>/` | [itplr-kosit/xrechnung-schematron](https://github.com/itplr-kosit/xrechnung-schematron) | Apache-2.0 (`LICENSE`) |
| `data/kosit-config/<version>/` | [itplr-kosit/validator-configuration-xrechnung](https://github.com/itplr-kosit/validator-configuration-xrechnung) — `scenarios.xml` and XML Schemas (UBL 2.1, UN/CEFACT CII D16B) | Apache-2.0 (`LICENSE`, `NOTICE`) |

The XML Schemas inside the KoSIT configuration are © OASIS (UBL) and UN/CEFACT (CII) under
their respective terms, as redistributed by KoSIT; see the `NOTICE` file.

`manifest.json` and `policy.json` are MIT.

## Not affiliated

This package is not published by CEN, KoSIT or the XRechnung project.

## Updating

```sh
node scripts/sync.ts           # download, verify (GitHub SHA-256 digests), write data + manifest
node scripts/sync.ts --verify  # offline: check data/ against manifest.json
node scripts/sync.ts --check   # exit 10 if upstream has newer releases
node scripts/sync.ts --corpus  # download only the conformance test corpus (pinned versions)
```
