// DSG Call Schedule — generator regression test (N3)
//
// Loads the REAL browser-global app modules (helpers.js, config.js,
// generator.js) into a Node vm context, runs generate() many times, and
// asserts the properties the group actually relies on:
//   1. FAIRNESS: on a clean 14-week period (no vacations/holidays/locks),
//      service weeks, weekends, and total shift counts are perfectly even
//      across the 7 surgeons (Δ0 — the generator's hard-won behavior), with
//      no strain and no bend at all (clean periods unchanged by PR 2).
//   2. THE FLOOR, asserted in EVERY roll of EVERY scenario (owner decisions
//      2026-10-11 and 2026-10-12), re-stated below independently of
//      generator.js:
//        - nobody on a shift on their vacation / no-call / Silvis day, and no
//          overnight ending on a VACATION morning (floorHits);
//        - RULE 1: the service-week surgeon is also free that SUNDAY;
//        - RULE 2: nobody works two overnight shifts in a row, across every
//          pair of dates — weeknights, Thu night → Fri, Fri night → service
//          Saturday, Saturday → Sunday, Sunday → next Monday — except the
//          designed holiday runs (a card's Night Before + its own 24h; FAK's
//          Christmas week) and FAK's last resort (service week + weekend);
//        - every slot filled.
//      NOT asserted (soft by design): weekend → next Tuesday night. It is
//      counted and printed as a stat instead.
//   3. STRAIN and BENDS (owner brief 2026-10-12): the test re-derives both
//      from the brief — strain a (weekends worked back to back), b (service
//      weeks ≤ MIN_DC_GAP apart, seam-aware), c (every-other-night runs of
//      3+), counted in units, FLEX (FAK) apart; bends by the oracle's tables
//      — and checks generator.js's listScheduleBends agrees on every roll.
//
// Run: node test/generator-regression.js   (exit 0 = pass, 1 = regression)
//      REGRESSION_SEED=<n> node test/generator-regression.js   (another seed;
//      "random" picks one — see "Seeded randomness" below)
// CI runs this on every push that touches the generator or its data files.
// Do NOT weaken the assertions to make a failing generator change pass.

// SERVICE-WEEK SPACING (2026-08-31): the soft floor (generator.js MIN_DC_GAP)
// is pinned by BEHAVIOR, not by source text:
//   - every scenario's report includes a same-surgeon service-week gap
//     histogram and a spacing-violation stat (pairs with gap <= MIN_DC_GAP,
//     seam-aware) so a regression is visible at a glance;
//   - a two-sided STRESS fixture (scenario D) engineers a week where count
//     logic WANTS the tight pick and a spaced alternative exists: the real
//     generator must produce ZERO tight pairs across all rolls, and the same
//     fixture run against a floor-stripped copy of the source must produce at
//     least one — proving the fixture bites and the floor is what stops it.
//     If the strip-patterns no longer match the source, the test fails loudly
//     rather than passing vacuously. (Since 2026-10-12 spacing is strain item
//     b of the ranking, so the strip zeroes that item.)

"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const ROLLS = 120;
const MIN_DC_GAP = 2; // keep in lockstep with generator.js
const FLEX_CODES = ["FAK"]; // the brief's FLEX list, restated (generator.js FLEX)
const FLEX_STRAIN_COST = 10; // restated: a FLEX strain unit in the bend tier
// The live scenario's search budget per roll, in schedules: about what the
// app's 10-second search checks on a phone. A desktop checks ~400–600k/s
// (4–6 million in the 10 s); this assumes a phone at least 4–6× slower still
// reaches ~1 million (the preview says "N schedules checked in X s" — check it
// on the phone). At half this budget the strain distribution sits at the
// threshold; at a quarter it fails.
const LIVE_ROLLS = 30, LIVE_PROPOSALS = 1000000;
const FUZZ_N = 2000; // broken copies of a live schedule for the agreement fuzz (scenario H)

// ─── Seeded randomness (2026-10-18) ───
// generator.js draws Math.random (the deal, the search's moves and kicks), so
// unseeded every run rolled different schedules and a rare roll failed a
// build with nothing changed — vacation roll 38 (2026-10-15): total spread 2,
// generate()'s 60,000 schedules spent with every tier above totals at its
// floor (2026-10-18, seeds 1–1667: 74 of the 400,080 vacation and squeeze
// rolls, failing 73 of the seeds; of seeds 1–50, 13, 20, 26, 36 and 46).
// Now every loaded copy of the app draws from a seeded PRNG, reseeded at the
// start of each roll from (RUN_SEED, scenario, roll): a run is the same on
// every machine, a roll's draws don't move when other rolls or scenarios
// change, and REGRESSION_SEED=<the printed seed> replays a failure exactly.
// The bars are unchanged. REGRESSION_SEED=<n> runs another seed ("random"
// picks one); the seed is printed either way. The tail itself is fixed in
// generator.js since the same day: while the totals are uneven the search
// also gives the busiest surgeon's weeknight to the least busy, and
// generate() checks 100,000 schedules — none of those 400,080 rolls is short
// of perfect.
const RUN_SEED = (() => {
  const e = process.env.REGRESSION_SEED;
  if (e === undefined || e === "") return 20261018;
  if (e === "random") return Math.floor(Math.random() * 2 ** 32);
  const n = Number(e);
  if (!Number.isInteger(n) || n < 0 || n >= 2 ** 32) { console.error(`FAIL: REGRESSION_SEED=${e} — an integer 0..4294967295, or "random"`); process.exit(1); }
  return n;
})();
function mulberry32(a) { return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
let rand = mulberry32(RUN_SEED);
// this roll's own stream: FNV-1a of "seed|scenario|roll" — the scenario and roll as the failure line names them
function seedRoll(scenario, roll) { let h = 0x811c9dc5; for (const ch of `${RUN_SEED}|${scenario}|${roll}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193); rand = mulberry32(h >>> 0); }
console.log(`seed ${RUN_SEED}${process.env.REGRESSION_SEED ? "" : " (default)"} — each roll reseeded from (seed, scenario, roll)`);

// ─── Load the real app modules as browser globals ───
function loadApp(transform, label) {
  const sb = {
    console: transform ? { ...console, warn: () => {} } : console,
    window: {},
    document: undefined,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    fetch: () => { throw new Error("fetch called during generation — generator must be pure"); },
    navigator: { userAgent: "node-test" },
    setTimeout, clearTimeout,
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext("Math", sb).random = () => rand(); // the context's own Math: seeded (RUN_SEED)
  for (const f of ["helpers.js", "config.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), sb, { filename: f });
  let gen = fs.readFileSync(path.join(ROOT, "generator.js"), "utf8");
  if (transform) gen = transform(gen);
  vm.runInContext(gen, sb, { filename: label || "generator.js" });
  return { sb, app: vm.runInContext("({ generate, generateOnce, createScheduleSearch, listScheduleBends, validateScheduleJson, shapeScheduleWeeks, INIT_SURGEONS, COUNTS_1YR, fmt, addD, parse })", sb) }; // (generateOnce: the P1 deal check, rosterEnd)
}
const { sb: sandbox, app } = loadApp(null);
// Top-level const/let live in the context's global lexical scope, not on the
// sandbox object — pulled out above with one last script.
const { generate, createScheduleSearch, listScheduleBends, validateScheduleJson, shapeScheduleWeeks, INIT_SURGEONS, COUNTS_1YR, fmt, addD, parse } = app;
if (typeof generate !== "function" || typeof createScheduleSearch !== "function") { console.error("FAIL: generate() / createScheduleSearch() not found after loading modules"); process.exit(1); }

// A copy of generator.js with source patterns replaced — the RED controls.
// Every strip must match, or the fixture would silently test nothing.
function loadStripped(strips, label) {
  return loadApp((src) => {
    let out = src;
    for (const [re, rep] of strips) {
      const next = out.replace(re, rep);
      if (next === out) { console.error(`FAIL: ${label} strip pattern did not match generator.js — ${re}`); process.exit(1); }
      out = next;
    }
    return out;
  }, `generator-${label}.js`).app;
}
// Scenario D's red side: the deal's spacing filters gone, strain item b (service weeks ≤ MIN_DC_GAP apart) never counted.
const loadFloorStripped = () => loadStripped([
  [/const nonHolSpaced = nonHolPool\.filter\([^\n]*\n\s*if \(nonHolSpaced\.length > 0\) nonHolPool = nonHolSpaced;\r?\n/, ""],
  [/const dcPoolSpaced = dcPool\.filter\([^\n]*\n\s*if \(dcPoolSpaced\.length > 0\) dcPool = dcPoolSpaced;\r?\n/, ""],
  [/if \(prev > -900 && w - prev <= MIN_DC_GAP && /, "if (false && "],
], "floor-stripped");
// Rule 1's red side: the service week checked Mon–Sat only (as before 2026-10-12).
const loadSundayStripped = () => loadStripped([
  [/if \(slot === "dayCall"\) \{ for \(let o = 0; o < 7; o\+\+\) if \(onVac\(id, d\(o\), v\)\) return false; return true; \}/,
   'if (slot === "dayCall") { for (let o = 0; o < 6; o++) if (onVac(id, d(o), v)) return false; return true; }'],
], "sunday-stripped");

const SURGEONS = INIT_SURGEONS;
const IDS = SURGEONS.map(s => s.id);
const WEEKNIGHTS = ["mon", "tue", "wed", "thu"];

// 14 Mondays starting 2026-01-05 (a Monday) — holAssignments is null, so
// holiday logic stays out of the picture.
function buildMondays(startIso, weeks) {
  const out = [];
  let d = parse(startIso);
  for (let i = 0; i < weeks; i++) { out.push(d); d = addD(d, 7); }
  return out;
}
const MONDAYS = buildMondays("2026-01-05", 14);
const MONDAY_KEYS = MONDAYS.map(fmt);

// ─── Independent rule checks (deliberately NOT using generator.js — the test
//     re-states the rules so a generator bug can't hide in shared code) ───
function checkWeekComplete(sched, failures, label, keys) {
  for (const m of keys || MONDAY_KEYS) {
    const wk = sched[m];
    if (!wk) { failures.push(`${label}: week ${m} missing entirely`); continue; }
    if (!wk.dayCall) failures.push(`${label}: week ${m} has no Service Week surgeon`);
    for (const k of [...WEEKNIGHTS, "wknd"]) {
      if (!wk.nights || !wk.nights[k]) failures.push(`${label}: week ${m} slot ${k} unfilled`);
    }
  }
}
// Weekend → next Tuesday (soft, a stat only).
function countWkndThenTue(sched, keys) {
  let n = 0;
  for (let i = 0; i + 1 < keys.length; i++) { const a = sched[keys[i]], b = sched[keys[i + 1]]; if (a && b && a.nights && b.nights && a.nights.wknd && a.nights.wknd === b.nights.tue) n++; }
  return n;
}

const NIGHT_OFFSET = { mon: 0, tue: 1, wed: 2, thu: 3 };
function onVacDay(vac, id, ds) { return (vac[id] || []).some(([a, b]) => ds >= a && ds <= b); }
// The FLOOR, exactly (2026-10-11; the Sunday 2026-10-12): own days from `vac`
// (vacation ∪ no-call ∪ Silvis), the overnight's trailing edge from `vacOnly`
// (vacation only).
//   service week: Mon..SUN · a night on d: d, and d+1 not vacation ·
//   weekend: Fri and Sun, and the next Monday not vacation.
function floorHits(sched, mondayKeys, vac, vacOnly) {
  const hits = [];
  for (const m of mondayKeys) {
    const wk = sched[m]; if (!wk) continue;
    const mon = parse(m), d = (o) => fmt(addD(mon, o));
    if (wk.dayCall) for (let o = 0; o <= 6; o++) if (onVacDay(vac, wk.dayCall, d(o))) { hits.push(`${m} — ${wk.dayCall} service week over time off ${d(o)}${o === 6 ? " (its Sunday — rule 1)" : ""}`); break; }
    WEEKNIGHTS.forEach((k, o) => {
      const id = wk.nights && wk.nights[k]; if (!id) return;
      if (onVacDay(vac, id, d(o))) hits.push(`${m} — ${id} ${k} night on time off ${d(o)}`);
      else if (onVacDay(vacOnly, id, d(o + 1))) hits.push(`${m} — ${id} ${k} night runs into vacation ${d(o + 1)}`);
    });
    const w = wk.nights && wk.nights.wknd;
    if (w) {
      if (onVacDay(vac, w, d(4)) || onVacDay(vac, w, d(6))) hits.push(`${m} — ${w} weekend on time off`);
      else if (onVacDay(vacOnly, w, d(7))) hits.push(`${m} — ${w} weekend runs into vacation ${d(7)}`);
    }
  }
  return hits;
}

// Same-surgeon service-week gap histogram + spacing violations (gap <=
// MIN_DC_GAP), seam-aware when a prevWeekSeed is provided (recentDc uses
// negative week offsets).
function gapStatsOf(sched, mondayKeys, seed) {
  const lastIdx = {};
  if (seed && seed.recentDc) for (const id in seed.recentDc) lastIdx[id] = seed.recentDc[id];
  if (seed && seed.dayCall) lastIdx[seed.dayCall] = -1;
  const hist = {};
  let violations = 0;
  for (let i = 0; i < mondayKeys.length; i++) {
    const wk = sched[mondayKeys[i]];
    const dc = wk && wk.dayCall;
    if (!dc) continue;
    if (lastIdx[dc] !== undefined) {
      const g = i - lastIdx[dc];
      hist[g] = (hist[g] || 0) + 1;
      if (g <= MIN_DC_GAP) violations++;
    }
    lastIdx[dc] = i;
  }
  return { hist, violations };
}

// ─── The owner's brief of 2026-10-12, RE-STATED (rule 2, strain, bends) ───
// Overnights by DATE: a weeknight is its own date; the weekend its Friday and
// Sunday; the service week its Saturday; a holiday 24h row (the week's
// holidayCoverage — what the calendar shows) its date, held by the row's
// surgeon instead of that date's slot. An overnight is FIXED when the holiday
// cards fix it (a 24h row, or a slot in `pins` — the cards' designed slots,
// restated per scenario) — f 1 — or it is the published week before the
// period (the seed) — f 2.
function overnights(sched, keys, seed, pins) {
  const H = {};
  const m0 = parse(keys[0]), at = (o) => fmt(addD(m0, o));
  if (seed) {
    const n = seed.nights || {};
    WEEKNIGHTS.forEach((k, o) => { if (n[k]) H[at(o - 7)] = { id: n[k], f: 2 }; });
    if (seed.wknd) { H[at(-3)] = { id: seed.wknd, f: 2 }; H[at(-1)] = { id: seed.wknd, f: 2 }; }
    if (seed.dayCall) H[at(-2)] = { id: seed.dayCall, f: 2 };
    // who actually held them (the calendar's rule): an override holds the service Saturday, a holiday / swap row its date
    const ov = seed.dayCallOverrides || {}, hcS = seed.holidayCoverage || {};
    if (seed.dayCall && ov[at(-2)]) H[at(-2)] = { id: ov[at(-2)], f: 2 };
    for (let o = -7; o < 0; o++) { const c = hcS[at(o)]; if (c) { if (c.surgeonId) H[at(o)] = { id: c.surgeonId, f: 2 }; else delete H[at(o)]; } }
  }
  keys.forEach(m => {
    const wk = sched[m]; if (!wk) return;
    const mon = parse(m), d = (o) => fmt(addD(mon, o)), hc = wk.holidayCoverage || {};
    const pinned = (slot, id) => !!(pins && pins[m] && pins[m][slot] === id);
    const put = (o, slot, id) => { const ds = d(o); if (!id || hc[ds]) return; H[ds] = { id, f: pinned(slot, id) ? 1 : 0, m, slot }; };
    WEEKNIGHTS.forEach((k, o) => put(o, k, wk.nights && wk.nights[k]));
    put(4, "wknd", wk.nights && wk.nights.wknd); put(5, "dayCall", wk.dayCall); put(6, "wknd", wk.nights && wk.nights.wknd);
    for (let o = 0; o < 7; o++) { const c = hc[d(o)]; if (c && c.surgeonId) H[d(o)] = { id: c.surgeonId, f: 1, m, slot: "row" }; }
  });
  return H;
}
// Oracle tables (test/bend-oracle.js — written from the spec, not generator.js).
const oracle = require("./bend-oracle.js");
// → { hard, lastResort, partner, flex, ladder, bend, items } for one schedule.
//   designedRuns: Set of "date|id" — the pair (date, date+1) is a designed run.
function ruleFindings(sched, keys, { seed, pins, designedRuns, flexIds }) {
  const H = overnights(sched, keys, seed, pins);
  const first = keys[0], flex = new Set(flexIds || []);
  const out = { hard: [], lastResort: [], partner: 0, flex: 0, ladder: 0, items: [], bendKeys: [], strainBy: {} };
  const next = (ds, n) => fmt(addD(parse(ds), n));
  const unit = (id, what, key) => {
    if (flex.has(id)) out.flex++; else out.partner++;
    out.items.push(`${flex.has(id) ? "flex" : "strain"}|${id}|${what}`);
    const k = `${flex.has(id) ? "flex" : "strain"}|${id}|${key}`; out.strainBy[k] = (out.strainBy[k] || 0) + 1;
  };
  // FLEX (FAK) on a service week + that weekend whose Saturday is really his (no one else's holiday row):
  // its Fri→Sat / Sat→Sun pairs are his LAST RESORT, not "two nights in a row" — counted unless the cards pin both slots
  const lrWeeks = new Set();
  keys.forEach(m => { const wk = sched[m], id = wk && wk.dayCall, hs = H[fmt(addD(parse(m), 5))];
    if (id && flex.has(id) && wk.nights && wk.nights.wknd === id && hs && hs.id === id) lrWeeks.add(m); });
  // rule 2 — every two consecutive dates, the second in the period
  Object.keys(H).sort().forEach(ds => {
    const a = H[ds], nd = next(ds, 1), b = H[nd];
    if (!b || a.id !== b.id || nd < first) return;
    if (a.f === 1 && b.f === 1 && designedRuns && designedRuns.has(ds + "|" + a.id)) return;
    const dow = parse(ds).getDay();
    if (a.m && a.m === b.m && (dow === 5 || dow === 6) && lrWeeks.has(a.m)) return;
    out.hard.push(`${a.id} ${ds}→${nd}`);
  });
  out.lastResort = [...lrWeeks].filter(m => !(pins && pins[m] && pins[m].dayCall === sched[m].dayCall && pins[m].wknd === sched[m].dayCall)).sort();
  // strain a — weekends worked (Fri, Sat, Sun overnights), the seed week included
  const weeks = [fmt(addD(parse(first), -7)), ...keys];
  const worked = weeks.map(m => { const w = {}; [4, 5, 6].forEach(o => { const x = H[fmt(addD(parse(m), o))]; if (x) { const r = w[x.id] || (w[x.id] = { fixed: true }); if (!x.f) r.fixed = false; } }); return w; });
  for (let i = 1; i < weeks.length; i++) for (const id of IDS_OF(sched, seed)) {
    const p = worked[i - 1][id], c = worked[i][id];
    if (p && c && !(p.fixed && c.fixed)) unit(id, `wknd ${weeks[i - 1]}+${weeks[i]}`, "wkndRun");
  }
  // strain b — service weeks ≤ MIN_DC_GAP apart (history: the seed's recentDc, its dayCall at -1)
  const last = {};
  if (seed && seed.recentDc) for (const id in seed.recentDc) last[id] = { w: seed.recentDc[id], fixed: true };
  if (seed && seed.dayCall) last[seed.dayCall] = { w: -1, fixed: true };
  keys.forEach((m, w) => {
    const id = sched[m] && sched[m].dayCall; if (!id) return;
    const fixedNow = !!(pins && pins[m] && pins[m].dayCall === id);
    if (last[id] && w - last[id].w <= MIN_DC_GAP && !(last[id].fixed && fixedNow)) unit(id, `svc ${last[id].w}+${w}`, "svcGap");
    last[id] = { w, fixed: fixedNow };
  });
  // strain c — three overnights each two dates apart, the last in the period
  Object.keys(H).sort().forEach(ds => {
    if (ds < first) return;
    const a = H[next(ds, -4)], b = H[next(ds, -2)], c = H[ds];
    if (!a || !b || a.id !== c.id || b.id !== c.id) return;
    if (a.f && b.f && c.f) return;
    unit(c.id, `eon ${next(ds, -4)},${next(ds, -2)},${ds}`, "everyOther");
  });
  // bends — the oracle's tables, rule-2 pairs excluded (they are the floor), designed pairs waived
  const SL = oracle.SLOTS, holder = (wk, s) => !wk ? null : s === "dayCall" ? (wk.dayCall || null) : ((wk.nights && wk.nights[s]) || null);
  const pinned = (m, s, id) => !!(pins && pins[m] && pins[m][s] === id);
  // service week + that weekend when someone else's holiday 24h holds the Saturday: no two nights in a
  // row, but still the week's heaviest pair — the old svcPlus price, 60 (not FAK's last resort, not a pinned pair)
  keys.forEach(m => {
    const wk = sched[m], id = wk && wk.dayCall; if (!id || !wk.nights || wk.nights.wknd !== id) return;
    const hs = H[fmt(addD(parse(m), 5))];
    if ((!hs || hs.id !== id) && !lrWeeks.has(m) && !(pinned(m, "dayCall", id) && pinned(m, "wknd", id))) { out.ladder += 60; out.items.push(`bend|${id}|${m}|dayCall+wknd(split)`); out.bendKeys.push(`${id}|${m}|dayCall+wknd|60`); }
  });
  keys.forEach((m, w) => {
    const wk = sched[m];
    for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) {
      const id = holder(wk, SL[a]); if (!id || id !== holder(wk, SL[b]) || oracle.isHardPair(a, b)) continue;
      if (pinned(m, SL[a], id) && pinned(m, SL[b], id)) continue;
      out.ladder += oracle.PAIR[a][b]; out.items.push(`bend|${id}|${m}|${SL[a]}+${SL[b]}`); out.bendKeys.push(`${id}|${m}|${SL[a]}+${SL[b]}|${oracle.PAIR[a][b]}`);
    }
    const prev = w > 0 ? sched[keys[w - 1]] : (seed ? { dayCall: seed.dayCall, nights: { wknd: seed.wknd } } : null);
    [["dayCall", "mon", oracle.CROSS.dcMon], ["wknd", "dayCall", oracle.CROSS.wkDc], ["dayCall", "dayCall", oracle.CROSS.dcDc]].forEach(([a, b, c]) => {
      const id = holder(prev, a);
      if (id && id === holder(wk, b) && !(w > 0 && pinned(keys[w - 1], a, id) && pinned(m, b, id))) { out.ladder += c; out.items.push(`bend|${id}|${m}|${a}>${b}`); out.bendKeys.push(`${id}|${m}|${a}+${b}|${c}`); }
    });
  });
  out.bend = out.ladder + FLEX_STRAIN_COST * out.flex;
  return out;
}
function IDS_OF(sched, seed) { const s = new Set(IDS); Object.values(sched).forEach(wk => { if (!wk) return; if (wk.dayCall) s.add(wk.dayCall); Object.values(wk.nights || {}).forEach(x => x && s.add(x)); }); return [...s]; }

function countShifts(sched, keys) {
  const c = {};
  IDS.forEach(id => c[id] = { dc: 0, wknd: 0, nights: 0, total: 0 });
  for (const m of keys || MONDAY_KEYS) {
    const wk = sched[m];
    if (!wk) continue;
    if (wk.dayCall && c[wk.dayCall]) { c[wk.dayCall].dc++; c[wk.dayCall].total++; }
    for (const k of WEEKNIGHTS) { const id = wk.nights?.[k]; if (id && c[id]) { c[id].nights++; c[id].total++; } }
    const w = wk.nights?.wknd; if (w && c[w]) { c[w].wknd++; c[w].total++; }
  }
  return c;
}
function spread(counts, key) {
  const vals = Object.keys(counts).map(id => counts[id][key]);
  return Math.max(...vals) - Math.min(...vals);
}

function runScenario(name, vac, opts, yearCounts) {
  const failures = [];
  const stats = { wkndThenTue: 0, maxSpread: { dc: 0, wknd: 0, total: 0 }, gapHist: {}, spacingViolations: 0, floorHits: 0, hard: 0, strain: {}, ladder: {}, imperfect: 0 };
  const imperfect = []; // rolls short of perfect (strain, a bend, a spread over its limit) — a rate, not a per-roll bar (2026-10-13)
  const FAKID = (SURGEONS.find(s => FLEX_CODES.includes(String(s.name || "").toUpperCase())) || {}).id;
  for (let roll = 0; roll < ROLLS; roll++) {
    seedRoll(name, roll);
    const sched = generate(SURGEONS, MONDAYS, vac, new Set(), {}, {}, new Set(), null, [], null, vac, yearCounts);
    const label = `${name} roll ${roll}`;
    const gs = gapStatsOf(sched, MONDAY_KEYS, null);
    for (const g in gs.hist) stats.gapHist[g] = (stats.gapHist[g] || 0) + gs.hist[g];
    stats.spacingViolations += gs.violations;
    checkWeekComplete(sched, failures, label);
    stats.wkndThenTue += countWkndThenTue(sched, MONDAY_KEYS);
    const fl = floorHits(sched, MONDAY_KEYS, vac, vac); // runScenario passes vac as vacationsOnly too
    stats.floorHits += fl.length;
    fl.forEach(h => failures.push(`${label}: FLOOR ${h}`)); // every scenario, always (decisions 1 + rule 1)
    // Rule 2 — every scenario, every roll (no holidays here, so nothing is designed)
    const rf = ruleFindings(sched, MONDAY_KEYS, { seed: null, pins: {}, designedRuns: new Set(), flexIds: [FAKID] });
    stats.hard += rf.hard.length;
    rf.hard.forEach(h => failures.push(`${label}: RULE 2 two overnights in a row — ${h}`));
    stats.strain[rf.partner] = (stats.strain[rf.partner] || 0) + 1;
    stats.ladder[rf.ladder] = (stats.ladder[rf.ladder] || 0) + 1;
    let short = opts.perfect && (rf.partner || rf.flex || rf.ladder || rf.lastResort.length) ? `no strain and no bend — ${rf.items.join(", ")}${rf.lastResort.length ? "; last resort " + rf.lastResort : ""}` : "";
    const counts = countShifts(sched);
    for (const key of ["dc", "wknd", "total"]) {
      const s = spread(counts, key);
      stats.maxSpread[key] = Math.max(stats.maxSpread[key], s);
      if (opts.maxSpread && s > opts.maxSpread[key] + 1) failures.push(`${label}: ${key} spread ${s} (limit ${opts.maxSpread[key]}, never more than one over) — ${JSON.stringify(Object.fromEntries(IDS.map(id => [id, counts[id][key]])))}`);
      else if (opts.maxSpread && s > opts.maxSpread[key]) short = (short ? short + "; " : "") + `${key} spread ${s}`;
    }
    if (short) { stats.imperfect++; imperfect.push(`${label}: ${short}`); }
    if (failures.length > 25) break; // enough evidence
  }
  // perfect (no strain, no bend, every spread at its limit) in ≥ 98% of rolls — the search is random and a
  // per-roll bar fails a real build now and then (main CI 2026-10-13); the floor and rule 2 above stay per roll
  if (imperfect.length > Math.floor(0.02 * ROLLS)) failures.push(`${name}: ${imperfect.length}/${ROLLS} rolls short of perfect (≤ ${Math.floor(0.02 * ROLLS)} allowed) — ${imperfect.slice(0, 3).join(" | ")}`);
  return { name, failures, stats };
}

// ─── Scenarios ───
// A: clean period — the Δ0 guarantee plus all hard rules, run BOTH WAYS
//    around the 2026-08-06 priorYearScore wiring:
//      clean      — WITH real 1-year priors (COUNTS_1YR, genuinely skewed:
//                   nights range 37–50). Δ0 must hold even when the 10%
//                   past-year term differentiates surgeons.
//      cleanProxy — WITHOUT yearCounts (the pre-wiring proxy fallback path,
//                   priorYearScore = multi-year/2). Locks the fallback.
//    Since 2026-10-12 a clean period must also have NO strain and NO bend
//    (the search stops on a perfect schedule — clean periods are unchanged);
//    the vacation and squeeze scenarios below reach the same (perfect, Δ0).
const clean = runScenario("clean", {}, { perfect: true, maxSpread: { dc: 0, wknd: 0, total: 0 } }, COUNTS_1YR);
const cleanProxy = runScenario("cleanProxy", {}, { perfect: true, maxSpread: { dc: 0, wknd: 0, total: 0 } });

// B: realistic vacations — three surgeons, one week each, spread out. The
//    floor and rule 2 hold, fairness stays within off-by-one bounds.
//    (History: before the N10 fix of 2026-07-02 the validation pass repaired
//    hard-rule conflicts without a vacation check and ~15% of rolls put a
//    surgeon on the Mon/Tue night of their own vacation. Do not flip it back.)
const LIGHT_VACATIONS = {
  s1: [["2026-01-12", "2026-01-18"]],
  s3: [["2026-02-16", "2026-02-22"]],
  s5: [["2026-03-23", "2026-03-29"]],
};
const light = runScenario("vacation", LIGHT_VACATIONS, { perfect: true, maxSpread: { dc: 0, wknd: 0, total: 0 } }, COUNTS_1YR); // perfect since 2026-10-12 (was Δ ≤ 2/2/3)

// C: SQUEEZE (hard since 2026-10-11) — a 2-week vacation. Nobody on time off
//    or on the night before it, every slot covered, and rule 2 holds (since
//    2026-10-12 two overnights in a row are the floor, not a bend).
const SQUEEZE_VACATIONS = { s5: [["2026-03-23", "2026-04-05"]] };
const squeeze = runScenario("squeeze", SQUEEZE_VACATIONS, { perfect: true, maxSpread: { dc: 0, wknd: 0, total: 0 } }, COUNTS_1YR); // perfect since 2026-10-12

// D: SPACING STRESS (two-sided) — a week-0 DC pool of exactly two surgeons
//    (the other five are vacation-blocked via that week's Saturday, which
//    kills DC eligibility but nothing else), where the seed says X's last
//    service week was 2 weeks back (gap 2 — the "service, one week off,
//    service" pattern) and Z is fully rested:
//      GREEN (real generator): Z takes week 0 in EVERY roll and no schedule
//        has a gap<=MIN_DC_GAP pair (strain item b + the deal's soft floor).
//      RED (floor-stripped generator): X takes week 0 in AT LEAST one roll —
//        the fixture tempts the pick and the floor, not luck, keeps green
//        clean. If red never fires, the fixture is vacuous and the test fails.
function runStress() {
  const X = "s4", Z = "s5";
  const D_MONDAYS = buildMondays("2026-01-05", 6);
  const D_KEYS = D_MONDAYS.map(fmt);
  const seed = { dayCall: null, wknd: null, recentDc: { [X]: -2 } };
  const vac = {};
  for (const id of IDS) if (id !== X && id !== Z) vac[id] = [["2026-01-10", "2026-01-10"]]; // Sat of week 0
  const stripped = loadFloorStripped();
  const failures = [];
  let redFired = 0;
  for (let roll = 0; roll < ROLLS; roll++) {
    seedRoll("stress", roll);
    const g = generate(SURGEONS, D_MONDAYS, vac, new Set(), {}, {}, new Set(), null, [], seed, vac, COUNTS_1YR);
    if (!g[D_KEYS[0]] || g[D_KEYS[0]].dayCall !== Z) failures.push(`stress roll ${roll}: week 0 DC is ${g[D_KEYS[0]] && g[D_KEYS[0]].dayCall} — the spacing rule should have left only ${Z}`);
    const gv = gapStatsOf(g, D_KEYS, seed).violations;
    if (gv > 0) failures.push(`stress roll ${roll}: ${gv} gap<=${MIN_DC_GAP} pair(s) with the spacing rule active`);
    const r = stripped.generate(SURGEONS, D_MONDAYS, vac, new Set(), {}, {}, new Set(), null, [], seed, vac, COUNTS_1YR);
    if (r[D_KEYS[0]] && r[D_KEYS[0]].dayCall === X) redFired++;
    if (failures.length > 25) break;
  }
  if (redFired === 0) failures.push(`stress: floor-stripped generator NEVER picked ${X} at week 0 in ${ROLLS} rolls — fixture is vacuous, tighten it`);
  return { name: "stress", failures, redFired };
}
const stress = runStress();

// E: SILVIS BUSY (two-sided, 2026-09-24) — rule silvisBusy. FAK is also
//    primary trauma call at Silvis; on a Silvis PRIMARY day D (one 24h shift,
//    07:00 D → 07:00 D+1) no Davenport call of his may overlap it. The app
//    folds his Silvis primary days into the generator's availability map as
//    single-day [D,D] ranges — NO-CALL semantics: the shift's own day(s) are
//    blocked, the night BEFORE D (ends 07:00 D) stays allowed. Into `vac`
//    ONLY, never `vacationsOnly` (the trailing-edge map). SIX Silvis primary
//    days, one of every kind that matters, all inside MONDAYS (2026-01-05 …
//    04-06) and each in a week where NO OTHER surgeon is blocked:
//      2026-03-02  Mon  — DC of 03-02's week and Mon night blocked; the
//                         weekend BEFORE (Sun 03-01 ends 07:00 Mon) allowed.
//      2026-01-20  Tue  — a SERVICE-WEEK Tuesday (Mon 01-19's week) → FAK may
//                         not be DC that week, and not Tue night
//      2026-02-11  Wed  — a plain weeknight → FAK may not be Wed night that
//                         week (and not DC that week: Wed is a service day)
//      2026-02-22  Sun  — the weekend of 02-16 blocked (Sun 07:00→Mon 07:00
//                         is its second leg); and since 2026-10-12 (rule 1)
//                         the service week of 02-16 too — its surgeon must be
//                         free that Sunday
//      2026-03-13  Fri  — a Friday → FAK may not be the weekend of 03-09's week
//                         (Fri night is the weekend's first leg) nor DC
//      2026-03-28  Sat  — DC of 03-23 blocked (Sat 07:00→Sun 07:00 is the
//                         service week's); the weekend of 03-23 ALLOWED —
//                         a Saturday must never over-block the weekend
//    The overlap table is RE-STATED here on purpose (not generator.js).
//    GREEN: with the days in `vac`, FAK holds none of the overlapping slots in
//    any roll, AND every NEIGHBOR slot the contract leaves open (the night
//    before a Silvis day, the weekend before a Silvis Monday, the service week
//    starting the Monday a Silvis Sunday ends, the weekend around a Silvis
//    Saturday) is still given to him at least once — each separately, so an
//    over-block on any single leg fails.
//    RED: the identical fixture WITHOUT the Silvis days must put FAK on at
//    least one overlapping slot in ≥1 roll — proving the fixture bites.
//    RULE 2 ACROSS THE TWO JOBS (owner 2026-10-13): with opts.silvisPrimary
//    the search also knows the days are 24h overnights, so FAK's Davenport
//    overnight on the date before or after one is his LAST RESORT — gone in
//    ≥ 90% of rolls (the run above, without it, gives him those legs), while
//    the service week starting the Monday a Silvis Sunday ends (a daytime
//    Monday — its overnight is Saturday) is still his in some roll.
function silvisAdjacent(sched, days, id) {
  // -> ["date"] FAK's Davenport overnights (Mon–Thu nights, Fri / Sun weekend, Sat service) on a date next to a Silvis day
  const own = {};
  for (const m of MONDAY_KEYS) { const wk = sched[m]; if (!wk) continue; const mon = parse(m), d = (o) => fmt(addD(mon, o));
    [["mon", 0], ["tue", 1], ["wed", 2], ["thu", 3]].forEach(([k, o]) => { own[d(o)] = wk.nights?.[k]; });
    own[d(4)] = wk.nights?.wknd; own[d(5)] = wk.dayCall; own[d(6)] = wk.nights?.wknd; }
  const out = [];
  days.forEach(D => [-1, 1].forEach(o => { const n = fmt(addD(parse(D), o)); if (own[n] === id) out.push(n); }));
  return out;
}
function silvisOverlapSlots(sched, days, id) {
  // -> [{ day, mondayStr, slot }] every (week, slot) FAK holds that overlaps a Silvis day.
  const hits = [];
  for (const m of MONDAY_KEYS) {
    const wk = sched[m]; if (!wk) continue;
    const mon = parse(m);
    const dayOf = (off) => fmt(addD(mon, off));
    for (const D of days) {
      // service week: Mon..Sun (offsets 0..6 — the Sunday is rule 1, 2026-10-12)
      if (wk.dayCall === id && [0, 1, 2, 3, 4, 5, 6].some(o => dayOf(o) === D)) hits.push({ day: D, mondayStr: m, slot: "dayCall" });
      // weeknights: own day
      [["mon", 0], ["tue", 1], ["wed", 2], ["thu", 3]].forEach(([k, o]) => { if (wk.nights?.[k] === id && dayOf(o) === D) hits.push({ day: D, mondayStr: m, slot: k }); });
      // weekend: Fri (4) and Sun (6) — NOT Saturday
      if (wk.nights?.wknd === id && (dayOf(4) === D || dayOf(6) === D)) hits.push({ day: D, mondayStr: m, slot: "wknd" });
    }
  }
  return hits;
}
function runSilvis() {
  const FAK = SURGEONS.find(s => (s.name || "").toUpperCase() === "FAK")?.id;
  const failures = [];
  if (!FAK) { failures.push("silvis: no roster entry with name FAK — the fixture cannot run"); return { name: "silvis", failures, redFired: 0, trailingAllowed: 0 }; }
  const SILVIS_DAYS = ["2026-01-20", "2026-02-11", "2026-02-22", "2026-03-02", "2026-03-13", "2026-03-28"];
  const withSilvis = { ...LIGHT_VACATIONS, [FAK]: [...(LIGHT_VACATIONS[FAK] || []), ...SILVIS_DAYS.map(d => [d, d])] };
  const without = { ...LIGHT_VACATIONS };
  // Neighbor slots the contract leaves OPEN — each must be given to FAK in
  // at least one roll (an over-block on any leg fails on its own line):
  const openNeighbors = [
    ["2026-02-23", "wknd", "weekend before a Silvis Monday (Sun night ends 07:00 Mon)"],
    ["2026-01-19", "mon", "Mon night before a Silvis Tuesday"],
    ["2026-02-09", "tue", "Tue night before a Silvis Wednesday"],
    ["2026-02-23", "dayCall", "service week starting the Monday a Silvis Sunday ends (07:00)"],
    ["2026-03-09", "thu", "Thu night before a Silvis Friday"],
    ["2026-03-23", "wknd", "weekend (Fri + Sun) around a Silvis Saturday"],
  ];
  const given = openNeighbors.map(() => 0);
  let redFired = 0, trailingAllowed = 0, adjWith = 0, adjWithout = 0, cleanWith = 0, dayMonWith = 0;
  for (let roll = 0; roll < ROLLS; roll++) {
    seedRoll("silvis", roll);
    // GREEN — vac = vacations ∪ Silvis days; vacationsOnly = vacations ONLY
    const g = generate(SURGEONS, MONDAYS, withSilvis, new Set(), {}, {}, new Set(), null, [], null, LIGHT_VACATIONS, COUNTS_1YR);
    const hits = silvisOverlapSlots(g, SILVIS_DAYS, FAK);
    if (hits.length) failures.push(`silvis roll ${roll}: FAK on ${hits.map(h => h.slot + "@" + h.mondayStr + " (Silvis " + h.day + ")").join(", ")}`);
    openNeighbors.forEach(([m, k], i) => { const holder = k === "dayCall" ? g[m]?.dayCall : g[m]?.nights?.[k]; if (holder === FAK) { given[i]++; trailingAllowed++; } });
    adjWithout += silvisAdjacent(g, SILVIS_DAYS, FAK).length;
    // WITH the rule: the same inputs + the Silvis days as 24h overnights
    const gr = generate(SURGEONS, MONDAYS, withSilvis, new Set(), {}, {}, new Set(), null, [], null, LIGHT_VACATIONS, COUNTS_1YR, { silvisPrimary: { id: FAK, dates: SILVIS_DAYS } });
    const ar = silvisAdjacent(gr, SILVIS_DAYS, FAK);
    silvisOverlapSlots(gr, SILVIS_DAYS, FAK).forEach(h => failures.push(`silvis (rule 2 across jobs) roll ${roll}: FAK on ${h.slot}@${h.mondayStr} (Silvis ${h.day})`));
    adjWith += ar.length; if (!ar.length) cleanWith++;
    if (gr["2026-02-23"]?.dayCall === FAK) dayMonWith++;
    // RED — same fixture, no Silvis days
    const r = generate(SURGEONS, MONDAYS, without, new Set(), {}, {}, new Set(), null, [], null, LIGHT_VACATIONS, COUNTS_1YR);
    if (silvisOverlapSlots(r, SILVIS_DAYS, FAK).length) redFired++;
    if (failures.length > 25) break;
  }
  if (redFired === 0) failures.push(`silvis: WITHOUT the Silvis days FAK never landed on an overlapping slot in ${ROLLS} rolls — the fixture is vacuous, tighten it`);
  if (cleanWith < Math.ceil(0.9 * ROLLS)) failures.push(`silvis (rule 2 across jobs): FAK's Davenport overnight next to a Silvis day in ${ROLLS - cleanWith}/${ROLLS} rolls (${adjWith} in all) — it should be his last resort`);
  if (adjWithout === 0) failures.push(`silvis (rule 2 across jobs): WITHOUT opts.silvisPrimary FAK never got a night next to a Silvis day — the control is vacuous`);
  if (dayMonWith === 0) failures.push(`silvis (rule 2 across jobs): the service week of 2026-02-23 (a daytime Monday after a Silvis Sunday) was never FAK's — the rule over-blocks`);
  openNeighbors.forEach(([m, k, why], i) => { if (given[i] === 0) failures.push(`silvis: ${k}@${m} (${why}) was NEVER given to FAK in ${ROLLS} rolls — that leg is over-blocked (a Silvis day must have no-call semantics on its own day only)`); });
  return { name: "silvis", failures, redFired, trailingAllowed, adjWith, adjWithout, cleanWith, dayMonWith, given: openNeighbors.map(([m, k], i) => `${k}@${m}=${given[i]}`).join(" ") };
}
const silvis = runSilvis();

// E2: THE SILVIS DAY COVER (2026-12-05; owner: "block only the overlap"). A
//    cover takes the DAY PART of a Silvis primary day; FAK covering is on
//    Silvis primary call for those HOURS only, so the floor blocks exactly the
//    Davenport slots whose hours overlap the cover — never the whole day (a
//    cover is never folded into `vac`). The app hands the generator the
//    blocked (week, slot) pairs as opts.silvisPrimary.coverBlocked
//    (silvis-feed.js sfCoverBlockedSlots); generator.js slotFloorOk reads them.
//    The hour table is RE-STATED here (not silvis-feed.js): service days
//    Mon–Fri 7a–5p, the service Saturday 7a → Sun 7a, weeknights 5p → 7a, the
//    weekend's Friday 5p → Sat 7a and Sunday 7a → Mon 7a; two windows overlap
//    when each starts before the other ends. Six covers, one of each kind:
//      Mon 2026-01-12 17:00–22:00  an evening cover → the Mon night only; the
//                                   service week (its Monday ends 17:00) OPEN
//      Tue 2026-01-27 07:00–17:00  → the service week of 01-26; the Tue night
//                                   (17:00 →) and the Mon night (→ 07:00) OPEN
//      Thu 2026-02-19 09:00–19:00  → the service week of 02-16 AND the Thu
//                                   night (17:00–19:00 overlap); Wed night OPEN
//      Fri 2026-03-06 07:00–17:00  → the service week of 03-02; that weekend
//                                   (its Friday night starts 17:00) OPEN
//      Sat 2026-03-21 07:00–17:00  → the service week of 03-16 (its Saturday
//                                   24h); the weekend of 03-16 OPEN
//      Sun 2026-04-05 07:00–12:00  → the weekend of 03-30 (its Sunday 24h);
//                                   the service week of 03-30 (ends Sun 07:00) OPEN
//    GREEN: with coverBlocked FAK holds none of the blocked slots in any roll,
//    and each OPEN neighbor is still his in some roll (an over-block on any leg
//    fails on its own line). RED: without it he lands on a blocked slot.
//    The app's sfCoverBlockedSlots must agree with the table, pair for pair.
function coverBlockedRestated(covers) {
  // -> sorted ["Monday|slot"] by explicit minute arithmetic (day index × 1440)
  const dn = (ds) => Math.round(Date.UTC(+ds.slice(0, 4), +ds.slice(5, 7) - 1, +ds.slice(8, 10)) / 864e5);
  const hm = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);
  const windows = (m) => { // [slot, startAbs, endAbs] for the week of Monday m
    const b = dn(m) * 1440, w = [];
    for (let o = 0; o < 5; o++) w.push(["dayCall", b + o * 1440 + 420, b + o * 1440 + 1020]);
    w.push(["dayCall", b + 5 * 1440 + 420, b + 6 * 1440 + 420]);
    ["mon", "tue", "wed", "thu"].forEach((k, o) => w.push([k, b + o * 1440 + 1020, b + (o + 1) * 1440 + 420]));
    w.push(["wknd", b + 4 * 1440 + 1020, b + 5 * 1440 + 420]);
    w.push(["wknd", b + 6 * 1440 + 420, b + 7 * 1440 + 420]);
    return w;
  };
  const out = new Set();
  covers.forEach(c => {
    const d = parse(c.day), m = fmt(addD(d, -((d.getDay() + 6) % 7)));
    const ca = dn(c.day) * 1440 + hm(c.start), cb = dn(c.day) * 1440 + hm(c.end);
    [m, fmt(addD(parse(m), -7))].forEach(mm => windows(mm).forEach(([k, a, b]) => { if (a < cb && ca < b) out.add(mm + "|" + k); }));
  });
  return [...out].sort();
}
function runCover() {
  const FAK = SURGEONS.find(s => (s.name || "").toUpperCase() === "FAK")?.id;
  const failures = [];
  if (!FAK) { failures.push("cover: no roster entry with name FAK — the fixture cannot run"); return { name: "cover", failures, redFired: 0, given: "" }; }
  const COVERS = [
    { day: "2026-01-12", start: "17:00", end: "22:00" }, { day: "2026-01-27", start: "07:00", end: "17:00" },
    { day: "2026-02-19", start: "09:00", end: "19:00" }, { day: "2026-03-06", start: "07:00", end: "17:00" },
    { day: "2026-03-21", start: "07:00", end: "17:00" }, { day: "2026-04-05", start: "07:00", end: "12:00" },
  ];
  const EXPECT = ["2026-01-12|mon", "2026-01-26|dayCall", "2026-02-16|dayCall", "2026-02-16|thu", "2026-03-02|dayCall", "2026-03-16|dayCall", "2026-03-30|wknd"];
  const blocked = coverBlockedRestated(COVERS);
  if (JSON.stringify(blocked) !== JSON.stringify(EXPECT)) failures.push(`cover: the restated hour table gives ${JSON.stringify(blocked)}, the fixture expects ${JSON.stringify(EXPECT)}`);
  // the app's own builder (silvis-feed.js, require()-able) must agree pair for pair
  let appBlocked = null;
  try {
    const sfm = require(path.join(ROOT, "silvis-feed.js"));
    appBlocked = sfm.sfCoverBlockedSlots(new Map(COVERS.map(c => [c.day, { start: c.start, end: c.end }]))).slice().sort();
  } catch (ex) { failures.push("cover: silvis-feed.js sfCoverBlockedSlots could not run — " + String(ex)); }
  if (appBlocked && JSON.stringify(appBlocked) !== JSON.stringify(EXPECT)) failures.push(`cover: silvis-feed.js sfCoverBlockedSlots gives ${JSON.stringify(appBlocked)}, the hour table ${JSON.stringify(EXPECT)}`);
  const openNeighbors = [
    ["2026-01-12", "dayCall", "the service week whose Monday has an evening cover (17:00–22:00)"],
    ["2026-01-26", "tue", "the night of a 07:00–17:00 cover"],
    ["2026-01-26", "mon", "the night before a cover (ends 07:00)"],
    ["2026-02-16", "wed", "the Wed night before a Thursday cover"],
    ["2026-03-02", "wknd", "the weekend of a 07:00–17:00 Friday cover (its Friday night starts 17:00)"],
    ["2026-03-16", "wknd", "the weekend around a Saturday cover"],
    ["2026-03-30", "dayCall", "the service week ending the morning a Sunday cover starts"],
  ];
  const given = openNeighbors.map(() => 0);
  const sp = { id: FAK, dates: [], coverBlocked: EXPECT };
  const holds = (g, key) => { const [m, k] = key.split("|"); return (k === "dayCall" ? g[m]?.dayCall : g[m]?.nights?.[k]) === FAK; };
  let redFired = 0;
  const N = 40;
  for (let roll = 0; roll < N; roll++) {
    seedRoll("cover", roll);
    const g = generate(SURGEONS, MONDAYS, LIGHT_VACATIONS, new Set(), {}, {}, new Set(), null, [], null, LIGHT_VACATIONS, COUNTS_1YR, { silvisPrimary: sp });
    const on = EXPECT.filter(key => holds(g, key));
    if (on.length) failures.push(`cover roll ${roll}: FAK on ${on.join(", ")} — inside a Silvis day cover's hours`);
    openNeighbors.forEach(([m, k], i) => { if (holds(g, m + "|" + k)) given[i]++; });
    const r = generate(SURGEONS, MONDAYS, LIGHT_VACATIONS, new Set(), {}, {}, new Set(), null, [], null, LIGHT_VACATIONS, COUNTS_1YR);
    if (EXPECT.some(key => holds(r, key))) redFired++;
    if (failures.length > 25) break;
  }
  if (redFired === 0) failures.push(`cover: WITHOUT coverBlocked FAK never landed on a blocked slot in ${N} rolls — the fixture is vacuous, tighten it`);
  openNeighbors.forEach(([m, k, why], i) => { if (given[i] === 0) failures.push(`cover: ${k}@${m} (${why}) was NEVER given to FAK in ${N} rolls — a cover must block only the hours it overlaps`); });
  return { name: "cover", failures, rolls: N, redFired, given: openNeighbors.map(([m, k], i) => `${k}@${m}=${given[i]}`).join(" ") };
}
const cover = runCover();

// F: LIVE PERIOD — the real next period (14 weeks from 2026-11-16) on its live
//    inputs (test/fixtures/generator-live-2026-11-16.json: codes + dates only)
//    PLUS the two locks of the owner's brief of 2026-10-12 (owner 2026-10-12):
//      - FAK on Thu 2/11 — the live pending lock (Faraz leaves it in place);
//      - DJA on the weekend 2/12–2/14 — as a LOCK too: no holiday convention
//        pre-assigns that weekend (2/12–14 has no holiday card), so a lock
//        is the only way the generator can hold it.
//    Each roll is the app's own search (createScheduleSearch) for
//    LIVE_PROPOSALS schedules — about what the app's 10-second search checks
//    on a phone. Every roll must:
//      - keep the FLOOR: nobody on time off or the night before a vacation,
//        the service-week surgeon free that Sunday (rule 1: ARW's 2/1 and
//        REH's 1/25 service weeks are out), no slot empty, both locks held;
//      - never put anyone on two overnights in a row (rule 2) outside the
//        designed runs — FAK's Christmas, Thu 12/24 → Sun 12/27 — and never
//        need FAK's last resort here (the oracle covers the period without);
//      - give the card eves as regular nights and FAK Christmas week whole;
//      - agree with the test's own strain and bend count (both ways);
//      - cost at least the oracle's exact minimum ladder (test/bend-oracle.js,
//        rules 1–2 restated there) — a lower cost means a miscount.
//    And over all rolls (the brief's distributions):
//      - service weeks 2 each (Δ0) and weekends 2 each (Δ0) in ≥ 90% (the brief's own figure);
//      - partner strain ≤ 1 (the minimum — the CP-SAT benchmark has 1) in ≥ 90%;
//      - bends no worse than the BENCHMARK's (CP-SAT v3, owner 2026-10-12:
//        test/fixtures/benchmark-2026-11-16-v3.json), scored by the app's own
//        listScheduleBends on the benchmark loaded through the PR 1 loader
//        (validateScheduleJson + shapeScheduleWeeks), in ≥ 90% of rolls.
//    The loaded benchmark itself must list, in Needs your OK, KJH's strain
//    (service weeks two weeks apart, 11/2 & 11/16 — across the seam) as the
//    only partner strain, FAK's items as FAK's, its six bends, and nothing
//    that breaks a rule.
function runLive() {
  const L = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "generator-live-2026-11-16.json"), "utf8"));
  const failures = [];
  const S = L.surgeons, ids = S.map(s => s.id), code = Object.fromEntries(S.map(s => [s.id, s.name])), byCode = Object.fromEntries(S.map(s => [s.name, s.id]));
  const P = byCode;
  const keys = L.mondays, mondays = keys.map(parse);
  const LOCKS = [{ mondayStr: "2027-02-08", slot: "thu", surgeonId: P.FAK }, { mondayStr: "2027-02-08", slot: "wknd", surgeonId: P.DJA }];
  const args = [S, mondays, L.avail, new Set(L.backupMondays), L.priorCounts, L.prefs, new Set(L.fierceBackupMondays), L.holAssignments, LOCKS, L.prevWeekSeed, L.vacationsOnly, L.yearCounts];
  // The designed holiday patterns, restated from the 2026 cards (Thanksgiving A=MCC B=RPC eve RPC;
  // Christmas FAK; New Year's A=REH B=DJA eve DJA) — a pair of these is never a bend.
  const LIVE_PINS = {
    "2026-11-23": { dayCall: P.MCC, thu: P.MCC, wed: P.RPC, wknd: P.RPC },
    "2026-12-21": { dayCall: P.FAK, thu: P.FAK, wknd: P.FAK },
    "2026-12-28": { dayCall: P.REH, thu: P.REH, wed: P.DJA, wknd: P.DJA },
  };
  // Rule 2's designed runs on these cards: only Christmas has a card's Night
  // Before followed by its own 24h by the same surgeon — FAK's Thu 12/24 →
  // Fri 12/25 → Sat 12/26 (service) → Sun 12/27 (weekend). Thanksgiving's
  // and New Year's eves (RPC, DJA) are followed by someone else's 24h.
  const DESIGNED_RUNS = new Set(["2026-12-24", "2026-12-25", "2026-12-26"].map(d => d + "|" + P.FAK));
  const ruleCtx = { seed: L.prevWeekSeed, pins: LIVE_PINS, designedRuns: DESIGNED_RUNS, flexIds: [P.FAK] };
  const lsbCtx = { surgeons: S, mondays, vac: L.avail, vacationsOnly: L.vacationsOnly, holAssignments: L.holAssignments, prevWeekSeed: L.prevWeekSeed, locks: LOCKS };
  // ── the oracle's exact minimum ladder (rules 1–2, the locks, FAK's last resort off) ──
  const lockPins = JSON.parse(JSON.stringify(LIVE_PINS)); lockPins["2027-02-08"] = { thu: P.FAK, wknd: P.DJA };
  const designedPairs = [];
  for (const m in LIVE_PINS) { const k = Object.keys(LIVE_PINS[m]); for (let i = 0; i < k.length; i++) for (let j = i + 1; j < k.length; j++) if (LIVE_PINS[m][k[i]] === LIVE_PINS[m][k[j]]) designedPairs.push([m, k[i], k[j]]); }
  const t0 = Date.now();
  const best = oracle.minBendCost({ ids, mondays: keys, avail: L.avail, vacOnly: L.vacationsOnly, pins: lockPins, designedPairs, seed: { dayCall: L.prevWeekSeed.dayCall, wknd: L.prevWeekSeed.wknd }, rule2: true, flex: [P.FAK] });
  const oracleMs = Date.now() - t0;
  if (best.cost !== 152) failures.push(`live: the oracle's minimum is ${best.cost}, expected 152 (rules 1–2, the two locks) — the fixture or the oracle changed`);
  // ── the benchmark, loaded through the PR 1 loader and scored by the app ──
  const B = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "benchmark-2026-11-16-v3.json"), "utf8"));
  const v = validateScheduleJson(B, keys, ids, code);
  let benchBend = Infinity, bench = null;
  if (!v.ok) failures.push(`live: the benchmark does not load — ${v.error}`);
  else {
    const shaped = shapeScheduleWeeks(v.weeks, S, new Set(L.backupMondays), new Set(L.fierceBackupMondays), L.holAssignments);
    bench = listScheduleBends(shaped, lsbCtx);
    benchBend = bench.cost;
    const own = ruleFindings(shaped, keys, ruleCtx);
    const kinds = (k) => bench.items.filter(it => it.kind === k);
    const broken = bench.items.filter(it => ["lock", "empty", "timeoff", "hard", "lastResort", "error"].includes(it.kind));
    if (broken.length) failures.push(`live: the benchmark breaks a rule in Needs your OK — ${broken.map(it => it.text).join(" | ")}`);
    const strain = kinds("strain").map(it => it.text);
    if (JSON.stringify(strain) !== JSON.stringify(["KJH: service weeks two weeks apart, 11/2 & 11/16"])) failures.push(`live: the benchmark's partner strain should be KJH's 11/2 & 11/16 only — ${JSON.stringify(strain)}`);
    if (JSON.stringify(kinds("flexStrain").map(it => it.text)) !== JSON.stringify(["FAK: 2 weekends in a row, 2/5–2/13"])) failures.push(`live: the benchmark's flexible strain should be FAK's (back-to-back weekends 2/5–7 and 2/13) — ${JSON.stringify(kinds("flexStrain").map(it => it.text))}`);
    const bends = kinds("bend").map(it => `${code[it.who]} ${it.key} ${it.mondayStr}`).sort();
    const WANT = ["ARW svcPlus 2027-02-15", "FAK nightsApart 2027-02-15", "FAK svcPlus 2027-02-08", "FAK wkndThenSvc 2027-02-08", "KJH monWknd 2027-01-04", "MCC nightsApart 2027-02-08"];
    if (JSON.stringify(bends) !== JSON.stringify(WANT)) failures.push(`live: the benchmark's bends should be the owner's six (195) — ${JSON.stringify(bends)}`);
    if (bench.counts.ladder !== 195 || bench.cost !== 195 + FLEX_STRAIN_COST * own.flex) failures.push(`live: the benchmark's bend cost is ${bench.cost} (ladder ${bench.counts.ladder}), expected the owner's 195 + FAK's strain`);
    if (own.partner !== bench.tiers.strain || own.bend !== bench.cost || own.hard.length !== 0) failures.push(`live: the test and listScheduleBends disagree on the benchmark — test strain ${own.partner} bend ${own.bend} hard ${own.hard.length} vs list ${bench.tiers.strain} / ${bench.cost}`);
  }
  // ── the rolls ──
  const EVES = [["2026-11-23", "wed", "RPC", "2026-11-25"], ["2026-12-21", "thu", "FAK", "2026-12-24"], ["2026-12-28", "wed", "DJA", "2026-12-30"]];
  const holder = (wk, s) => !wk ? null : s === "dayCall" ? (wk.dayCall || null) : ((wk.nights && wk.nights[s]) || null);
  const H = () => ({});
  const stats = { timeOff: 0, empty: 0, eves: EVES.map(() => 0), xmas: 0, locks: 0, ms: 0, checked: 0, starts: 0, svcHist: H(), wkndHist: H(), strainHist: H(), bendHist: H(), totHist: H(), ladderMin: Infinity, sundayARW: 0, sundayREH: 0 };
  const inc = (h, k) => { h[k] = (h[k] || 0) + 1; };
  for (let roll = 0; roll < LIVE_ROLLS; roll++) {
    seedRoll("live", roll);
    const t = Date.now();
    const search = createScheduleSearch(...args, {});
    search.run({ proposals: LIVE_PROPOSALS });
    const sched = search.best(), st = search.status();
    stats.ms += Date.now() - t; stats.checked += st.checked; stats.starts += st.starts;
    const label = `live roll ${roll}`;
    const hits = floorHits(sched, keys, L.avail, L.vacationsOnly);
    stats.timeOff += hits.length; hits.forEach(h => failures.push(`${label}: ${h.replace(/\bs\d\b/g, x => code[x] || x)}`));
    keys.forEach(m => oracle.SLOTS.forEach(s => { if (!holder(sched[m], s)) { stats.empty++; failures.push(`${label}: ${m} ${s} EMPTY`); } }));
    if (code[sched["2027-02-01"]?.dayCall] === "ARW") stats.sundayARW++;
    if (code[sched["2027-01-25"]?.dayCall] === "REH") stats.sundayREH++;
    if (sched["2027-02-08"]?.nights?.thu === P.FAK && sched["2027-02-08"]?.nights?.wknd === P.DJA) stats.locks++; else failures.push(`${label}: a lock was dropped — Thu 2/11 ${code[sched["2027-02-08"]?.nights?.thu]}, weekend 2/12–14 ${code[sched["2027-02-08"]?.nights?.wknd]}`);
    EVES.forEach(([m, k, c, d], i) => {
      if (code[sched[m]?.nights?.[k]] === c) stats.eves[i]++; else failures.push(`${label}: eve ${d} (${k} of ${m}) is ${code[sched[m]?.nights?.[k]] || "empty"}, the card says ${c}`);
      keys.forEach(mm => { if (sched[mm]?.holidayCoverage && sched[mm].holidayCoverage[d]) failures.push(`${label}: a holidayCoverage row sits on the eve ${d}`); });
    });
    const x = sched["2026-12-21"];
    if (x && code[x.dayCall] === "FAK" && code[x.nights?.thu] === "FAK" && code[x.nights?.wknd] === "FAK") stats.xmas++;
    else failures.push(`${label}: Christmas week is ${code[x?.dayCall]}/${code[x?.nights?.thu]}/${code[x?.nights?.wknd]} (service/Thu/weekend), not FAK's`);
    const own = ruleFindings(sched, keys, ruleCtx);
    own.hard.forEach(h => failures.push(`${label}: RULE 2 two overnights in a row — ${h.replace(/\bs\d\b/g, x => code[x] || x)}`));
    if (own.lastResort.length) failures.push(`${label}: FAK's last resort used (${own.lastResort.join(", ")}) — the oracle covers this period without it`);
    const lst = listScheduleBends(sched, lsbCtx);
    // item by item, both ways: every bend (who, week, slots, cost) and every strain item's units per surgeon and kind
    const engBends = lst.items.filter(i => i.kind === "bend").map(i => `${i.who}|${i.mondayStr}|${i.slots.join("+")}|${i.cost}`).sort();
    const engStrain = {}; lst.items.filter(i => i.kind === "strain" || i.kind === "flexStrain").forEach(i => { const k = `${i.kind === "flexStrain" ? "flex" : "strain"}|${i.who}|${i.key}`; engStrain[k] = (engStrain[k] || 0) + i.units; });
    const sortObj = (o) => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
    if (JSON.stringify(engBends) !== JSON.stringify(own.bendKeys.slice().sort())) failures.push(`${label}: the bends listed differ from the test's — list ${JSON.stringify(engBends)} vs test ${JSON.stringify(own.bendKeys.slice().sort())}`);
    if (sortObj(engStrain) !== sortObj(own.strainBy)) failures.push(`${label}: the strain items differ from the test's — list ${sortObj(engStrain)} vs test ${sortObj(own.strainBy)}`);
    if (lst.tiers.strain !== own.partner || lst.cost !== own.bend || lst.counts.hard !== own.hard.length || lst.counts.lastRes !== own.lastResort.length)
      failures.push(`${label}: listScheduleBends disagrees with the test — strain ${lst.tiers.strain} vs ${own.partner}, bend ${lst.cost} vs ${own.bend} (${own.items.join(", ")}), hard ${lst.counts.hard} vs ${own.hard.length}`);
    if (own.ladder < best.cost) failures.push(`${label}: ladder cost ${own.ladder} is BELOW the oracle's exact minimum ${best.cost} — a bend is being missed`);
    stats.ladderMin = Math.min(stats.ladderMin, own.ladder);
    const c = countShifts(sched, keys);
    inc(stats.svcHist, spread(c, "dc")); inc(stats.wkndHist, spread(c, "wknd")); inc(stats.totHist, spread(c, "total"));
    inc(stats.strainHist, own.partner); inc(stats.bendHist, own.bend);
    if (failures.length > 25 && !process.env.LIVE_ALL_ROLLS) break;
  }
  const rolled = Object.values(stats.svcHist).reduce((a, b) => a + b, 0);
  if (rolled === LIVE_ROLLS) {
    const need = Math.ceil(0.90 * LIVE_ROLLS), sum = (h, ok) => Object.entries(h).filter(([k]) => ok(Number(k))).reduce((a, [, n]) => a + n, 0);
    if ((stats.svcHist[0] || 0) < need) failures.push(`live: service weeks 2 each (Δ0) in only ${stats.svcHist[0] || 0}/${LIVE_ROLLS} rolls (need ≥ 90%, the brief's figure) — ${JSON.stringify(stats.svcHist)}`);
    if ((stats.wkndHist[0] || 0) < need) failures.push(`live: weekends 2 each (Δ0) in only ${stats.wkndHist[0] || 0}/${LIVE_ROLLS} rolls (need ≥ 90%) — ${JSON.stringify(stats.wkndHist)}`);
    if (sum(stats.strainHist, k => k <= 1) < need) failures.push(`live: partner strain ≤ 1 in only ${sum(stats.strainHist, k => k <= 1)}/${LIVE_ROLLS} rolls (need ≥ 90%) — ${JSON.stringify(stats.strainHist)}`);
    if (sum(stats.bendHist, k => k <= benchBend) < need) failures.push(`live: bends no worse than the benchmark's ${benchBend} in only ${sum(stats.bendHist, k => k <= benchBend)}/${LIVE_ROLLS} rolls (need ≥ 90%) — ${JSON.stringify(stats.bendHist)}`);
  }
  return { name: "live", failures, stats, rolls: LIVE_ROLLS, oracleCost: best.cost, oracleMs, benchBend, bench };
}
const live = runLive();

// G: RULE 1 two-sided (2026-10-12) — a week-0 service-week pool of exactly
//    two surgeons (the other five are blocked on that week's Saturday), where
//    X is off on that week's SUNDAY and Z is free all week. Nothing else
//    tells them apart:
//      GREEN (real generator): Z holds week 0's service week in EVERY roll.
//      RED (a generator whose service week is checked Mon–Sat only, the rule
//        before 2026-10-12): X holds it in at least one roll — the fixture
//        tempts the pick, and the Sunday rule is what stops it.
function runSundayControl() {
  const X = "s2", Z = "s3";
  const G_MONDAYS = buildMondays("2026-01-05", 6), G_KEYS = G_MONDAYS.map(fmt);
  const vac = { [X]: [["2026-01-11", "2026-01-11"]] }; // Sun of week 0
  for (const id of IDS) if (id !== X && id !== Z) vac[id] = [["2026-01-10", "2026-01-10"]]; // Sat of week 0
  const stripped = loadSundayStripped();
  const failures = [];
  let fired = 0;
  for (let roll = 0; roll < ROLLS; roll++) {
    seedRoll("sunday", roll);
    const g = generate(SURGEONS, G_MONDAYS, vac, new Set(), {}, {}, new Set(), null, [], null, vac, COUNTS_1YR);
    if (!g[G_KEYS[0]] || g[G_KEYS[0]].dayCall !== Z) failures.push(`sunday roll ${roll}: week 0's service week is ${g[G_KEYS[0]] && g[G_KEYS[0]].dayCall} — its surgeon must be free that Sunday, which leaves only ${Z}`);
    floorHits(g, G_KEYS, vac, vac).forEach(h => failures.push(`sunday roll ${roll}: FLOOR ${h}`));
    const r = stripped.generate(SURGEONS, G_MONDAYS, vac, new Set(), {}, {}, new Set(), null, [], null, vac, COUNTS_1YR);
    if (r[G_KEYS[0]] && r[G_KEYS[0]].dayCall === X) fired++;
    if (failures.length > 25) break;
  }
  if (fired === 0) failures.push(`sunday: the Mon–Sat-only generator NEVER gave ${X} week 0 in ${ROLLS} rolls — the fixture is vacuous, tighten it`);
  return { name: "sunday", failures, fired, rolls: ROLLS };
}
const sunday = runSundayControl();

// J: THE LAST TIERS (2026-10-12) — a clean 14-week period with two backup
//    weeks and the owner's preferences (DJA avoids Thu, MCC prefers Tue). The
//    search must never STOP before the 1st-call-only splits are as even as 12
//    regular weeks allow (soft ≤ 11: service weeks and weekends each Δ ≤ 1):
//    every roll that ends before its budget is there (exact). Within 60,000
//    schedules (BUDGET below, generate()'s budget until 2026-10-18 — the app
//    checks millions) it gets there in ≥ 90% of rolls (main CI 2026-10-13:
//    39/40), then polishes the preferences (avoided − preferred nights ≤ −4
//    in ≥ 90% of rolls; without the polish it is about 1 in 10).
function runSoft() {
  const PREFS = { s1: { avoidShift: "thu" }, s2: { preferShift: "tue" } }, BK = new Set([MONDAY_KEYS[3], MONDAY_KEYS[9]]);
  const ROLLS_J = 40, BUDGET = 60000, soft = {}, prefs = {}, failures = [];
  let early = 0, atSoft = 0;
  for (let r = 0; r < ROLLS_J; r++) {
    seedRoll("soft", r);
    const search = createScheduleSearch(SURGEONS, MONDAYS, {}, BK, {}, PREFS, new Set(), null, [], null, {}, COUNTS_1YR, {});
    search.run({ proposals: BUDGET });
    const st = search.status(), g = search.best();
    const t = listScheduleBends(g, { surgeons: SURGEONS, mondays: MONDAYS, vac: {}, vacationsOnly: {}, holAssignments: null, prevWeekSeed: null, preferences: PREFS }).tiers;
    soft[t.soft] = (soft[t.soft] || 0) + 1; prefs[t.prefs] = (prefs[t.prefs] || 0) + 1;
    if (t.soft <= 11) atSoft++;
    if (st.checked < BUDGET) {
      early++;
      if (t.soft > 11 && failures.length < 5) failures.push(`soft roll ${r}: the search STOPPED after ${st.checked} of ${BUDGET} schedules with the 1st-call splits at ${t.soft} (> 11 — it stopped before them)`);
    }
  }
  if (atSoft < Math.ceil(0.9 * ROLLS_J)) failures.push(`soft: the 1st-call splits reached ≤ 11 in only ${atSoft}/${ROLLS_J} rolls — ${JSON.stringify(soft)}`);
  if (early < Math.ceil(0.5 * ROLLS_J)) failures.push(`soft: only ${early}/${ROLLS_J} rolls ended before the budget — the stop rule is barely exercised; loosen the fixture`);
  const good = Object.entries(prefs).filter(([k]) => Number(k) <= -4).reduce((a, [, n]) => a + n, 0);
  if (good < Math.ceil(0.9 * ROLLS_J)) failures.push(`soft: preferences ≤ −4 in only ${good}/${ROLLS_J} rolls — ${JSON.stringify(prefs)} (the polish didn't run?)`);
  return { name: "soft", failures, soft, prefs, early, rolls: ROLLS_J };
}
const softJ = runSoft();

// H: AGREEMENT FUZZ (2026-10-12) — the live scenario's per-roll check compares
//    listScheduleBends with the test's own re-derivation only on GENERATED
//    schedules, which are clean (no hard pair, no time off, no empty slot).
//    Here the same comparison runs on FUZZ_N deliberately broken copies of a
//    live schedule — random swaps, hand-overs and emptied slots, with three
//    seeds (the fixture's, one with weeknights, none) — so every finding kind
//    is exercised: two overnights in a row, time off (incl. the Sunday), empty
//    slots, FAK's last resort, partner and FAK strain, bends. Both readings
//    must agree on every count, and every kind must actually occur (coverage),
//    or the fuzz proves nothing.
function runFuzz() {
  const L = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "generator-live-2026-11-16.json"), "utf8"));
  const P = Object.fromEntries(L.surgeons.map(s => [s.name, s.id])), keys = L.mondays, ids = L.surgeons.map(s => s.id);
  const LIVE_PINS = {
    "2026-11-23": { dayCall: P.MCC, thu: P.MCC, wed: P.RPC, wknd: P.RPC },
    "2026-12-21": { dayCall: P.FAK, thu: P.FAK, wknd: P.FAK },
    "2026-12-28": { dayCall: P.REH, thu: P.REH, wed: P.DJA, wknd: P.DJA },
  };
  const DESIGNED_RUNS = new Set(["2026-12-24", "2026-12-25", "2026-12-26"].map(d => d + "|" + P.FAK));
  const seeds = [L.prevWeekSeed, { ...L.prevWeekSeed, nights: { mon: P.FAK, tue: P.DJA, wed: P.RPC, thu: P.KJH } }, null,
    { ...L.prevWeekSeed, nights: { mon: P.FAK, tue: P.DJA, wed: P.RPC, thu: P.KJH }, holidayCoverage: { "2026-11-15": { surgeonId: P.ARW } }, dayCallOverrides: { "2026-11-14": P.KJH } }];
  seedRoll("fuzz", 0);
  const base = generate(L.surgeons, keys.map(parse), L.avail, new Set(L.backupMondays), L.priorCounts, L.prefs, new Set(L.fierceBackupMondays), L.holAssignments, [], L.prevWeekSeed, L.vacationsOnly, L.yearCounts, { proposals: 30000 });
  const SL = oracle.SLOTS;
  const get = (s, m, k) => k === "dayCall" ? s[m].dayCall : s[m].nights[k];
  const put = (s, m, k, v) => { if (k === "dayCall") s[m].dayCall = v; else s[m].nights[k] = v; };
  let seedR = 20261012; const R = () => { seedR = (seedR * 1103515245 + 12345) & 0x7fffffff; return seedR / 0x7fffffff; }; // fixed: reproducible
  const failures = [], cover = {};
  for (let it = 0; it < FUZZ_N; it++) {
    const s = JSON.parse(JSON.stringify(base));
    for (let j = 0, k = 1 + Math.floor(R() * 8); j < k; j++) {
      const m = keys[Math.floor(R() * keys.length)], sl = SL[Math.floor(R() * 6)], r = R();
      if (r < 0.45) { const m2 = keys[Math.floor(R() * keys.length)], s2 = SL[Math.floor(R() * 6)]; const a = get(s, m, sl), b = get(s, m2, s2); put(s, m, sl, b); put(s, m2, s2, a); }
      else if (r < 0.9) put(s, m, sl, ids[Math.floor(R() * ids.length)]);
      else put(s, m, sl, null);
    }
    const seed = seeds[it % seeds.length];
    const own = ruleFindings(s, keys, { seed, pins: LIVE_PINS, designedRuns: DESIGNED_RUNS, flexIds: [P.FAK] });
    const lst = listScheduleBends(s, { surgeons: L.surgeons, mondays: keys, vac: L.avail, vacationsOnly: L.vacationsOnly, holAssignments: L.holAssignments, prevWeekSeed: seed });
    const mine = { strain: own.partner, bend: own.bend, hard: own.hard.length, lastResort: own.lastResort.length, timeoff: floorHits(s, keys, L.avail, L.vacationsOnly).length, empty: keys.reduce((t, m) => t + SL.filter(x => !get(s, m, x)).length, 0) };
    const eng = { strain: lst.tiers.strain, bend: lst.cost, hard: lst.counts.hard, lastResort: lst.counts.lastRes, timeoff: lst.counts.timeoff, empty: lst.counts.empty };
    for (const k in eng) if (eng[k] > 0) cover[k] = (cover[k] || 0) + 1;
    if (own.flex > 0) cover.flex = (cover.flex || 0) + 1;
    const engStrain = {}; lst.items.filter(i => i.kind === "strain" || i.kind === "flexStrain").forEach(i => { const k = `${i.kind === "flexStrain" ? "flex" : "strain"}|${i.who}|${i.key}`; engStrain[k] = (engStrain[k] || 0) + i.units; });
    const so = (o) => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
    if (so(engStrain) !== so(own.strainBy) && failures.length < 10) failures.push(`fuzz #${it}: strain items list ${so(engStrain)} vs the test ${so(own.strainBy)}`);
    if (JSON.stringify(mine) !== JSON.stringify(eng) && failures.length < 10) failures.push(`fuzz #${it}: the test ${JSON.stringify(mine)} vs listScheduleBends ${JSON.stringify(eng)} — ${own.items.join(", ")} | ${own.hard.join(", ")}`);
  }
  ["strain", "bend", "hard", "lastResort", "timeoff", "empty", "flex"].forEach(k => { if (!cover[k]) failures.push(`fuzz: no schedule exercised '${k}' — the fuzz is vacuous for it`); });
  return { name: "fuzz", failures, cover };
}
const fuzz = runFuzz();

// I: FAK'S LAST RESORT (rule 2's exception, two-sided) — a week where every
//    surgeon but X is off on its Friday (no-call days, so the Thursday night
//    stays open): only X is free for the service week (Mon–Sun) and only X for
//    the weekend. With X = FAK the search must give FAK both — Fri → Sat → Sun,
//    the brief's last resort — and list it as such (no rule-2 item). With X a
//    partner, X must NOT take both — nobody else may ever take service week +
//    weekend — so one of the two stays EMPTY (either: both are one empty slot
//    on the floor) and is listed as empty, with no rule-2 or last-resort item.
function runLastResort() {
  const LR_MONDAYS = buildMondays("2026-01-05", 3), LR_KEYS = LR_MONDAYS.map(fmt), FRI = fmt(addD(LR_MONDAYS[1], 4));
  const failures = [];
  const ROLLS_I = 20;
  const one_ = (X, flexCase) => {
    const vac = {}; for (const id of IDS) if (id !== X) vac[id] = [[FRI, FRI]];
    const hist = {};
    for (let roll = 0; roll < ROLLS_I; roll++) {
      seedRoll(`lastResort ${flexCase ? "FAK" : "partner"}`, roll);
      const g = generate(SURGEONS, LR_MONDAYS, vac, new Set(), {}, {}, new Set(), null, [], null, {}, COUNTS_1YR);
      const wk = g[LR_KEYS[1]];
      const lst = listScheduleBends(g, { surgeons: SURGEONS, mondays: LR_MONDAYS, vac, vacationsOnly: {}, holAssignments: null, prevWeekSeed: null });
      const lr = lst.items.filter(i => i.kind === "lastResort"), hard = lst.items.filter(i => i.kind === "hard"), empty = lst.items.filter(i => i.kind === "empty");
      const k = flexCase ? (wk.dayCall === X && wk.nights.wknd === X && lr.length === 1 && hard.length === 0 && empty.length === 0)
                         : (((wk.dayCall === X && !wk.nights.wknd) || (!wk.dayCall && wk.nights.wknd === X)) && empty.length === 1 && (empty[0].slots[0] === "wknd" || empty[0].slots[0] === "dayCall") && lr.length === 0 && hard.length === 0);
      hist[k] = (hist[k] || 0) + 1;
      if (!k && failures.length < 10) failures.push(`lastResort ${flexCase ? "FAK" : "partner"} roll ${roll}: service ${wk.dayCall}, weekend ${wk.nights.wknd}; items ${JSON.stringify(lst.items.filter(i => i.kind !== "bend").map(i => i.kind + " " + i.text))}`);
    }
    return hist;
  };
  const FAKID = SURGEONS.find(s => (s.name || "").toUpperCase() === "FAK").id;
  const fak = one_(FAKID, true), partner = one_("s2", false);
  return { name: "lastResort", failures, fak, partner, rolls: ROLLS_I };
}
const lastResort = runLastResort();

// ─── P1 (2026-12): a ROSTER END — a roster entry's `end`, the last day that surgeon takes call ───
// Re-stated here, independently of generator.js:
//   - THE FLOOR: they hold nothing whose day runs past the end — a weeknight dated after it, or a service week or a
//     weekend whose Sunday is after it. The night that starts ON the end day stays theirs: the weekend whose Sunday
//     is the end is open to them (its overnight ends 07:00 the next morning), and the next Monday is not.
//   - THE SHARES: each one's share of a pool (service weeks, weekends, every slot) is the pool × their days on the
//     roster ÷ everyone's. On a clean 14-week period every count is within one slot of its share, in every roll, and
//     the search stops on a perfect schedule (no strain, no bend) as on a clean period without an end.
//   - THE NO-OP: an end on or after the period's last day changes nothing, roll for roll (the same seeds).
//   - THE RED CONTROL: the same fixture with the proration stripped (the old evenness rules over the same blocked
//     days — what a no-call stand-in gives) crams them: a service-week or weekend count a full slot over its share in
//     some roll. If it never does, the fixture is vacuous and the test fails.
// Ids and codes only (the repo is public). Three ends: a Sunday (6 weeks of 14), a Wednesday, before the period.
const GENERATE_BUDGET_P1 = 100000; // generate()'s own budget (generator.js GENERATE_PROPOSALS)
function runRosterEnd() {
  const failures = [], RE_ROLLS = 40, RED_ROLLS = 8;
  const KEYS = MONDAY_KEYS, DAYS = []; MONDAYS.forEach(m => { for (let k = 0; k < 7; k++) DAYS.push(fmt(addD(m, k))); });
  const withEnd = (id, end) => SURGEONS.map(s => s.id === id ? { ...s, end } : { ...s });
  const daysOn = (sur) => sur.map(s => s.end ? DAYS.filter(ds => ds <= s.end).length : DAYS.length);
  const countsOf = (sched) => { const c = {}; IDS.forEach(id => { c[id] = { svc: 0, wknd: 0, total: 0 }; });
    KEYS.forEach(m => { const wk = sched[m]; if (!wk) return;
      if (wk.dayCall) { c[wk.dayCall].svc++; c[wk.dayCall].total++; }
      if (wk.nights.wknd) { c[wk.nights.wknd].wknd++; c[wk.nights.wknd].total++; }
      WEEKNIGHTS.forEach(k => { if (wk.nights[k]) c[wk.nights[k]].total++; }); });
    return c; };
  const pastEnd = (sched, id, end) => { const out = [];
    KEYS.forEach(m => { const wk = sched[m], mon = parse(m), d = (i) => fmt(addD(mon, i));
      if (wk.dayCall === id && d(6) > end) out.push("service week " + m);
      if (wk.nights.wknd === id && d(6) > end) out.push("weekend " + m);
      WEEKNIGHTS.forEach((k, i) => { if (wk.nights[k] === id && d(i) > end) out.push(k + " night " + d(i)); }); });
    return out; };
  const stats = {};
  const one = (label, end, gen, rolls, judge) => {
    const sur = withEnd("s7", end), q = daysOn(sur), A = q.reduce((a, b) => a + b, 0);
    const share = (n, p) => n * q[p] / A;
    const st = { rolls, perfect: 0, maxDev: { svc: 0, wknd: 0, total: 0 }, over: 0, past: 0 };
    for (let roll = 0; roll < rolls; roll++) {
      seedRoll(`rosterEnd ${label}`, roll);
      const sched = gen.generate(sur, MONDAYS, {}, new Set(), {}, {}, new Set(), null, [], null, {}, COUNTS_1YR);
      const where = `rosterEnd ${label} roll ${roll}`;
      checkWeekComplete(sched, failures, where);
      const past = pastEnd(sched, "s7", end);
      st.past += past.length;
      past.forEach(x => failures.push(`${where}: s7 holds the ${x}, after their last call day ${end}`));
      const c = countsOf(sched);
      let ok = true;
      IDS.forEach((id, p) => { if (!q[p]) return;
        [["svc", KEYS.length], ["wknd", KEYS.length], ["total", 6 * KEYS.length]].forEach(([k, n]) => {
          const dev = c[id][k] - share(n, p);
          st.maxDev[k] = Math.max(st.maxDev[k], Math.abs(dev));
          if (k !== "total" && id === "s7" && dev >= 1) st.over++;
          if (Math.abs(dev) >= 1) ok = false; }); });
      const rf = ruleFindings(sched, KEYS, { seed: null, pins: {}, designedRuns: new Set(), flexIds: [SURGEONS.find(s => FLEX_CODES.includes(s.name)).id] });
      rf.hard.forEach(h => failures.push(`${where}: RULE 2 two overnights in a row — ${h}`));
      if (ok && !rf.partner && !rf.flex && !rf.ladder && !rf.lastResort.length) st.perfect++;
      if (judge === "green" && !ok) failures.push(`${where}: a count a full slot off its share — ${JSON.stringify(IDS.map((id, p) => [id, c[id].svc, c[id].wknd, c[id].total, +share(6 * KEYS.length, p).toFixed(2)]))}`);
    }
    stats[label] = st;
    return st;
  };
  const SUN = "2026-02-15", WED = "2026-02-18", BEFORE = "2025-12-31";
  for (const [label, end] of [["Sunday end", SUN], ["Wednesday end", WED], ["end before the period", BEFORE]]) {
    const st = one(label, end, app, RE_ROLLS, "green");
    if (st.perfect < RE_ROLLS) failures.push(`rosterEnd ${label}: ${RE_ROLLS - st.perfect}/${RE_ROLLS} rolls short of perfect (strain, a bend, or a count a slot off its share)`);
  }
  // the floor at the end itself, from listScheduleBends on hand-made weeks: the weekend whose Sunday is the end is
  // s7's to hold (no item), the Monday night after it is not (one "after their last call day" item, key rosterEnd)
  { const sur = withEnd("s7", SUN), base = generate(sur, MONDAYS, {}, new Set(), {}, {}, new Set(), null, [], null, {}, COUNTS_1YR);
    const wEnd = KEYS.indexOf("2026-02-09"), wNext = wEnd + 1;
    const own = JSON.parse(JSON.stringify(base));
    const other = IDS.find(id => id !== "s7" && ![own[KEYS[wEnd]].dayCall, ...Object.values(own[KEYS[wEnd]].nights)].includes(id)) || "s1";
    Object.keys(own[KEYS[wEnd]].nights).forEach(k => { if (own[KEYS[wEnd]].nights[k] === "s7") own[KEYS[wEnd]].nights[k] = other; });
    if (own[KEYS[wEnd]].dayCall === "s7") own[KEYS[wEnd]].dayCall = other;
    own[KEYS[wEnd]].nights.wknd = "s7";
    const l1 = listScheduleBends(own, { surgeons: sur, mondays: MONDAYS, vac: {}, vacationsOnly: {}, holAssignments: null, prevWeekSeed: null });
    const mine1 = l1.items.filter(i => i.kind === "timeoff" && i.who === "s7");
    const after = JSON.parse(JSON.stringify(own)); after[KEYS[wNext]].nights.mon = "s7";
    const l2 = listScheduleBends(after, { surgeons: sur, mondays: MONDAYS, vac: {}, vacationsOnly: {}, holAssignments: null, prevWeekSeed: null });
    const mine2 = l2.items.filter(i => i.kind === "timeoff" && i.who === "s7");
    if (mine1.length) failures.push(`rosterEnd: the weekend whose Sunday is the last call day was listed for s7 — ${JSON.stringify(mine1.map(i => i.text))}`);
    if (!(mine2.length === 1 && mine2[0].key === "rosterEnd" && /after their last call day, Sun 2\/15$/.test(mine2[0].text))) failures.push(`rosterEnd: the Monday night after the last call day was not listed once as "after their last call day" — ${JSON.stringify(mine2.map(i => [i.key, i.text]))}`);
    // the same with the map the app hands in (its buildGenAvailability already carries the end's range), and with no
    // vacationsOnly at all (it falls back to that map): the last weekend still open, the Monday still said as the end
    const APPVAC = { s7: [["2026-02-16", "9999-12-31"]] };
    const l3 = listScheduleBends(own, { surgeons: sur, mondays: MONDAYS, vac: APPVAC, vacationsOnly: null, holAssignments: null, prevWeekSeed: null }).items.filter(i => i.kind === "timeoff" && i.who === "s7");
    const l4 = listScheduleBends(after, { surgeons: sur, mondays: MONDAYS, vac: APPVAC, vacationsOnly: {}, holAssignments: null, prevWeekSeed: null }).items.filter(i => i.kind === "timeoff" && i.who === "s7");
    if (l3.length) failures.push(`rosterEnd (the app's map, no vacationsOnly): the last weekend was listed — ${JSON.stringify(l3.map(i => i.text))}`);
    if (!(l4.length === 1 && l4[0].key === "rosterEnd")) failures.push(`rosterEnd (the app's map): the Monday night after the end was not said as "after their last call day" — ${JSON.stringify(l4.map(i => [i.key, i.text]))}`);
    stats.floorAtEnd = { weekendOk: !mine1.length && !l3.length, mondayListed: mine2.length === 1 && mine2[0].key === "rosterEnd" && l4.length === 1 && l4[0].key === "rosterEnd" }; }
  // THE NO-OP: an end on the period's last day, or after it, gives the same schedules as no end at all, roll for roll
  { let same = 0;
    for (let roll = 0; roll < 12; roll++) {
      const run = (sur) => { seedRoll("rosterEnd no-op", roll); return JSON.stringify(generate(sur, MONDAYS, LIGHT_VACATIONS, new Set(), {}, {}, new Set(), null, [], null, LIGHT_VACATIONS, COUNTS_1YR)); };
      const a = run(SURGEONS), b = run(withEnd("s7", DAYS[DAYS.length - 1])), c = run(withEnd("s7", "2099-01-01"));
      if (a === b && a === c) same++; else failures.push(`rosterEnd no-op roll ${roll}: an end on or after the period's last day changed the schedule`);
    }
    stats.noop = same; }
  // THE SHARES, exactly: a Sunday end 6 weeks into 14 is 42 of the period's 98 days; s7's share of the 14 service weeks
  // is 0.93 (hundredths: 93), of the 84 slots 5.60; the smallest spreads the slots allow are 1.00 and 0.47 — and the
  // search STOPS on a perfect schedule there (it does not spend its whole budget)
  { const sur = withEnd("s7", SUN), S = createScheduleSearch(sur, MONDAYS, {}, new Set(), {}, {}, new Set(), null, [], null, {}, COUNTS_1YR, { random: () => 0.5 });
    const ev = S.rules.even, p7 = IDS.indexOf("s7");
    const exact = !!ev && ev.q[p7] === 42 && ev.q[0] === 98 && ev.svc.sh[p7] === 93 && ev.svc.sh[0] === 218 && ev.tot.sh[p7] === 560 && ev.tot.sh[0] === 1307 && ev.svc.min === 100 && ev.tot.min === 47;
    if (!exact) failures.push(`rosterEnd shares: not the exact numbers — ${JSON.stringify(ev && { q: Array.from(ev.q), svc: [Array.from(ev.svc.sh), ev.svc.min], tot: [Array.from(ev.tot.sh), ev.tot.min] })}`);
    seedRoll("rosterEnd stops", 0);
    const S2 = createScheduleSearch(sur, MONDAYS, {}, new Set(), {}, {}, new Set(), null, [], null, {}, COUNTS_1YR, { random: () => rand() });
    S2.run({ proposals: GENERATE_BUDGET_P1 });
    const st = S2.status();
    if (!(st.perfect && st.checked < GENERATE_BUDGET_P1)) failures.push(`rosterEnd: the search did not stop on a perfect schedule (perfect ${st.perfect}, ${st.checked} of ${GENERATE_BUDGET_P1} checked) — the targets off the shares are not reachable`);
    if (!ev || createScheduleSearch(SURGEONS, MONDAYS, {}, new Set(), {}, {}, new Set(), null, [], null, {}, COUNTS_1YR, {}).rules.even !== null) failures.push("rosterEnd: without an end in the period the shares must be null (the old rules)");
    stats.exact = exact; stats.stopped = st.perfect && st.checked < GENERATE_BUDGET_P1 ? st.checked : null; }
  // "N of M surgeons are off" counts those on the roster that day: s7, past the end, is not "off"
  { const sur = withEnd("s7", SUN), base = generate(sur, MONDAYS, {}, new Set(), {}, {}, new Set(), null, [], null, {}, COUNTS_1YR);
    const four = { s1: [["2026-03-04", "2026-03-05"]], s2: [["2026-03-04", "2026-03-05"]], s3: [["2026-03-04", "2026-03-05"]], s4: [["2026-03-04", "2026-03-05"]], s5: [["2026-03-05", "2026-03-05"]] };
    const cr = listScheduleBends(base, { surgeons: sur, mondays: MONDAYS, vac: four, vacationsOnly: four, holAssignments: null, prevWeekSeed: null }).items.filter(i => i.kind === "crowded");
    const d4 = cr.filter(i => i.date === "2026-03-04"), d5 = cr.filter(i => i.date === "2026-03-05");
    if (d4.length || !(d5.length === 1 && /: 5 of 6 surgeons are off/.test(d5[0].text))) failures.push(`rosterEnd crowded: 4 off on 3/4 must be quiet and 5 off on 3/5 "5 of 6" (s7 past the end is not off) — ${JSON.stringify(cr.map(i => i.text))}`);
    stats.crowded = !d4.length && d5.length === 1; }
  // THE DEAL (generateOnce, the search's starting points): its balancing passes stop at the share too — a late end
  // (12 of 14 weeks: share 10.50 of the 84 slots) is never dealt a total a full slot over it; with the passes back on
  // raw counts (stripped below) most deals give 12
  { const sur = withEnd("s7", "2026-03-29"), q = daysOn(sur), A = q.reduce((a, b) => a + b, 0), sh = 6 * KEYS.length * q[IDS.indexOf("s7")] / A;
    const deal = (G) => { let over = 0; for (let roll = 0; roll < 60; roll++) { seedRoll("rosterEnd deal", roll);
      const g = G.generateOnce(sur, MONDAYS, {}, new Set(), {}, {}, new Set(), null, [], null, {}, COUNTS_1YR); if (countsOf(g).s7.total - sh >= 1) over++; } return over; };
    const green = deal(app), redDeal = deal(loadStripped([[/const gq = rosterPeriodDays\(surgeons, gDays\);/, "const gq = null;"]], "pass-proration-stripped"));
    if (green) failures.push(`rosterEnd deal: ${green}/60 deals gave s7 a total a full slot over the share (${sh.toFixed(2)})`);
    if (!redDeal) failures.push("rosterEnd deal red control: with the passes on raw counts no deal went a full slot over the share — the fixture doesn't bite");
    // …and the deal keeps the last night theirs: with a Sunday end, the weekend whose Sunday it is goes to s7 in some
    // deals (never, when the end leaks into the deal's vacation map — its eve rule would block the night)
    let lastWk = 0; const surS = withEnd("s7", SUN);
    for (let roll = 0; roll < 60; roll++) { seedRoll("rosterEnd last weekend", roll); if (app.generateOnce(surS, MONDAYS, {}, new Set(), {}, {}, new Set(), null, [], null, {}, COUNTS_1YR)["2026-02-09"].nights.wknd === "s7") lastWk++; }
    if (!lastWk) failures.push("rosterEnd deal: in 60 deals s7 never got the weekend whose Sunday is the last call day — the deal blocks the last night");
    stats.deal = { green, red: redDeal, lastWk }; }
  // THE DATE MOVED (Faraz 2026-12-07 22:52, "We should make it so we can adjust the date if needed"): the end is roster
  // data the generator reads on every run — the same roster generated with an end, the end moved later, moved earlier,
  // and cleared (the key deleted): never a slot past the end in force; moved later, s7 is placed in the days it gave
  // back; cleared, the schedule is the one with no end at all, roll for roll
  { const LATER = "2026-03-08", EARLIER = "2026-02-01"; let gaveBack = 0, cleared = 0; const pastAt = [];
    for (let roll = 0; roll < 6; roll++) {
      const gen = (sur) => { seedRoll("rosterEnd date moved", roll); return generate(sur, MONDAYS, {}, new Set(), {}, {}, new Set(), null, [], null, {}, COUNTS_1YR); };
      const a = gen(withEnd("s7", SUN)), b = gen(withEnd("s7", LATER)), c = gen(withEnd("s7", EARLIER));
      const d = gen(withEnd("s7", SUN).map(s => { if (s.id !== "s7") return s; const o = { ...s }; delete o.end; return o; })), none = gen(SURGEONS);
      [[a, SUN], [b, LATER], [c, EARLIER]].forEach(([g, e]) => pastEnd(g, "s7", e).forEach(x => pastAt.push(`roll ${roll}, end ${e}: ${x}`)));
      if (pastEnd(b, "s7", SUN).length) gaveBack++;
      if (JSON.stringify(d) === JSON.stringify(none)) cleared++;
    }
    pastAt.forEach(x => failures.push(`rosterEnd date moved: s7 placed past the end in force — ${x}`));
    if (!gaveBack) failures.push("rosterEnd date moved later: s7 was never placed in the days it gave back (after the old end, up to the new one)");
    if (cleared !== 6) failures.push(`rosterEnd date cleared: ${6 - cleared}/6 rolls differ from the same roster with no end`);
    stats.dateMoved = { past: pastAt.length, gaveBack, cleared }; }
  // THE RED CONTROL: the proration stripped — the old evenness rules (and perfect targets) over the same blocked days
  const red = loadStripped([
    [/const rq = rosterPeriodDays\(surgeons, rosterDays\);/, "const rq = null;"],
    [/const gq = rosterPeriodDays\(surgeons, gDays\);/, "const gq = null;"],
  ], "proration-stripped");
  const r = one("red (proration stripped)", SUN, red, RED_ROLLS, "red");
  if (!(r.over > 0)) failures.push(`rosterEnd red control: with the proration stripped, s7 never held a full slot over their share in ${RED_ROLLS} rolls — the fixture doesn't bite`);
  if (r.past) failures.push(`rosterEnd red control: s7 held ${r.past} slot(s) past the end — the blocking itself must not depend on the proration`);
  return { name: "rosterEnd", failures, stats, rolls: RE_ROLLS, redRolls: RED_ROLLS };
}
const rosterEnd = runRosterEnd();

// ─── Report ───
for (const r of [clean, cleanProxy, light, squeeze]) {
  const s = r.stats;
  const gaps = Object.keys(s.gapHist).map(Number).sort((a, b) => a - b).map(g => `${g}:${s.gapHist[g]}`).join(" ");
  console.log(`${r.name.padEnd(9)} ${ROLLS} rolls — perfect ${ROLLS - (s.imperfect || 0)}/${ROLLS}; max spreads dc=${s.maxSpread.dc} wknd=${s.maxSpread.wknd} total=${s.maxSpread.total}; ` +
    `wknd→Tue (soft) ×${s.wkndThenTue}; time-off placements (floor) ×${s.floorHits}; two overnights in a row ×${s.hard}; ` +
    `strain ${JSON.stringify(s.strain)}; ladder bends ${JSON.stringify(s.ladder)}; SW gap histogram {${gaps || "no repeats"}}; spacing violations (gap<=${MIN_DC_GAP}) ×${s.spacingViolations}`);
}
console.log(`stress    ${ROLLS} rolls — spacing held every roll; floor-stripped control picked the gap-2 surgeon in ${stress.redFired}/${ROLLS} rolls`);
if (live.stats) {
  const s = live.stats;
  console.log(`live      ${live.rolls} rolls × ${LIVE_PROPOSALS.toLocaleString("en-US")} schedules (+ locks FAK Thu 2/11, DJA weekend 2/12–14) — time-off placements ×${s.timeOff}; empty slots ×${s.empty}; locks held ${s.locks}/${live.rolls}; eves RPC/FAK/DJA ${s.eves.join("/")}; Christmas week FAK ${s.xmas}/${live.rolls}; ARW svc 2/1 ×${s.sundayARW}, REH svc 1/25 ×${s.sundayREH}`);
  console.log(`          service-week spread ${JSON.stringify(s.svcHist)}; weekend spread ${JSON.stringify(s.wkndHist)}; partner strain ${JSON.stringify(s.strainHist)}; bend cost ${JSON.stringify(s.bendHist)} vs the benchmark's ${live.benchBend}; total spread ${JSON.stringify(s.totHist)}`);
  console.log(`          oracle's exact minimum ladder ${live.oracleCost} (${live.oracleMs} ms; lowest rolled ${s.ladderMin}); ${Math.round(s.ms / live.rolls)} ms/roll; ${Math.round(s.checked / live.rolls).toLocaleString("en-US")} schedules checked per roll, ${Math.round(s.starts / live.rolls)} fresh starts`);
  if (live.bench) console.log(`          benchmark (loaded through the PR 1 loader): bend cost ${live.bench.cost} = ladder ${live.bench.counts.ladder} + FAK strain; partner strain ${live.bench.tiers.strain}; items: ${live.bench.items.filter(i => i.kind !== "crowded").map(i => i.kind + " " + i.text.split(" (")[0]).join(" | ")}`);
}
console.log(`sunday    ${sunday.rolls} rolls — the Sunday-off surgeon never held the service week; the Mon–Sat-only control gave it to them in ${sunday.fired}/${sunday.rolls} rolls`);
console.log(`lastResort ${lastResort.rolls} + ${lastResort.rolls} rolls — FAK took service week + weekend as his listed last resort in ${lastResort.fak.true || 0}/${lastResort.rolls}; with a partner nobody took both (one stayed empty, listed) in ${lastResort.partner.true || 0}/${lastResort.rolls}`);
console.log(`soft      ${softJ.rolls} rolls (2 backup weeks + DJA avoids Thu, MCC prefers Tue) — ${softJ.early} ended before the budget; 1st-call splits ${JSON.stringify(softJ.soft)}; preferences (avoided − preferred) ${JSON.stringify(softJ.prefs)}`);
console.log(`fuzz      ${FUZZ_N} broken copies of a live schedule — listScheduleBends and the test agree on every count; schedules with each finding: ${JSON.stringify(fuzz.cover)}`);
console.log(`silvis    ${ROLLS} rolls — FAK off every overlapping slot (6 Silvis days: Mon/Tue/Wed/Sun/Fri/Sat); control without them put him on one in ${silvis.redFired}/${ROLLS} rolls; open neighbor legs given to him: ${silvis.given}`);
console.log(`          rule 2 across the two jobs (opts.silvisPrimary): no Davenport overnight next to a Silvis day in ${silvis.cleanWith}/${ROLLS} rolls (${silvis.adjWith} in all; without it ${silvis.adjWithout}); service week after the Silvis Sunday still his ×${silvis.dayMonWith}`);
console.log(`cover     ${cover.rolls} rolls — FAK off every slot a Silvis day cover's hours overlap (6 covers: Mon evening / Tue / Thu to 7p / Fri / Sat / Sun morning); control without them put him on one in ${cover.redFired}/${cover.rolls} rolls; open legs given to him: ${cover.given}`);
{ const s = rosterEnd.stats, f = (x) => `perfect ${x.perfect}/${x.rolls}, past the end ×${x.past}, max |count − share| svc ${x.maxDev.svc.toFixed(2)} wknd ${x.maxDev.wknd.toFixed(2)} total ${x.maxDev.total.toFixed(2)}`;
  console.log(`rosterEnd s7's last call day (P1): Sunday end — ${f(s["Sunday end"])}; Wednesday end — ${f(s["Wednesday end"])}; end before the period — ${f(s["end before the period"])}`);
  console.log(`          the weekend whose Sunday is the end open to s7 ${s.floorAtEnd.weekendOk}, the Monday night after it listed ${s.floorAtEnd.mondayListed}; an end on / after the last day changes nothing in ${s.noop}/12 rolls; proration-stripped control: s7 a full service week or weekend over the share in ${s["red (proration stripped)"].over} slot-counts of ${rosterEnd.redRolls} rolls`);
  console.log(`          shares exact ${s.exact}; the search stopped on a perfect schedule after ${s.stopped} checked; crowded days count the roster only ${s.crowded}; the deal over the share in ${s.deal.green}/60 deals (passes on raw counts: ${s.deal.red}/60); the last weekend dealt to s7 in ${s.deal.lastWk}/60`);
  console.log(`          the date moved (later / earlier / cleared): past the end in force ×${s.dateMoved.past}; moved later, placed in the days given back in ${s.dateMoved.gaveBack}/6 rolls; cleared = no end in ${s.dateMoved.cleared}/6`); }

const failures = [...clean.failures, ...cleanProxy.failures, ...light.failures, ...squeeze.failures, ...stress.failures, ...silvis.failures, ...cover.failures, ...live.failures, ...sunday.failures, ...fuzz.failures, ...lastResort.failures, ...softJ.failures, ...rosterEnd.failures];
if (failures.length) {
  console.error(`\nFAIL — ${failures.length} violation(s) at seed ${RUN_SEED} (replay: REGRESSION_SEED=${RUN_SEED} node test/generator-regression.js):`);
  failures.slice(0, 25).forEach(f => console.error("  • " + f));
  if (failures.length > 25) console.error(`  … and ${failures.length - 25} more`);
  process.exit(1);
}
console.log("PASS — Δ0 fairness and no strain or bend on clean periods; the floor (time off, the service week's Sunday) and no two overnights in a row in every roll of every scenario; the live period at the brief's distributions and no worse than the benchmark.");
process.exit(0);
