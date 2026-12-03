# Vendored libraries

These are copied in (not loaded from a CDN) so document checks work offline
in the installed app, and so no third-party server sees when a file is checked.
Files are unmodified copies from the npm packages named below.

| Library | Version | Files | Source | Licence |
|---|---|---|---|---|
| pdf.js (Mozilla), legacy build | 4.10.38 | `pdfjs-4.10.38/pdf.min.mjs`, `pdfjs-4.10.38/pdf.worker.min.mjs` | npm `pdfjs-dist@4.10.38` (`legacy/build/`) | Apache-2.0 |
| jsQR | 1.4.0 | `jsqr-1.4.0/jsQR.js` | npm `jsqr@1.4.0` (`dist/jsQR.js`) | Apache-2.0 |

To upgrade: download the new package with `npm pack <name>@<version>`, copy the
same files, update this table and the paths in `src/js/doc-rules.js` and `sw.js`,
and bump the cache name in `sw.js`.

SHA-256 of each file (check with `sha256sum`):

```
44ec6f011027ee77791386b66c14876a5fc29e20bf0433c07c6726fff7212b72  pdfjs-4.10.38/pdf.min.mjs
bd88805178a26c729db8c0107a5b630cb900ec070f4d8c7529a3e45530afd41d  pdfjs-4.10.38/pdf.worker.min.mjs
bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859  jsqr-1.4.0/jsQR.js
```
