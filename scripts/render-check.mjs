// DSG Call Schedule - the render check (2026-12-06: C1's Davenport half - SEC 1410 #2 / 1453, DAV 1639's plan, SIL's GO
// and its five notes; it mirrors the Silvis app's scripts/render-check.mjs, 92c319b).
//
// Does the page CI just built render? The built index.html - its production CSP: scripts only from this app's folder and
// the inline hashes, never a CSP_LOCAL build, no local server - is loaded at its REAL URL in headless Chromium, and every
// request is answered here:
//   - https://fkhan628.github.io/Call-Schedule-App/** from the working tree (index.html as built, the modules, vendor/,
//     version.json, the manifest, the icons; the ?v= query dropped);
//   - the database (xqongyahdnkozqunpwmu.supabase.co) from fixtures built at run time from this repo's own code:
//     call_schedule_data `main` holds config.js's INIT_SURGEONS ids under FIXTURE codes ("RC" and a letter - no roster
//     uses them, so a code on the page proves the fixtures flowed through: SIL's note 4), schedule_weeks the weeks around
//     today (Central) as the REAL generateOnce makes them for that roster, app_shifts_data `main` {}, time_off and
//     silvis_feed [] (the five tables the public view reads); any other request answers [] and is listed;
//   - the Realtime WebSocket is closed, every other host is aborted and listed - OneSignal's SDK among them, so it never
//     loads (SIL's note 3) - and service workers are blocked: nothing reaches a live host, and nothing is written anywhere.
// `?public=1` at a phone size and a desktop size. A run fails on a page error, a CSP violation (a listener set before any
// script runs), the ErrorBoundary's "Something went wrong", no "On call now" line naming a fixture code within 20 s, or
// OneSignal's SDK having run; once the line shows it waits 3 s more, for a late error. One retry, then exit 1 with every
// cause printed - and in build.yml nothing is pushed, so Pages never deploys a page that did not render.
//
// --self-test: plants each failure the check exists for, in memory (the working tree is never written), and expects each
// to fail for its own reason - a top-level throw in the app block (the 2026.09.24a TDZ class; the CSP hashes recomputed,
// as build.js would), an inline script without its hash (before the page's last </body>), a render error that trips the
// ErrorBoundary (the banner's onCallNowText call made to throw; hashes recomputed), and fixtures with no weeks (no names
// on the line) - plus the unplanted page as the control (SIL's note 1: the anchors are the React.createElement block and
// the last </body>). Exit 1 if the control fails, or a plant passes or fails for another reason.
//
// Run: node build.js && node scripts/render-check.mjs [--self-test]   (Playwright from the devDependency, or
// PLAYWRIGHT_DIR; Chromium from `npx --no-install playwright install chromium`). It refuses a CSP_LOCAL build. Nothing in
// this file sends a request of its own or lets one through to a host (test/ci.test.js pins that).
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { chromium } = process.env.PLAYWRIGHT_DIR ? require(path.join(process.env.PLAYWRIGHT_DIR, "playwright")) : require("playwright");

const APP = "https://fkhan628.github.io/Call-Schedule-App/";
const APP_ORIGIN = new URL(APP).origin;
const APP_PATH = new URL(APP).pathname;
const DB_HOST = "xqongyahdnkozqunpwmu.supabase.co";
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".css": "text/css", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };
const SELF_TEST = process.argv.includes("--self-test");
const stop = (msg) => { console.error("render-check: " + msg); process.exit(1); };

// ---- the built page ----
const BUILT = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const cspOf = (html) => { const m = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i); return m ? m[1] : null; };
const scriptSrc = ((cspOf(BUILT) || "").split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src ")) || "");
if (!scriptSrc) stop("the built index.html carries no Content-Security-Policy with a script-src - run node build.js first");
if (/'self'/.test(scriptSrc) || !scriptSrc.includes(APP)) stop("index.html is a CSP_LOCAL build (script-src names 'self', not " + APP + ") - rebuild with plain `node build.js`; the check loads the production CSP only");

// ---- the fixtures: this repo's own code in a sandbox (test/cross-app.test.js's way); nothing here reads the network ----
const sb = {
  console: { log() {}, warn() {}, error() {}, info() {} },
  window: {}, document: undefined,
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  fetch: () => { throw new Error("render-check: the fixtures are built offline"); },
  navigator: { userAgent: "render-check" }, setTimeout, clearTimeout,
};
sb.globalThis = sb;
vm.createContext(sb);
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
// the generator draws from Math.random: a PRNG seeded by the date makes the fixture weeks the same all day (the
// regression's mulberry32), so a retry or a re-run reads the very weeks the first run read
let seed = 0x811c9dc5;
for (const ch of "render-check|" + TODAY) seed = Math.imul(seed ^ ch.charCodeAt(0), 0x01000193);
vm.runInContext("Math.random = ((a) => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; })(" + (seed | 0) + ");", sb);
for (const f of ["helpers.js", "config.js", "generator.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), sb, { filename: f });
const app = vm.runInContext("({ generateOnce, onCallNow, INIT_SURGEONS, fmt, parse, addD })", sb);
const ROSTER = app.INIT_SURGEONS.map((s, i) => Object.assign({}, s, { name: "RC" + String.fromCharCode(65 + i) }));
const CODES = ROSTER.map((r) => r.name);
if (ROSTER.length < 2) stop("config.js's INIT_SURGEONS gave no roster (" + ROSTER.length + ")");
const today = app.parse(TODAY);
const monday = app.addD(today, -((today.getDay() + 6) % 7));
const MONDAYS = [-2, -1, 0, 1, 2, 3].map((n) => app.addD(monday, 7 * n));
let generated;
try { generated = app.generateOnce(ROSTER, MONDAYS, {}, new Set(), {}, {}, new Set(), null, [], null, {}, {}); }
catch (e) { stop("generateOnce threw on the fixture roster: " + ((e && e.stack) || e)); }
const STAMP = new Date().toISOString();
const WEEKS = MONDAYS.map((d) => app.fmt(d)).map((k) => ({ week_monday: k, data: generated && generated[k], version: 1, updated_at: STAMP }));
if (WEEKS.some((w) => !w.data)) stop("generateOnce gave no week for " + WEEKS.filter((w) => !w.data).map((w) => w.week_monday).join(", "));
// the fixtures themselves must name someone on call now (helpers.js onCallNow, as the banner reads it) - else a red run
// would be the fixtures' fault, not the page's
const NOW = app.onCallNow(generated, new Date());
if (!NOW || !ROSTER.some((r) => r.id === NOW.sid)) stop("the fixture weeks name nobody on call now (onCallNow: " + JSON.stringify(NOW) + ") - a fixture problem, not the page's");
const BLOB = { surgeons: ROSTER, apps: [], backupMondays: [], fierceBackup: [] };
const answersFor = (plant) => ({
  call_schedule_data: (u) => (u.searchParams.get("id") === "eq.main" ? [{ id: "main", data: BLOB, updated_at: STAMP }] : []),
  app_shifts_data: (u) => (u.searchParams.get("id") === "eq.main" ? [{ id: "main", data: {}, updated_at: STAMP }] : []),
  schedule_weeks: () => (plant === "no-names" ? [] : WEEKS),
  time_off: () => [],
  silvis_feed: () => [],
});

// ---- the plants (in memory) ----
const inlineScripts = (html) => Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)).filter((m) => !/\bsrc\s*=/.test(m[1])).map((m) => m[2]);
const sha = (s) => "sha256-" + crypto.createHash("sha256").update(s.replace(/\r\n?/g, "\n"), "utf8").digest("base64");
// what build.js does after a source change: every changed inline script's hash in the CSP follows its new text
const rehash = (before, after) => {
  const a = inlineScripts(before), b = inlineScripts(after);
  if (a.length !== b.length) throw new Error("rehash: the plant changed the number of inline scripts");
  let out = after;
  a.forEach((s, i) => { if (s !== b[i]) { const h = sha(s); if (out.split(h).length !== 2) throw new Error("rehash: the CSP does not carry inline script " + i + "'s hash exactly once"); out = out.split(h).join(sha(b[i])); } });
  return out;
};
const appBlockOf = (html) => { const s = inlineScripts(html).filter((x) => x.includes("React.createElement")); if (s.length !== 1) throw new Error("plant: " + s.length + " inline scripts hold React.createElement (the app block must be one)"); return s[0]; };
const once = (text, anchor, what) => { if (text.split(anchor).length !== 2) throw new Error("plant: " + what + " (" + JSON.stringify(anchor) + ") is not in the app block exactly once"); };
const RENDER_ANCHOR = "onCallNowText(callNow, callNowName)"; // the On Call Today banner's line, computed on every render of CallSchedule
const PLANTS = {
  // the 2026.09.24a class: a top-level ReferenceError (a let read before its declaration) at the start of the app block
  "top-level throw": (html) => { const blk = appBlockOf(html); return rehash(html, html.split(blk).join("void __rcPlant; let __rcPlant = 1;\n" + blk)); },
  // an inline script the build did not hash, just before the page's last </body>
  "unhashed inline script": (html) => { const i = html.lastIndexOf("</body>"); if (i < 0 || !/^<\/body>\s*<\/html>\s*$/.test(html.slice(i))) throw new Error("plant: the page does not end with </body></html>"); return html.slice(0, i) + "<script>window.__rcPlant = 1;</script>\n" + html.slice(i); },
  // a render error inside the app once the schedule names someone now: the ErrorBoundary takes the page
  "render error (ErrorBoundary)": (html) => { const blk = appBlockOf(html); once(blk, RENDER_ANCHOR, "the banner's line"); return rehash(html, html.split(blk).join(blk.split(RENDER_ANCHOR).join("(function () { throw new Error(\"render-check plant\"); })()"))); },
};
// the reason each plant must fail for (the dimension of the check it proves)
const PLANT_REASON = { "top-level throw": /page error/, "unhashed inline script": /CSP violation/, "render error (ErrorBoundary)": /ErrorBoundary/, "no-names": /names no fixture code/ };

async function run(viewport, mobile, plant) {
  const out = { pageErrors: [], csp: [], db: [], dbOther: [], aborted: [], problems: [], ver: null };
  const html = plant && PLANTS[plant] ? PLANTS[plant](BUILT) : BUILT;
  const answers = answersFor(plant);
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" });
    await ctx.addInitScript(() => {
      window.__cspViolations = []; window.__rcErrors = 0;
      document.addEventListener("securitypolicyviolation", (e) => { window.__cspViolations.push(e.violatedDirective + " " + (e.blockedURI || "")); });
      window.addEventListener("error", () => { window.__rcErrors++; }); // an uncaught error ends the wait below at once
    });
    await ctx.routeWebSocket(/.*/, (ws) => { ws.close(); });
    await ctx.route("**/*", async (route) => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === APP_ORIGIN && url.pathname.startsWith(APP_PATH)) {
        let rel = decodeURIComponent(url.pathname.slice(APP_PATH.length));
        if (!rel || rel.endsWith("/")) rel += "index.html";
        if (rel === "index.html") return route.fulfill({ status: 200, contentType: MIME[".html"], body: html });
        const file = path.join(ROOT, rel);
        if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: "not found" });
        return route.fulfill({ status: 200, contentType: MIME[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) });
      }
      if (url.hostname === DB_HOST) {
        const json = (status, body) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS" }, body: JSON.stringify(body) });
        if (req.method() === "OPTIONS") return json(200, {});
        const m = url.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
        if (m && req.method() === "GET" && answers[m[1]]) { out.db.push(m[1]); return json(200, answers[m[1]](url)); }
        out.dbOther.push(req.method() + " " + url.pathname);
        return json(200, []);
      }
      out.aborted.push(url.host + url.pathname);
      return route.abort("blockedbyclient");
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => out.pageErrors.push(String((e && e.message) || e).slice(0, 200)));
    await page.goto(APP + "?public=1", { waitUntil: "domcontentloaded", timeout: 30000 });
    // The wait ends when the banner's line names a fixture code - or at once on an uncaught error or the ErrorBoundary
    // (each a failure, read below), so a broken page fails in seconds, not at the 20 s limit.
    let rendered = false;
    try {
      rendered = await (await page.waitForFunction((codes) => {
        const t = document.body ? document.body.innerText : "", m = t.match(/(?:On call now|DSG backup now): ([A-Z]{2,4})\b/);
        if (m && codes.includes(m[1])) return "ok";
        return (window.__rcErrors > 0 || /Something went wrong/.test(t)) ? "broken" : false;
      }, CODES, { timeout: 20000 })).jsonValue() === "ok";
    } catch (e) { /* the 20 s limit */ }
    if (!rendered) out.problems.push("no 'On call now' line naming a fixture code (20 s limit, or a page error / the ErrorBoundary first)");
    await page.waitForTimeout(3000);
    const st = await page.evaluate(() => ({
      text: document.body ? document.body.innerText : "", root: (document.getElementById("root") || { childElementCount: 0 }).childElementCount,
      csp: window.__cspViolations || [], ver: window.APP_VERSION || null, oneSignal: typeof window.OneSignal,
    }));
    out.csp = st.csp; out.ver = st.ver;
    if (!st.root) out.problems.push("#root is empty");
    if (/Something went wrong/.test(st.text)) out.problems.push("the ErrorBoundary is showing");
    const line = (st.text.match(/(?:On call now|DSG backup now): ([^\n]{0,60})/) || [])[0] || "";
    if (!CODES.some((c) => new RegExp("(?:On call now|DSG backup now): " + c + "\\b").test(line))) out.problems.push("the banner's line names no fixture code: " + JSON.stringify(line || st.text.slice(0, 120)));
    if (st.oneSignal !== "undefined") out.problems.push("OneSignal's SDK ran (window.OneSignal is " + st.oneSignal + "): it must be aborted, never loaded from its host");
    if (out.pageErrors.length) out.problems.push(out.pageErrors.length + " page error(s): " + out.pageErrors.join(" | "));
    if (out.csp.length) out.problems.push(out.csp.length + " CSP violation(s): " + out.csp.join(" | "));
    out.line = line;
    await ctx.close();
  } finally { await browser.close(); }
  return out;
}

const VIEWS = [["phone", { width: 390, height: 844 }, true], ["desktop", { width: 1280, height: 800 }, false]];
const uniq = (a) => Array.from(new Set(a));
const extra = (r) => " | fixtures read: " + uniq(r.db).join(", ") + (r.dbOther.length ? " | other database requests answered []: " + uniq(r.dbOther).join(", ") : "") + (r.aborted.length ? " | other hosts aborted: " + uniq(r.aborted).join(", ") : "");

if (SELF_TEST) {
  let bad = 0;
  const control = await run(VIEWS[0][1], true, null);
  if (control.problems.length) { bad++; console.log("render-check self-test: the CONTROL (the page as built) fails - " + control.problems.join("; ")); }
  else console.log("render-check self-test: control ok (" + control.ver + ") - " + control.line);
  for (const plant of [...Object.keys(PLANTS), "no-names"]) {
    let r;
    try { r = await run(VIEWS[0][1], true, plant); } catch (e) { bad++; console.log("render-check self-test: plant '" + plant + "' could not be planted - " + ((e && e.message) || e)); continue; }
    const why = r.problems.join("; ");
    if (!r.problems.length) { bad++; console.log("render-check self-test: plant '" + plant + "' PASSED the check - the check does not bite"); }
    else if (!PLANT_REASON[plant].test(why)) { bad++; console.log("render-check self-test: plant '" + plant + "' failed, but not for its own reason (" + PLANT_REASON[plant] + "): " + why); }
    else console.log("render-check self-test: plant '" + plant + "' caught - " + why.slice(0, 220));
  }
  if (bad) stop("self-test FAILED (" + bad + ")");
  console.log("render-check self-test: every plant caught for its own reason");
  process.exit(0);
}

let failed = false;
for (const [label, vp, mobile] of VIEWS) {
  let r = await run(vp, mobile, null);
  if (r.problems.length) { console.log("render-check " + label + ": retrying once - " + r.problems.join("; ")); r = await run(vp, mobile, null); }
  console.log("render-check " + label + " (" + r.ver + "): " + (r.problems.length ? "FAIL - " + r.problems.join("; ") : "ok - " + r.line) + extra(r));
  if (r.problems.length) failed = true;
}
if (failed) stop("FAILED - the page this run built does not render as it must; nothing is pushed");
console.log("render-check: ok - the built page renders at its real URL under the production CSP, fixtures only");
