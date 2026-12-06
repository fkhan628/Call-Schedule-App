#!/usr/bin/env node
/*
 * DSG Call Schedule — build step (committed; run by CI and reproducible locally).
 *
 * Transpiles the single <script type="text/babel"> block in index-source.html
 * into plain React.createElement JS and writes index.html. Everything else in
 * the HTML is copied byte-for-byte.
 *
 * Hard rules (these are the ones that have broken the app before):
 *   - Classic JSX runtime (global React UMD). NOT automatic react/jsx-runtime.
 *   - development:false (no __self/__source debug props).
 *   - preset-env targeting Safari 11.
 *   - The transpiled body must contain ZERO injected `import` statements.
 *   - No automatic-runtime artifacts (jsx-runtime / _jsx).
 * If any gate fails, the build exits non-zero and writes nothing — so a bad
 * build can never be deployed.
 *
 * Usage: node build.js [sourceFile] [outFile]
 *        defaults: index-source.html -> index.html
 */
const fs = require("fs");
const babel = require("@babel/core");

const SRC = process.argv[2] || "index-source.html";
const OUT = process.argv[3] || "index.html";

// ── Mojibake gate ───────────────────────────────────────────────────────
// Twice now a PowerShell 5.1 text round-trip has double-encoded a source
// file's UTF-8 (em-dashes/checkmarks corrupted). A blanket non-ASCII check
// can't work — this source legitimately carries thousands of non-ASCII
// characters (em-dashes, box-drawing rules, arrows, emoji) — but the three
// corruption signatures below never occur here legitimately. The needles
// are built from code points so this file never contains them literally
// and can be scanned like everything else.
const seq = (...cps) => String.fromCharCode(...cps);
const MOJIBAKE = [
  ["a-circumflex + euro (U+00E2 U+20AC)", seq(0xE2, 0x20AC)],   // UTF-8 punctuation read as cp1252
  ["replacement-char triplet (U+00EF U+00BF U+00BD)", seq(0xEF, 0xBF, 0xBD)],
  ["A-circumflex + space (U+00C2 U+0020)", seq(0xC2, 0x20)],    // NBSP second-byte artifact
];
// Sweep EVERY tracked text file (git ls-files minus binary extensions), not
// an allowlist: with a list, a newly tracked file isn't covered until someone
// remembers to add its name; with the sweep it's covered the moment it's
// committed. Fail-closed — if enumeration fails, an empty scan must not pass
// silently as "no mojibake".
const SCAN = (() => {
  try {
    const out = require("child_process").execSync("git ls-files", { encoding: "utf8" });
    const BINARY = /\.(png|jpg|jpeg|gif|ico|webp|svg|woff2?|ttf|eot|otf|pdf|zip|mp3|mp4)$/i;
    const files = out.split("\n").map(s => s.trim()).filter(Boolean).filter(f => !BINARY.test(f));
    if (files.length === 0) throw new Error("git ls-files returned no files");
    return files;
  } catch (e) {
    console.error("FAIL: mojibake sweep could not enumerate tracked files: " + (e && e.message ? e.message : e));
    process.exit(1);
  }
})();
{
  const hits = [];
  for (const f of SCAN) {
    if (!fs.existsSync(f)) continue;
    const text = fs.readFileSync(f, "utf8");
    for (const [label, needle] of MOJIBAKE) {
      let idx = text.indexOf(needle);
      while (idx !== -1) {
        const line = text.slice(0, idx).split("\n").length;
        hits.push(`${f}:${line} — ${label}`);
        idx = text.indexOf(needle, idx + 1);
      }
    }
  }
  if (hits.length) {
    console.error("FAIL: mojibake byte sequences in tracked source (a text round-trip corrupted UTF-8):");
    hits.forEach(h => console.error("  " + h));
    console.error("Restore the affected file(s) from git and redo the edit with a UTF-8-safe tool.");
    process.exit(1);
  }
}

const html = fs.readFileSync(SRC, "utf8");

// Locate the babel block (tolerant of attribute spacing).
const OPEN = /<script\s+type=["']text\/babel["']\s*>/i;
const openMatch = html.match(OPEN);
if (!openMatch) {
  console.error('FAIL: no <script type="text/babel"> block found in ' + SRC);
  process.exit(1);
}
const openTag = openMatch[0];
const openIdx = openMatch.index;
const bodyStart = openIdx + openTag.length;
const closeIdx = html.indexOf("</script>", bodyStart);
if (closeIdx === -1) {
  console.error("FAIL: babel block has no closing </script>");
  process.exit(1);
}

const before = html.slice(0, openIdx);
const jsx = html.slice(bodyStart, closeIdx);
const after = html.slice(closeIdx + "</script>".length);

if (OPEN.test(after)) {
  console.error("FAIL: more than one text/babel block — build assumes exactly one.");
  process.exit(1);
}

let result;
try {
  result = babel.transformSync(jsx, {
    babelrc: false,
    configFile: false,
    compact: false,
    comments: false,
    presets: [
      ["@babel/preset-env", { targets: { safari: "11" }, modules: false }],
      ["@babel/preset-react", { runtime: "classic", development: false }],
    ],
  });
} catch (e) {
  console.error("FAIL: Babel transform threw:\n" + (e && e.message ? e.message : e));
  process.exit(1);
}

const code = result.code;
const fail = (m) => { console.error("FAIL: " + m); process.exit(1); };

// Gate 1: no injected imports in the transpiled body.
const importLines = code.split("\n").filter((l) => /^\s*import[\s{]/.test(l));
if (importLines.length) fail("transpiled body contains import statements:\n" + importLines.join("\n"));

// Gate 2: classic runtime actually used; no automatic-runtime artifacts.
if (!code.includes("React.createElement")) fail("no React.createElement in output — JSX did not transpile.");
if (code.includes("react/jsx-runtime") || code.includes("_jsxRuntime") || /\b_jsx\b/.test(code)) {
  fail("automatic runtime artifacts present (jsx-runtime/_jsx).");
}

const built = before + '<script type="text/javascript">\n' + code + "\n  </script>" + after;

// ── Content-Security-Policy (security review 2026-12-05, release E, M30) ──
// The page's <meta http-equiv="Content-Security-Policy"> is written here, in place of index-source.html's marker, so
// each inline script is allowed by its own sha256 — hashed on the page AS BUILT (after CI's APP_VERSION bump). An
// inline script that changes without a rebuild is then not run at all, never run by a stale allowance. Everything
// else a script, a style, a font or a connection may come from is named below; anything not named is refused by the
// browser (a meta CSP cannot be report-only). A host the app starts to need goes here, then onto a local serve.
const CSP_MARK = "__CSP_BUILT_BY_BUILD_JS__";
const CSP_HOSTS = {
  // push: OneSignal's SDK (cdn) and its app-config sync, a JSONP script from api.onesignal.com (seen at the real origin).
  // SheetJS (the Excel import's import()) is served from this app's folder since release G (vendor/xlsx-0.20.3.mjs), so
  // SheetJS's CDN host is no longer named: OneSignal is the only third-party script host left (sync-guards XG1).
  script: ["https://cdn.onesignal.com", "https://api.onesignal.com", "https://onesignal.com"],
  style: ["https://fonts.googleapis.com", "https://cdn.onesignal.com", "https://onesignal.com"], // the app's fonts; OneSignal's prompt
  font: ["https://fonts.gstatic.com"],
  connect: ["https://xqongyahdnkozqunpwmu.supabase.co", "https://onesignal.com", "https://*.onesignal.com"], // this project's API and edge functions; OneSignal
  frame: ["https://onesignal.com", "https://*.onesignal.com"],
};
// This app's own folder (release F, 2026-12-05 — DAV's 2257 note; Faraz's go at 23:04): 'self' is the whole
// fkhan628.github.io origin, which also serves Faraz's other Pages sites (/Silvis-Call-Schedule/ and any other repo's),
// so a script there could run here. A source with a path matches only under it (case-sensitive, as Pages is), so the
// page's own scripts come from this folder alone. Workers likewise, plus OneSignal's: its dashboard serves the worker
// from the origin root (see OneSignal's init in index-source.html), named here by its exact path.
// A local serve (http://127.0.0.1:…) is not that folder: `CSP_LOCAL=1 node build.js` writes 'self' in their place for
// that serve only — CI never sets it, and index.html is CI's (git restore it before a commit).
const APP_HOME = "https://fkhan628.github.io/Call-Schedule-App/";
const ONESIGNAL_WORKER = "https://fkhan628.github.io/OneSignalSDKWorker.js";
const CSP_LOCAL = process.env.CSP_LOCAL === "1";
const SCRIPT_SELF = CSP_LOCAL ? ["'self'"] : [APP_HOME];
const WORKER_SELF = CSP_LOCAL ? ["'self'"] : [APP_HOME, ONESIGNAL_WORKER];
const markAt = built.indexOf(CSP_MARK);
if (markAt === -1 || built.indexOf(CSP_MARK, markAt + 1) !== -1) fail("the CSP marker must appear exactly once in " + SRC + " (" + CSP_MARK + ").");
const firstScript = built.search(/<script[\s>]/i);
if (firstScript !== -1 && firstScript < markAt) fail("the CSP meta must come before the first <script> (a script above it runs unguarded).");
const inlineHashes = [];
built.replace(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi, (m, attrs, body) => {
  if (attrs && /\ssrc\s*=/i.test(attrs)) return m; // a src script is allowed by its host ('self' for ours)
  // (the HTML parser turns CR LF and a lone CR into LF before a script's text exists: hash what it will run)
  inlineHashes.push("'sha256-" + require("crypto").createHash("sha256").update(body.replace(/\r\n?/g, "\n"), "utf8").digest("base64") + "'");
  return m;
});
if (inlineHashes.length < 3) fail("expected at least 3 inline scripts (the version reset, the module loader, the app) — found " + inlineHashes.length + ".");
const CSP = [
  "default-src 'self'",
  ["script-src", ...SCRIPT_SELF, ...inlineHashes, ...CSP_HOSTS.script].join(" "),
  ["style-src", "'self'", "'unsafe-inline'", ...CSP_HOSTS.style].join(" "), // React's style attributes and the dark sheet
  ["font-src", "'self'", "data:", ...CSP_HOSTS.font].join(" "),
  "img-src 'self' data: blob: https:",
  ["connect-src", "'self'", ...CSP_HOSTS.connect].join(" "),
  ["worker-src", ...WORKER_SELF].join(" "),
  ["frame-src", ...CSP_HOSTS.frame].join(" "),
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");
if (/["<>]/.test(CSP)) fail("the CSP text must not hold a double quote or an angle bracket (it sits in an HTML attribute).");
if (!CSP_LOCAL && /(script|worker)-src[^;]*'self'/.test(CSP)) fail("script-src / worker-src must name this app's folder, not 'self' (the whole origin).");
const out = built.slice(0, markAt) + CSP + built.slice(markAt + CSP_MARK.length);
if (out.includes(CSP_MARK)) fail("the CSP marker is still in the output.");
fs.writeFileSync(OUT, out, "utf8");

const ver = (html.match(/var APP_VERSION = "([^"]+)"/) || [])[1] || "unknown";
const ceCount = (code.match(/React\.createElement/g) || []).length;
console.log("OK  build complete");
console.log("    APP_VERSION         : " + ver);
console.log("    createElement calls : " + ceCount);
console.log("    injected imports    : 0");
console.log("    CSP inline hashes   : " + inlineHashes.length);
console.log("    CSP scripts from    : " + (CSP_LOCAL ? "'self' — LOCAL SERVE BUILD (CSP_LOCAL=1): never commit or deploy this index.html" : APP_HOME + " (a local serve needs CSP_LOCAL=1)"));
console.log("    " + SRC + " -> " + OUT + "  (" + out.length.toLocaleString() + " bytes)");
