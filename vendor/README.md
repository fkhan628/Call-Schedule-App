# vendor/

Third-party code this app serves from its own folder, so that the page's Content-Security-Policy names no
third-party script host for it. Each file is the upstream bytes, unchanged, pinned by hash. A new version is a new
file name and a new hash, checked on a local serve (`CSP_LOCAL=1 node build.js`) before it ships.

| File | What | Source | sha384 (base64) | License |
|---|---|---|---|---|
| `react-18.3.1.production.min.js` | React 18.3.1 (umd) | the npm tarball's `umd/` build, byte for byte | in `index-source.html`'s `<script integrity>` (SRI) | MIT, `LICENSE-react.txt` |
| `react-dom-18.3.1.production.min.js` | ReactDOM 18.3.1 (umd) | the npm tarball's `umd/` build, byte for byte | in `index-source.html`'s `<script integrity>` (SRI) | MIT, `LICENSE-react.txt` |
| `xlsx-0.20.3.mjs` | SheetJS Community Edition 0.20.3 (ES module) | `https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs`, fetched 2026-12-06 | `Z4EKe5a5DXkOl0inZS9gbLhWC3oWGsUGEe39GJ62+77NMKyfNjPWtP1Ilgb1Jzzy` | Apache-2.0, `LICENSE-sheetjs.txt` |

**SheetJS** (release G, 2026-12-06): only the scheduler's Excel upload of the prior-totals template uses it, through
`await import("./vendor/xlsx-0.20.3.mjs")` in `handleTemplateUpload`. A dynamic `import()` can't carry SRI, so the
pin is `test/sync-guards.js` XG1 (the file must hash to the value above) and XG2 (the module, executed on the app's
own parse path). It replaced the CDN's 0.20.0, which CVE-2024-22363 affects (a ReDoS, fixed in 0.20.2; see
`https://cdn.sheetjs.com/advisories/CVE-2024-22363.html`). Before the switch, 50 template-shaped workbooks (5 shapes,
written by both versions, in xlsx / xls / biff8 / xlsb / ods) were read by both versions on the app's path
(`XLSX.read(buf, {type:"array"})` → the first sheet → `sheet_to_json(ws, {defval:0})`): every output was identical.
The module imports nothing, so the CSP needs nothing beyond this folder.
