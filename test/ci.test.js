// CI pins — the deploy gate and the render check (C1, 2026-12-06: SIL's note 5; the Silvis app's test/ci.test.js, in small).
//
// What they hold:
//   CI1  build.yml's steps, in order: install, the suites, bump, build, Chromium, the render check, its self-test, commit,
//        push — so nothing is committed or pushed unless the page this run built rendered.
//   CI2  every build before the push is render-checked (SIL's note 2): one `node build.js`, followed by the render check
//        and its self-test, and no build after them.
//   CI3  the write token lives in one step, "Push the build", which runs git alone; the checkout keeps no credentials;
//        no other step pushes.
//   CI4  permissions: build.yml none by default and contents: write on its job; test.yml contents: read, no secret.
//   CI5  the two actions pinned to full commit SHAs, the same in both workflows, both checkouts without credentials, and
//        one Node version for both.
//   CI6  npm ci --ignore-scripts in both, never npm install; CSP_LOCAL never set in a workflow.
//   CI7  test.yml: every push and every PR, no paths filter, a timeout, no if: / continue-on-error; the suites, the
//        build and the render check in order; no bump, no commit, no push.
//   CI8  scripts/render-check.mjs sends nothing of its own and lets nothing through to a host: no route.continue /
//        route.fallback, no fetch() call, no http / https / net module, no WebSocket of its own; every other host is
//        aborted; service workers blocked; the Realtime socket closed; the page opened only at the app's URL.
//   CI9  package.json's devDependencies are exact versions (playwright 1.63.0, the Silvis app's), and package-lock.json
//        pins the same with an sha512 integrity each.
//   CI10 build.yml's paths filter watches package-lock.json and not the three files this job runs that are tests only
//        (a change to one is no deploy; test.yml runs it).
// Each pin also runs on a planted mutant of the file it reads and must turn red there (the guard bites).
// Pure - no network, no browser.
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const J = JSON.stringify;
let checks = 0, failures = 0;
function check(name, ok, detail) {
  checks++;
  if (ok) console.log("  ✓ " + name);
  else { failures++; console.log("  ✗ " + name + (detail ? " — " + detail : "")); }
}

const SHA = {
  checkout: "actions/checkout@11d5960a326750d5838078e36cf38b85af677262",   // v4 = v4.4.0 (git ls-remote, 2026-12-06)
  setupNode: "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020", // v4 = v4.4.0
};
const NPM_CI = "npm ci --no-audit --no-fund --ignore-scripts";
const CHROMIUM = "npx --no-install playwright install --with-deps chromium";
const RC = "node scripts/render-check.mjs";
const RC_SELF = "node scripts/render-check.mjs --self-test";
const SUITES = ["node test/ci.test.js", "node test/generator-regression.js", "node test/sync-guards.js", "node test/cross-app.test.js"];

// The steps of a workflow's one job: each "      - name:" item, its uses / run (a one-liner, or a `run: |` block with its
// lines trimmed and blank and comment lines dropped) and its whole text (comments dropped).
function stepsOf(yml) {
  const lines = yml.split("\n");
  const at = lines.findIndex((l) => /^ {4}steps:\s*$/.test(l));
  if (at < 0) return [];
  const raw = [];
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^ {0,3}\S/.test(l)) break;
    const m = l.match(/^ {6}- name: (.+)$/);
    if (m) { raw.push({ name: m[1].trim(), lines: [] }); continue; }
    if (raw.length) raw[raw.length - 1].lines.push(l);
  }
  return raw.map((s) => {
    const body = s.lines.filter((l) => !/^\s*#/.test(l)).join("\n");
    const uses = (body.match(/^ {8}uses: (\S+)/m) || [])[1] || null;
    const one = body.match(/^ {8}run: (?!\|)(.+)$/m);
    const block = body.split(/^ {8}run: \|\s*$/m);
    const run = one ? one[1].trim() : block.length === 2 ? block[1].split("\n").map((x) => x.trim()).filter((x) => x && !x.startsWith("#")).join("\n") : null;
    return { name: s.name, uses, run, body };
  });
}
const firstLine = (s) => (s.uses ? "uses " + s.uses : s.run ? s.run.split("\n")[0] : "?");
// a workflow without its comment lines (the pins read what runs, not what the comments say)
const code = (y) => y.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");

// ---- the pins: each takes the texts and answers { ok, detail } ----
const PINS = {
  CI1: (t) => {
    const want = ["uses " + SHA.checkout, "uses " + SHA.setupNode, NPM_CI, ...SUITES, "node bump-version.js", "node build.js", CHROMIUM, RC, RC_SELF, "set -euo pipefail", "set -euo pipefail"];
    const got = stepsOf(t.build).map(firstLine);
    const names = stepsOf(t.build).map((s) => s.name);
    const ok = J(got) === J(want) && names[names.length - 2] === "Commit built files" && names[names.length - 1] === "Push the build";
    return { ok, detail: J({ got, names }) };
  },
  CI2: (t) => {
    const st = stepsOf(t.build), runs = st.map((s) => s.run || "");
    const builds = runs.map((r, i) => (r.split("\n").some((l) => /(^|[;&|]\s*)node build\.js\b/.test(l)) ? i : -1)).filter((i) => i >= 0);
    const rc = runs.indexOf(RC), self = runs.indexOf(RC_SELF), commit = st.findIndex((s) => s.name === "Commit built files"), push = st.findIndex((s) => s.name === "Push the build");
    const ok = builds.length === 1 && builds[0] < rc && rc < self && self < commit && commit < push && runs.slice(rc).every((r) => !/node build\.js|bump-version/.test(r));
    return { ok, detail: J({ builds, rc, self, commit, push }) };
  },
  CI3: (t) => {
    const st = stepsOf(t.build);
    const tokenSteps = st.filter((s) => /secrets\.GITHUB_TOKEN|github\.token|GITHUB_TOKEN/.test(s.body)).map((s) => s.name);
    const pushers = st.filter((s) => /\bgit\b[^\n]*\bpush\b/.test(s.run || "")).map((s) => s.name);
    const push = st.find((s) => s.name === "Push the build");
    const pushCmds = push && push.run ? push.run.split("\n") : [];
    const gitOnly = pushCmds.length > 0 && pushCmds.every((l) => /^(set -euo pipefail|if \[ ! -f "\$RUNNER_TEMP\/dsg-push-needed" \]; then echo "Nothing to push\."; exit 0; fi|auth="\$\(printf 'x-access-token:%s' "\$GITHUB_TOKEN" \| base64 -w0\)"|echo "::add-mask::\$auth"|git -c http\.https:\/\/github\.com\/\.extraheader="AUTHORIZATION: basic \$auth" push origin HEAD:main( \|\| \{ echo "::error::[^"]*"; exit 1; \})?)$/.test(l));
    const checkout = st.find((s) => s.uses === SHA.checkout);
    const b = code(t.build), inPush = push ? (push.body.match(/GITHUB_TOKEN/g) || []).length : 0;
    const ok = J(tokenSteps) === J(["Push the build"]) && J(pushers) === J(["Push the build"]) && gitOnly && !!checkout && /persist-credentials: false/.test(checkout.body)
      && /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/.test(push.body) && (b.match(/GITHUB_TOKEN/g) || []).length === inPush && !/github\.token/.test(b);
    return { ok, detail: J({ tokenSteps, pushers, gitOnly, persist: !!(checkout && /persist-credentials: false/.test(checkout.body)) }) };
  },
  CI4: (t) => {
    const b = code(t.build), y = code(t.test);
    const topB = /\npermissions: \{\}\n/.test(b), jobB = /\n {4}permissions:\n {6}contents: write\n/.test(b);
    const writes = (b.match(/: write\b/g) || []).length;
    const topT = /\npermissions:\n {2}contents: read\n/.test(y), noWriteT = !/: write\b/.test(y), noSecretT = !/secrets\.|github\.token|GITHUB_TOKEN/.test(y);
    return { ok: topB && jobB && writes === 1 && topT && noWriteT && noSecretT, detail: J({ topB, jobB, writes, topT, noWriteT, noSecretT }) };
  },
  CI5: (t) => {
    const uses = (y) => Array.from(y.matchAll(/^\s+uses: (\S+)/gm)).map((m) => m[1]);
    const ub = uses(t.build), ut = uses(t.test);
    const pinned = [...ub, ...ut].every((u) => /^actions\/(checkout|setup-node)@[0-9a-f]{40}$/.test(u));
    const same = J(ub) === J([SHA.checkout, SHA.setupNode]) && J(ut) === J([SHA.checkout, SHA.setupNode]);
    const noCreds = (y) => { const c = stepsOf(y).find((s) => s.uses === SHA.checkout); return !!c && /persist-credentials: false/.test(c.body); };
    const node = (y) => (y.match(/node-version: "([^"]+)"/g) || []).join();
    const ok = pinned && same && noCreds(t.build) && noCreds(t.test) && node(t.build) === node(t.test) && node(t.build) !== "";
    return { ok, detail: J({ ub, ut, pinned, nodeB: node(t.build), nodeT: node(t.test) }) };
  },
  CI6: (t) => {
    const ins = (y) => stepsOf(y).map((s) => s.run || "").filter((r) => /\bnpm (ci|install|i)\b/.test(r));
    const both = code(t.build) + code(t.test);
    const ok = J(ins(t.build)) === J([NPM_CI]) && J(ins(t.test)) === J([NPM_CI]) && !/npm install|npm i\b/.test(both) && !/CSP_LOCAL/.test(both);
    return { ok, detail: J({ build: ins(t.build), test: ins(t.test) }) };
  },
  CI7: (t) => {
    const y = code(t.test);
    const on = /\non:\n {2}push:\n {2}pull_request:\n\n/.test(y) && !/paths:|branches:|paths-ignore|branches-ignore/.test(y);
    const want = ["uses " + SHA.checkout, "uses " + SHA.setupNode, NPM_CI, ...SUITES, "node build.js", CHROMIUM, RC, RC_SELF];
    const got = stepsOf(t.test).map(firstLine);
    const quiet = !/\n\s+if:|continue-on-error|bump-version|git (commit|push)|\bgit -c\b/.test(y);
    const timeout = /\n {4}timeout-minutes: \d+\n/.test(y), conc = /cancel-in-progress: true/.test(y);
    return { ok: on && J(got) === J(want) && quiet && timeout && conc, detail: J({ on, got, quiet, timeout, conc }) };
  },
  CI8: (t) => {
    const s = t.rc.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n"); // the code, without its comments
    const none = !/route\.continue\s*\(|route\.fallback\s*\(|\bfetch\s*\(|\bnew WebSocket\b|\bXMLHttpRequest\b|require\(\s*["'](node:)?(http|https|net|tls|dgram|http2)["']\s*\)|from\s+["'](node:)?(http|https|net|tls|dgram|http2)["']/.test(s);
    const abortsRest = /out\.aborted\.push\(url\.host \+ url\.pathname\);\n\s+return route\.abort\("blockedbyclient"\);\n\s+\}\);/.test(s);
    const sw = /serviceWorkers: "block"/.test(s), ws = /routeWebSocket\(\/\.\*\/, \(ws\) => \{ ws\.close\(\); \}\)/.test(s);
    const gotos = Array.from(s.matchAll(/page\.goto\(([^,)]+)/g)).map((m) => m[1].trim());
    const app = /const APP = "https:\/\/fkhan628\.github\.io\/Call-Schedule-App\/";/.test(s);
    const ok = none && abortsRest && sw && ws && app && J(gotos) === J(['APP + "?public=1"']);
    return { ok, detail: J({ none, abortsRest, sw, ws, app, gotos }) };
  },
  CI9: (t) => {
    const pkg = JSON.parse(t.pkg), lock = JSON.parse(t.lock), dev = pkg.devDependencies || {};
    const exact = Object.values(dev).every((v) => /^\d+\.\d+\.\d+$/.test(v)) && dev.playwright === "1.63.0" && !pkg.dependencies;
    const root = (lock.packages && lock.packages[""]) || {};
    const pinned = Object.keys(dev).every((k) => { const e = lock.packages && lock.packages["node_modules/" + k]; return e && e.version === dev[k] && /^sha512-/.test(e.integrity || ""); });
    const ok = exact && lock.lockfileVersion === 3 && J(root.devDependencies) === J(dev) && pinned;
    return { ok, detail: J({ dev, exact, rootDev: root.devDependencies, pinned }) };
  },
  CI10: (t) => {
    const paths = (t.build.split(/\n {4}paths:\n/)[1] || "").split(/\n {2}\S/)[0];
    const watched = Array.from(paths.matchAll(/^ {6}- "([^"]+)"$/gm)).map((m) => m[1]);
    const ok = watched.includes("package-lock.json") && watched.includes("package.json") && ["test/cross-app.test.js", "test/ci.test.js", "scripts/render-check.mjs", "scripts/**", ".github/**"].every((p) => !watched.includes(p));
    return { ok, detail: J(watched) };
  },
};

// ---- the mutants: one per pin, each a change the pin exists to refuse ----
const swap = (text, a, b) => { if (text.split(a).length !== 2 || text.split(b).length !== 2) return null; return text.split(a).join("\u0000").split(b).join(a).split("\u0000").join(b); };
const sub = (text, a, b) => (text.split(a).length === 2 ? text.split(a).join(b) : null);
const RC_STEP = "      - name: Render check (the built page, fixtures only, production CSP)\n        run: node scripts/render-check.mjs\n";
const MUTANTS = [
  ["CI1", "the render check moved after the commit", (t) => ({ build: (() => { const x = sub(t.build, RC_STEP, ""); return x && sub(x, "      # The push, and the write token, alone", RC_STEP + "\n      # The push, and the write token, alone"); })() })],
  ["CI2", "a second build after the render check (the commit step rebuilds)", (t) => ({ build: sub(t.build, "          git add index-source.html index.html version.json\n", "          node build.js\n          git add index-source.html index.html version.json\n") })],
  ["CI3", "the commit step pushes, with the token", (t) => ({ build: sub(t.build, "      - name: Commit built files\n        run: |\n", "      - name: Commit built files\n        env:\n          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n        run: |\n") })],
  ["CI3", "the checkout keeps its credentials", (t) => ({ build: sub(t.build, "        uses: " + SHA.checkout + " # v4 (v4.4.0, 2026-09-23)\n        with:\n          persist-credentials: false\n", "        uses: " + SHA.checkout + " # v4 (v4.4.0, 2026-09-23)\n") })],
  ["CI3", "the push step runs node too", (t) => ({ build: sub(t.build, "          echo \"::add-mask::$auth\"\n", "          echo \"::add-mask::$auth\"\n          node scripts/render-check.mjs\n") })],
  ["CI4", "build.yml grants contents: write to the whole workflow", (t) => ({ build: sub(t.build, "\npermissions: {}\n", "\npermissions:\n  contents: write\n") })],
  ["CI4", "test.yml can write", (t) => ({ test: sub(t.test, "\npermissions:\n  contents: read\n", "\npermissions:\n  contents: write\n") })],
  ["CI5", "the checkout on a moving tag", (t) => ({ build: sub(t.build, "uses: " + SHA.checkout, "uses: actions/checkout@v4") })],
  ["CI5", "test.yml on another Node", (t) => ({ test: sub(t.test, 'node-version: "20"', 'node-version: "22"') })],
  ["CI6", "npm install back in build.yml", (t) => ({ build: sub(t.build, "run: " + NPM_CI, "run: npm install --no-audit --no-fund") })],
  ["CI6", "install scripts allowed in test.yml", (t) => ({ test: sub(t.test, "run: " + NPM_CI, "run: npm ci --no-audit --no-fund") })],
  ["CI7", "test.yml without the render check", (t) => ({ test: sub(t.test, RC_STEP, "") })],
  ["CI7", "test.yml only on main", (t) => ({ test: sub(t.test, "\non:\n  push:\n  pull_request:\n", "\non:\n  push:\n    branches: [main]\n  pull_request:\n") })],
  ["CI8", "the render check lets the other hosts through", (t) => ({ rc: sub(t.rc, '      return route.abort("blockedbyclient");\n    });', "      return route.continue();\n    });") })],
  ["CI8", "the render check fetches on its own", (t) => ({ rc: sub(t.rc, "const STAMP = new Date().toISOString();", "const STAMP = new Date().toISOString(); await fetch(APP);") })],
  ["CI8", "service workers allowed", (t) => ({ rc: sub(t.rc, 'serviceWorkers: "block"', 'serviceWorkers: "allow"') })],
  ["CI9", "playwright on a range", (t) => ({ pkg: sub(t.pkg, '"playwright": "1.63.0"', '"playwright": "^1.63.0"') })],
  ["CI9", "the lockfile's playwright not the one package.json names", (t) => ({ lock: t.lock.replace(/("node_modules\/playwright": \{\n\s+"version": ")1\.63\.0"/, "$11.62.0\"") })],
  ["CI10", "a test-only file watched (a test change would deploy)", (t) => ({ build: sub(t.build, '      - "test/fixtures/**"\n', '      - "test/fixtures/**"\n      - "test/ci.test.js"\n') })],
  ["CI10", "the lockfile not watched", (t) => ({ build: sub(t.build, '      - "package-lock.json"\n', "") })],
];

const T = { build: read(".github/workflows/build.yml"), test: read(".github/workflows/test.yml"), rc: read("scripts/render-check.mjs"), pkg: read("package.json"), lock: read("package-lock.json") };
const TITLES = {
  CI1: "CI1 build.yml's steps in order: checkout, Node, npm ci, the four suites, bump, build, Chromium, the render check, its self-test, commit, push",
  CI2: "CI2 every build before the push is render-checked: one `node build.js`, then the render check and its self-test, then commit and push - no build after them",
  CI3: "CI3 the write token in one step, 'Push the build', which runs git alone; the checkout keeps no credentials; no other step pushes",
  CI4: "CI4 permissions: build.yml none by default and contents: write on its job only; test.yml contents: read, no secret",
  CI5: "CI5 the two actions pinned to full commit SHAs (v4.4.0), the same in both workflows; both checkouts without credentials; one Node version",
  CI6: "CI6 npm ci --no-audit --no-fund --ignore-scripts in both workflows, never npm install; CSP_LOCAL never set in a workflow",
  CI7: "CI7 test.yml on every push and PR (no filter), with a timeout and per-ref cancel, no if: / continue-on-error: the suites, the build, Chromium, the render check and its self-test - no bump, commit or push",
  CI8: "CI8 the render check sends nothing of its own and lets nothing through: no route.continue / fallback, no fetch(), no http / net module, no WebSocket; every other host aborted, service workers blocked, the Realtime socket closed, the page opened at the app's URL only",
  CI9: "CI9 package.json's devDependencies exact (playwright 1.63.0); package-lock.json (v3) pins the same, each with an sha512 integrity",
  CI10: "CI10 build.yml watches package.json and package-lock.json, and not the test-only files this job runs (a change to one is no deploy)",
};

console.log("CI pins — build.yml, test.yml, scripts/render-check.mjs, package.json / package-lock.json");
for (const [id, pin] of Object.entries(PINS)) {
  let r;
  try { r = pin(T); } catch (e) { r = { ok: false, detail: "threw: " + e }; }
  check(TITLES[id], r.ok, r.ok ? "" : r.detail);
}
console.log("Mutants — each must turn its pin red");
for (const [id, what, mutate] of MUTANTS) {
  const change = mutate(T);
  const key = Object.keys(change)[0];
  if (change[key] == null || change[key] === T[key]) { check(id + " mutant '" + what + "': its anchor is in " + key + " exactly once", false, "the mutation did not apply"); continue; }
  let r;
  try { r = PINS[id](Object.assign({}, T, change)); } catch (e) { r = { ok: false, detail: "threw: " + e }; }
  check(id + " mutant '" + what + "' turns " + id + " red", !r.ok, r.ok ? "the pin passed the mutant - it does not bite" : "");
}
console.log(`\n${checks} checks, ${failures} failure(s)`);
if (failures) { console.log("FAIL: a CI pin moved - fix the workflow / the render check, or move the pin on purpose with the change."); process.exit(1); }
console.log("PASS: the deploy gate, the test run and the render check hold their shape.");
