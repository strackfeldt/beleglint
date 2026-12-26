# Third-party notices

## fontoxpath (vendored, patched)

`vendor/fontoxpath.js` is fontoxpath 3.34.0 (MIT, © 2017 Martin Middel / FontoXML), patched by
`scripts/vendor-fontoxpath.mjs` so that `xs:decimal` `+ - * div`, `fn:sum` and `fn:avg` compute
exactly instead of with binary floating point. Licence: `vendor/LICENSE.fontoxpath`.

## Bundled in `dist`

| Package | Licence | Where |
| --- | --- | --- |
| effect | MIT, © 2023 Effectful Technologies Inc | `dist/index.js`, `dist/workerd/index.js` |
| libxml2-wasm | MIT, © 2023 James Lan | `dist/promise-libxml2.js` (without the WebAssembly), `dist/workerd/` |
| libxml2 | MIT, © Daniel Veillard | `dist/workerd/libxml2.wasm` |

Their licence texts are at the end of this file.

## Runtime dependencies (installed from npm, not bundled)

| Package | Licence |
| --- | --- |
| libxml2-wasm (contains libxml2) | MIT |
| prsc, xspattern (fontoxpath dependencies) | MIT |

## Validation rules

Rule files are not part of this package; they come from `@beleglint/rules`, which ships the
unmodified upstream files with their own licences (EN 16931 rules: EUPL-1.2; XRechnung rules,
KoSIT configuration and ZUGFeRD / Factur-X rules: Apache-2.0). See that package's README.

### ZUGFeRD / Factur-X

beleglint is an application of the ZUGFeRD publication by FeRD. Content of EN 16931 in it is
reproduced with the permission of CEN and DIN, the owners of the copyright.
([FeRD's terms of use](https://www.ferd-net.de/en/ueber-uns/ressourcen-1/veroeffentlichungen/disclaimer-and-rights-of-use-zugferd))

## Licence texts

### effect

```text
MIT License

Copyright (c) 2023 Effectful Technologies Inc

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### libxml2-wasm

```text
MIT License

Copyright (c) 2023 James Lan

This license applies to the libxml2-wasm wrapper code only. The published
npm package additionally bundles a WebAssembly build of libxml2, which is
distributed under its own license; see LICENSE.libxml2 for the libxml2
copyright notice and license terms.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### libxml2

```text
This package bundles a WebAssembly build of libxml2 (in lib/libxml2raw.mjs).
The libxml2 source code is distributed under the following license:

Except where otherwise noted in the source code (e.g. the files dict.c and
list.c, which are covered by a similar licence but with different Copyright
notices) all the files are:

 Copyright (C) 1998-2012 Daniel Veillard.  All Rights Reserved.
 Copyright (C) The Libxml2 Contributors.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is fur-
nished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FIT-
NESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
