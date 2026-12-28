<img src="assets/icon.svg" width="64" height="64" alt="">

# beleglint

[English](README.md) · **Deutsch**

E-Rechnungen prüfen, lesen und erstellen: im Browser, auf deinem Computer oder in deiner eigenen Software. Für
XRechnung, ZUGFeRD, Factur-X und andere Rechnungen nach EN 16931.

Die TypeScript-Bibliothek prüft und liest sie und erstellt XRechnungen, die der offizielle KoSIT-Validator akzeptiert,
auch als ZUGFeRD-PDF, und Peppol-Rechnungen. beleglint kommt bei allen mehr als 5.000 Testrechnungen für EN 16931 und XRechnung zum selben Ergebnis wie der offizielle
KoSIT-Validator. Läuft in Node, im Browser und in Cloudflare Workers. Ohne Java. MIT.

**[Im Browser ausprobieren](https://beleglint.com/de)** · [Dokumentation](https://beleglint.com/de/docs) ·
[Regelübersicht](https://beleglint.com/de/rules) · [npm-Paket](https://www.npmjs.com/package/beleglint)

Eine Datei prüfst du auf der Kommandozeile mit `npx beleglint rechnung.xml` ([Optionen](https://beleglint.com/de/docs/cli)), oder im Code:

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

Aus jeder anderen Sprache prüfst du Rechnungen mit der kostenlosen [API](https://beleglint.com/de/docs/api) oder einem eigenen [Server](https://beleglint.com/de/docs/server).

Rechnungen erstellst du mit `createInvoice` aus [`beleglint/create`](https://beleglint.com/de/docs/create).

beleglint führt die **offiziellen** Schematron-Regeln und XML-Schemas zu EN 16931, XRechnung und den
ZUGFeRD-/Factur-X-Profilen mit eigener Engine aus. Vor jeder Veröffentlichung werden die Ergebnisse für EN 16931
und XRechnung mit dem KoSIT-Validator verglichen. Für die ZUGFeRD-Profile MINIMUM, BASIC WL, BASIC und EXTENDED
hat KoSIT keine Regeln; sie werden mit den kompilierten Regeln verglichen, die die Herausgeber von ZUGFeRD
mitliefern.
[So funktioniert der Vergleich, und das wird nicht geprüft](https://beleglint.com/de/docs/conformance)

> beleglint ist nicht der offizielle KoSIT-Validator und nicht mit KoSIT, CEN oder FeRD verbunden.

Wenn du an beleglint selbst mitarbeiten willst, lies [CONTRIBUTING.md](CONTRIBUTING.md) (auf Englisch). Der
Code steht unter der [MIT-Lizenz](LICENSE); die Regeldateien behalten ihre [ursprünglichen Lizenzen](packages/rules#contents-and-licences).
