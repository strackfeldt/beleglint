# @beleglint/rules

Unmodified upstream validation artefacts for [beleglint](https://www.npmjs.com/package/beleglint),
plus a generated `manifest.json` (rule sets, versions, validity dates, SHA-256 of every file).
beleglint looks for new upstream releases every night. A maintainer reviews and releases each update after it was
compared with the official KoSIT validator, or for the ZUGFeRD profiles with the publisher's own compiled rules.

## Contents and licences

The files under `data/` are copied byte-for-byte from the upstream releases listed in
`manifest.json` (`sources`) and keep their own licences. This package adds no rules of its own.

| Directory | Upstream | Licence |
| --- | --- | --- |
| `data/en16931/<version>/` | [ConnectingEurope/eInvoicing-EN16931](https://github.com/ConnectingEurope/eInvoicing-EN16931) — preprocessed Schematron (UBL, CII) | EUPL-1.2 (`LICENSE.txt` beside the files) |
| `data/xrechnung-schematron/<version>/` | [itplr-kosit/xrechnung-schematron](https://github.com/itplr-kosit/xrechnung-schematron) | Apache-2.0 (`LICENSE`) |
| `data/kosit-config/<version>/` | [itplr-kosit/validator-configuration-xrechnung](https://github.com/itplr-kosit/validator-configuration-xrechnung) — `scenarios.xml` and XML Schemas (UBL 2.1, UN/CEFACT CII D16B) | Apache-2.0 (`LICENSE`, `NOTICE`) |
| `data/zugferd/<version>/` | ZUGFeRD / Factur-X by [FeRD](https://www.ferd-net.de) and [FNFE-MPE](https://fnfe-mpe.org) — Schematron, code lists and XML Schemas of the profiles MINIMUM, BASIC WL, BASIC and EXTENDED, from [LandrixSoftware/validator-configuration-zugferd](https://github.com/LandrixSoftware/validator-configuration-zugferd) | Apache-2.0 (`LICENSE`), by [FeRD's terms of use](https://www.ferd-net.de/en/ueber-uns/ressourcen-1/veroeffentlichungen/disclaimer-and-rights-of-use-zugferd) |

FeRD's own download asks for personal data. So the ZUGFeRD files come from a public copy of its package, and
`sync.ts` compares each with a second copy in [ZUGFeRD/mustangproject](https://github.com/ZUGFeRD/mustangproject).

This package is an application of the ZUGFeRD publication by FeRD. Content of EN 16931 in it is
reproduced with the permission of CEN and DIN, the owners of the copyright.

The XML Schemas inside the KoSIT configuration are © OASIS (UBL) and UN/CEFACT (CII) under
their respective terms, as redistributed by KoSIT; see the `NOTICE` file.

`manifest.json` and `policy.json` are MIT.

## Not affiliated

This package is not published by CEN, KoSIT, the XRechnung project, FeRD or FNFE-MPE.

## Updating

```sh
node scripts/sync.ts           # download, verify (GitHub SHA-256 digests), write data + manifest
node scripts/sync.ts --verify  # offline: check data/ against manifest.json
node scripts/sync.ts --check   # exit 10 if upstream has newer releases
node scripts/sync.ts --corpus  # download only the conformance test corpus (pinned versions)
```
