<img src="assets/icon.svg" width="64" height="64" alt="">

# beleglint

[English](README.md) · **Deutsch**

Prüfe XRechnung, ZUGFeRD, Factur-X und andere E-Rechnungen nach EN 16931 in TypeScript, und erstelle
XRechnungen. beleglint kommt bei allen 1.293 Testrechnungen zum selben Ergebnis wie der offizielle
KoSIT-Validator. Läuft in Node, im Browser und in Cloudflare Workers. Ohne Java. MIT.

**[Im Browser ausprobieren](https://beleglint.vercel.app/de)** · [Dokumentation](https://beleglint.vercel.app/de/docs) ·
[Regelübersicht](https://beleglint.vercel.app/de/rules) · [npm-Paket](https://www.npmjs.com/package/beleglint)

Eine Datei prüfst du auf der Kommandozeile mit `npx beleglint rechnung.xml` ([Optionen](https://beleglint.vercel.app/de/docs/cli)), oder im Code:

```sh
npm install beleglint
```

```ts
import { validate } from "beleglint"

const report = await validate(xmlOrPdfBytes)
report.valid        // true, wenn jeder Schritt gelaufen ist und es keine Fehler gab
report.ruleSet      // z. B. { id: "xrechnung-cii", version: "2.6.0+kosit.2026-08-31", reason: "…" }
report.findings     // [{ ruleId: "BR-CO-16", severity: "error", message, location, step }]
```

Rechnungen erstellst du mit `createInvoice` aus [`beleglint/create`](https://beleglint.vercel.app/de/docs/create).

beleglint führt die **offiziellen** Schematron-Regeln und XML-Schemas zu EN 16931 und XRechnung aus,
dieselben Dateien wie der KoSIT-Validator, aber mit eigener Engine. Jede Änderung wird vor der
Veröffentlichung mit dem KoSIT-Validator verglichen.
[So funktioniert der Vergleich, und das wird nicht geprüft](https://beleglint.vercel.app/de/docs/conformance)

> beleglint ist nicht der offizielle KoSIT-Validator und nicht mit KoSIT, CEN oder FeRD verbunden.

Wenn du an beleglint selbst mitarbeiten willst, lies [CONTRIBUTING.md](CONTRIBUTING.md) (auf Englisch). Der
Code steht unter der [MIT-Lizenz](LICENSE); die Regeldateien behalten ihre [ursprünglichen Lizenzen](packages/rules#contents-and-licences).
