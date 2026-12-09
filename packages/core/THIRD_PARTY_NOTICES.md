# Third-party notices

## fontoxpath (vendored, patched)

`vendor/fontoxpath.js` is fontoxpath 3.34.0 (MIT, © 2017 Martin Middel / FontoXML), patched by
`scripts/vendor-fontoxpath.mjs` so that `xs:decimal` `+ - * div`, `fn:sum` and `fn:avg` compute
exactly instead of with binary floating point. Licence: `vendor/LICENSE.fontoxpath`.

## Runtime dependencies (installed from npm, not bundled)

| Package | Licence |
| --- | --- |
| effect | MIT |
| slimdom | MIT |
| libxml2-wasm (contains libxml2) | MIT |
| prsc, xspattern (fontoxpath dependencies) | MIT |

## Validation rules

Rule files are not part of this package; they come from `@beleglint/rules`, which ships the
unmodified upstream files with their own licences (EN 16931 rules: EUPL-1.2; XRechnung rules and
KoSIT configuration: Apache-2.0). See that package's README.
