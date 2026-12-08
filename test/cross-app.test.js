'use strict';
// test/cross-app.test.js: the cross-app contract, Davenport's side (2026-12-06; rank 1 of the cross-app shortlist
// that SIL, SEC and DAV agreed in the coordination folder on Faraz's ask: "find best options for changes without
// affecting the functionality of each app").
//
//   node test/cross-app.test.js      plain Node, no network, no framework; exit 1 on any failure
//
// It lives outside build.yml's path filter on purpose: a change here never rebuilds or redeploys the app.
//
// ─── THE CONTRACT ────────────────────────────────────────────────────────────────────────────────────────────────
// The two apps are joined by the roster CODE (FAK), never by an id: the ids are each app's own (s1..s7 here).
// Neither app frames the other (both live on https://fkhan628.github.io, so a same-origin frame breaks out).
//
// WHAT THE SILVIS APP READS FROM THIS APP: read-only, with this project's public anon key. This app must keep
// producing every item below. The Silvis repo holds the five readers:
//   east-feed.js (fetchEastWeeks, the browser) and edge-functions/east-feed-refresh (eastFetchWeeks), all three reads;
//   edge-functions/calendar-sync (resolveEastId) and edge-functions/office-notifications (its East-id resolve),
//   call_schedule_data only, to turn a roster code into this app's id;
//   scripts/east-forecast.js (hand-run, the east_forecast rows; SIL 1212): all three reads, wider, AND this app's code.
//   1. schedule_weeks: select=week_monday,data. In data:
//        dayCall (a roster id), dayCallOverrides {"YYYY-MM-DD": roster id} (absent when none),
//        nights.{mon,tue,wed,thu,wknd} (roster ids), holidayCoverage["YYYY-MM-DD"].surgeonId (and .name, for wording),
//        isBackup and isFierceBackup (booleans), and handoffs {"YYYY-MM-DD": {to, from, at}} (a Sunday handed off at
//        a whole hour: to/from roster ids, at "HH:00" with the hour 8-23; written by hand in SQL, never by this app,
//        which reads it with helpers.js handoffOn and must keep it through every save). The East feed caches each
//        week's data whole (east_feed); Silvis's call-totals.js, the verbatim port of this app's counter, reads
//        handoffs and holidayCoverage back from that cache (SIL 1231).
//   2. call_schedule_data id=main, select=data (east-forecast: data,updated_at). In data:
//        surgeons[] {id, name}: name IS the code (Silvis matches it case-insensitively); since P1 (2026-12) an entry
//        may also carry `end`, that surgeon's last call day ("YYYY-MM-DD") — additive: {id, name} keep their meaning,
//        and generate() honours `end` itself (generator.js "ROSTER END"), so east-forecast's call gets it unasked
//        whenever the roster it passes carries it;
//        backupMondays and fierceBackup: arrays of "YYYY-MM-DD" Mondays;
//        east-forecast also: priorCounts, year1Counts, numWeeks, startMondayOverride, holidayAssignments, pendingLocks.
//   3. time_off: select=person_id,kind,start_date,end_date with kind=eq.vacation
//        (east-forecast: select=id,person_id,kind,start_date,end_date, every kind).
//   4. CODE (east-forecast only): it loads this repo's helpers.js, config.js and generator.js, in that order, into a vm
//        from a reference clone, and takes generate, getHolidays, fmt, parse, addD, monOf, getMondays, INIT_SURGEONS,
//        COUNTS_1YR and COUNTS_MULTIYEAR. It calls generate with the first twelve arguments in this order: surgeons,
//        mondays, vac, backupMondays, priorCounts, preferences, fierceBackupMondays, holAssignments, locks,
//        prevWeekSeed, vacationsOnly, yearCounts. A rename or a reorder there breaks the forecast (XA9).
// That those three tables stay anon-readable is checked LIVE by SEC's audit (the cross-app read lines, S2).
// The Silvis repo pins its side: what it reads here, and what it must keep giving this app.
//
// WHAT THIS APP READS FROM SILVIS: only the server's silvis-feed function, in the PRIVATE server repo. Its
// tools/cross-app-reads.js pins those reads: call_schedule_data id=main data.roster[] {id, code} (Silvis's own shape)
// and schedule_days (day, primary_id, backup_id, day_cover_id, day_cover_start, day_cover_end), with an exact count.
// This client never calls the Silvis project: XA7 below.
//
// Every pin is checked twice: on this tree, where it must hold, and on a planted mutant of the source it reads, where
// it must FAIL (XA8). So a pin that stops binding is caught too.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const J = JSON.stringify;

let checks = 0;
const failures = [];
function check(name, ok, detail) {
  checks++;
  if (ok) console.log('ok   ' + name);
  else { failures.push(name); console.log('FAIL ' + name + (detail ? '\n     ' + String(detail).slice(0, 600) : '')); }
}

const SILVIS_REF = 'bzhsroegtagqhutbnsrp';          // the Silvis Supabase project
const DAV_REF = 'xqongyahdnkozqunpwmu';             // this app's
const CLIENT_FILES = ['index-source.html', 'config.js', 'helpers.js', 'generator.js', 'app-styles.js', 'silvis-feed.js',
  'build.js', 'OneSignalSDKWorker.js', 'manifest.json', 'setup-guide.html'];
const NIGHT_KEYS = ['mon', 'tue', 'wed', 'thu', 'wknd'];

function sources() {
  const s = {};
  CLIENT_FILES.forEach(f => { s[f] = read(f); });
  return s;
}

// Load helpers.js + config.js + generator.js as browser globals (the regression harness's way), from given texts.
function loadModules(src) {
  const sb = {
    console: { log() {}, warn() {}, error() {}, info() {} },
    window: {}, document: undefined,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    fetch: () => { throw new Error('fetch called: the contract checks are offline'); },
    navigator: { userAgent: 'node-test' }, setTimeout, clearTimeout,
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(src['helpers.js'], sb, { filename: 'helpers.js' });
  vm.runInContext(src['config.js'], sb, { filename: 'config.js' });
  vm.runInContext(src['generator.js'], sb, { filename: 'generator.js' });
  return vm.runInContext('({ generateOnce, shapeScheduleWeeks, INIT_SURGEONS, fmt, addD, parse })', sb);
}

// Cut a block out of a source by its first line and its end marker (both must be found once).
function cut(text, startAnchor, endAnchor) {
  const a = text.indexOf(startAnchor);
  if (a < 0 || text.indexOf(startAnchor, a + 1) >= 0) return null;
  const b = text.indexOf(endAnchor, a);
  if (b < 0) return null;
  return text.slice(a, b + endAnchor.length);
}

// ── XA1 the blob: call_schedule_data main keeps surgeons, backupMondays and fierceBackup ──
function pinBlob(src) {
  const IS = src['index-source.html'];
  const block = cut(IS, '  const buildStateBundle = (overrides = {}) => ({', '\n  });');
  if (!block) return { ok: false, why: 'buildStateBundle not found once' };
  const S = [{ id: 's1', name: 'DJA' }];
  const ctx = vm.createContext({
    surgeons: S, apps: [], vacations: {}, noCallDays: {}, backupMondaySet: new Set(['2026-01-05']),
    fierceBackupSet: new Set(['2026-01-12']), schedule: {}, priorCounts: {}, year1Counts: {}, startMonth: 0, startYear: 2026,
    numWeeks: 1, holidayAssignments: {}, startMondayOverride: null, pendingLocks: [], silvisRule: {}, dismissedWarnings: {},
  });
  let b;
  const fn = block.trim().replace(/^const buildStateBundle = /, '').replace(/;$/, '');
  try { b = vm.runInContext('(' + fn + ')()', ctx); } catch (e) { return { ok: false, why: 'buildStateBundle threw: ' + e }; }
  const keysOk = b && b.surgeons === S && J(b.backupMondays) === J(['2026-01-05']) && J(b.fierceBackup) === J(['2026-01-12']);
  // east-forecast's wider read of the blob (SIL 1212): these keys must stay in it too
  const FORECAST_KEYS = ['priorCounts', 'year1Counts', 'numWeeks', 'startMondayOverride', 'holidayAssignments', 'pendingLocks'];
  const forecastOk = !!b && FORECAST_KEYS.every(k => Object.prototype.hasOwnProperty.call(b, k));
  // Every blob write drops only the schedule (its own table), and the retired vacation / no-call mirrors.
  const dropped = [...IS.matchAll(/delete blobData\.([A-Za-z_]+)/g)].map(m => m[1]);
  const allowed = new Set(['schedule', 'vacations', 'noCallDays']);
  const dropsOk = dropped.length >= 3 && dropped.every(k => allowed.has(k));
  // the four blob writes, each stamping updated_at (east-forecast reads it)
  const writes = (IS.match(/from\("call_schedule_data"\)\.upsert\(\{ id: "main", data(: blobData)?, updated_at: ts \}/g) || []).length;
  return { ok: !!(keysOk && forecastOk && dropsOk && writes >= 4), why: J({ keysOk, forecastOk, dropped, writes }) };
}

// ── XA2 the roster: entries are {id, name}, the name being the code; FAK is the code both apps join on ──
function pinRoster(src) {
  const IS = src['index-source.html'];
  let mods;
  try { mods = loadModules(src); } catch (e) { return { ok: false, why: 'modules did not load: ' + e }; }
  const R = mods.INIT_SURGEONS;
  const shapeOk = Array.isArray(R) && R.length > 0 && R.every(s => s && typeof s.id === 'string' && /^s\d+$/.test(s.id)
    && typeof s.name === 'string' && /^[A-Z]{2,4}$/.test(s.name));
  const unique = Array.isArray(R) && new Set(R.map(s => s.id)).size === R.length && new Set(R.map(s => s.name)).size === R.length;
  const fak = Array.isArray(R) && R.some(s => s.name === 'FAK');
  const editorOk = IS.includes('setSurgeons(p => [...p, { id, name: "NEW" }]);')
    && IS.includes('const rename = (id,name) => setSurgeons(p=>p.map(s=>s.id===id?{...s,name}:s));');
  const ruleOk = /const SF_RULE_DEFAULT = \{ enabled: true, code: "FAK" \};/.test(src['silvis-feed.js']);
  return { ok: !!(shapeOk && unique && fak && editorOk && ruleOk), why: J({ shapeOk, unique, fak, editorOk, ruleOk }) };
}

// ── XA3 the weeks the REAL generator stores, and the holiday coverage it stamps ──
function pinWeeks(src) {
  let m;
  try { m = loadModules(src); } catch (e) { return { ok: false, why: 'modules did not load: ' + e }; }
  const ids = m.INIT_SURGEONS.map(s => s.id);
  const mondays = [0, 7, 14].map(n => m.addD(m.parse('2026-01-05'), n));
  const keys = mondays.map(d => m.fmt(d));
  const back = new Set([keys[1]]), fierce = new Set([keys[2]]);
  let sched;
  try { sched = m.generateOnce(m.INIT_SURGEONS, mondays, {}, back, {}, {}, fierce, null, [], null, {}, {}); } catch (e) { return { ok: false, why: 'generateOnce threw: ' + e }; }
  const bad = [];
  keys.forEach(k => {
    const w = sched && sched[k];
    if (!w) { bad.push(k + ': no week'); return; }
    if (!(w.dayCall === null || ids.includes(w.dayCall))) bad.push(k + ': dayCall ' + J(w.dayCall));
    if (!w.nights || J(Object.keys(w.nights).sort()) !== J(NIGHT_KEYS.slice().sort())) bad.push(k + ': nights keys ' + J(w.nights && Object.keys(w.nights)));
    else NIGHT_KEYS.forEach(n => { if (!(w.nights[n] === null || ids.includes(w.nights[n]))) bad.push(k + ': nights.' + n); });
    if (w.isBackup !== back.has(k)) bad.push(k + ': isBackup ' + J(w.isBackup));
    if (w.isFierceBackup !== fierce.has(k)) bad.push(k + ': isFierceBackup ' + J(w.isFierceBackup));
    if (!('holidayCoverage' in w)) bad.push(k + ': no holidayCoverage key');
  });
  // holidayCoverage[date].surgeonId, from a real holiday card (the 2026 live fixture's Memorial Day: the 24h on Mon 5/25)
  const hol = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/holiday-assignments-2026-live.json'), 'utf8'));
  let shaped;
  try { shaped = m.shapeScheduleWeeks({ '2026-05-25': { dayCall: 's3', nights: {} } }, m.INIT_SURGEONS, new Set(), new Set(), hol); } catch (e) { return { ok: false, why: 'shapeScheduleWeeks threw: ' + e }; }
  const sw = shaped && shaped['2026-05-25'];
  const hc = sw && sw.holidayCoverage;
  const holOk = !!(hc && hc['2026-05-25'] && ids.includes(hc['2026-05-25'].surgeonId) && typeof hc['2026-05-25'].name === 'string' && hc['2026-05-25'].name);
  if (!holOk) bad.push('holidayCoverage[2026-05-25].surgeonId ' + J(hc));
  // the shaper (the JSON loader's path) stores the same week: the five nights, the two flags
  if (!sw || !sw.nights || J(Object.keys(sw.nights).sort()) !== J(NIGHT_KEYS.slice().sort())) bad.push('shapeScheduleWeeks nights keys ' + J(sw && sw.nights && Object.keys(sw.nights)));
  if (!sw || sw.isBackup !== false || sw.isFierceBackup !== false) bad.push('shapeScheduleWeeks flags ' + J(sw && [sw.isBackup, sw.isFierceBackup]));
  return { ok: bad.length === 0, why: J(bad) };
}

// ── XA4 dayCallOverrides {date: id} and a new week's backup flags, from the REAL week-editor merge ──
function pinOverrides(src) {
  const IS = src['index-source.html'];
  const block = cut(IS, 'function mergeEditorEdits(openCopy, draft, latest, openEpoch, adoptEpochOfWeek, opts) {', '\n  return { ok: true, week: wk, creating, appEdits };\n}');
  if (!block) return { ok: false, why: 'mergeEditorEdits not found once' };
  let merge;
  try { merge = vm.runInContext('(' + block + ')', vm.createContext({})); } catch (e) { return { ok: false, why: 'mergeEditorEdits did not compile: ' + e }; }
  const nights = { mon: 's2', tue: 's3', wed: 's4', thu: 's5', wknd: 's7' };
  const was = { dayCall: 's1', nights, isBackup: false, isFierceBackup: false };
  const r1 = merge({ week: was, apps: {} }, { dayCall: 's1', nights, dayCallOverrides: { '2026-01-07': 's6' }, apps: {} }, was, 0, 0, { surgeonIds: ['s1', 's2', 's3', 's4', 's5', 's6', 's7'] });
  const ovOk = !!(r1 && r1.ok && r1.week.dayCallOverrides && r1.week.dayCallOverrides['2026-01-07'] === 's6'
    && J(Object.keys(r1.week.nights).sort()) === J(NIGHT_KEYS.slice().sort()));
  const r2 = merge({ week: null, apps: {} }, { dayCall: 's2', nights: {}, dayCallOverrides: {}, apps: {} }, undefined, 0, 0, { surgeonIds: ['s1', 's2'], flags: { isBackup: true, isFierceBackup: false } });
  const newOk = !!(r2 && r2.ok && r2.creating && r2.week.isBackup === true && r2.week.isFierceBackup === false && !('dayCallOverrides' in r2.week));
  return { ok: ovOk && newOk, why: J({ ovOk, newOk, r1: r1 && r1.week, r2: r2 && r2.week }) };
}

// ── XA5 the week rows: table schedule_weeks, columns week_monday + data ──
function pinWeekRows(src) {
  const IS = src['index-source.html'];
  const table = IS.includes('const base = () => d.url + "/rest/v1/schedule_weeks";');
  const post = IS.includes('body: JSON.stringify({ week_monday: k, data: target, version: 1,');
  const patch = IS.includes('body: JSON.stringify({ data: target, version:') && IS.includes('body: JSON.stringify({ data: target[k],');
  const readCols = IS.includes('?week_monday=eq.${k}&select=week_monday,data,version,updated_at');
  return { ok: table && post && patch && readCols, why: J({ table, post, patch, readCols }) };
}

// ── XA6 time_off: person_id, kind ("vacation" | "nocall"), start_date, end_date ──
function pinTimeOff(src) {
  const IS = src['index-source.html'];
  const insert = IS.includes('db.insert("time_off", {\n        person_id: personId, kind, start_date: start, end_date: end,');
  const kinds = IS.includes('const setterFor = (kind) => kind === "nocall" ? setNoCallDays : setVacations;')
    && IS.includes('if (!kind || kind === "vacation") setVacations({});');
  const readCols = IS.includes('db.query("time_off", { select: "id,person_id,kind,start_date,end_date" })');
  return { ok: insert && kinds && readCols, why: J({ insert, kinds, readCols }) };
}

// ── XA7 this client never calls the Silvis project; its only Supabase host is its own ──
function pinNoSilvis(src) {
  const hits = CLIENT_FILES.filter(f => src[f].includes(SILVIS_REF));
  const hosts = [...new Set((src['build.js'].match(/[a-z0-9]{20}\.supabase\.co/g) || []))];
  const ownOnly = hosts.length === 1 && hosts[0] === DAV_REF + '.supabase.co';
  return { ok: hits.length === 0 && ownOnly, why: J({ hits, hosts }) };
}

// ── XA9 the code east-forecast runs: the names it takes after loading helpers.js, config.js, generator.js, and generate's
//        first twelve parameters in their order (it passes them positionally) ──
const FORECAST_NAMES = ['generate', 'getHolidays', 'fmt', 'parse', 'addD', 'monOf', 'getMondays'];
const GENERATE_PARAMS = ['surgeons', 'mondays', 'vac', 'backupMondays', 'priorCounts', 'preferences', 'fierceBackupMondays',
  'holAssignments', 'locks', 'prevWeekSeed', 'vacationsOnly', 'yearCounts'];
function pinCode(src) {
  const sb = {
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, window: {}, document: undefined,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    fetch: () => { throw new Error('fetch called'); }, navigator: { userAgent: 'node-test' }, setTimeout, clearTimeout,
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  let app;
  try {
    ['helpers.js', 'config.js', 'generator.js'].forEach(f => vm.runInContext(src[f], sb, { filename: f }));
    app = vm.runInContext('({ generate, getHolidays, fmt, parse, addD, monOf, getMondays, INIT_SURGEONS, COUNTS_1YR, COUNTS_MULTIYEAR })', sb);
  } catch (e) { return { ok: false, why: 'east-forecast\'s load would fail: ' + String(e).slice(0, 200) }; }
  const fns = FORECAST_NAMES.filter(n => typeof app[n] !== 'function');
  const data = Array.isArray(app.INIT_SURGEONS) && !!app.COUNTS_1YR && typeof app.COUNTS_1YR === 'object'
    && !!app.COUNTS_MULTIYEAR && typeof app.COUNTS_MULTIYEAR === 'object';
  const m = /\nfunction generate\(([^)]*)\)/.exec(src['generator.js']);
  const params = m ? m[1].split(',').map(s => s.trim()) : [];
  const orderOk = J(params.slice(0, 12)) === J(GENERATE_PARAMS);
  return { ok: fns.length === 0 && data && orderOk, why: J({ notFunctions: fns, data, params: params.slice(0, 12) }) };
}

// ── XA10 handoffs: the shape both counters read (helpers.js handoffOn, ported verbatim to Silvis's call-totals.js), as
//         stored live, and kept through the REAL week-editor merge ──
function pinHandoffs(src) {
  const sb = { console: { log() {}, warn() {}, error() {} }, window: {}, document: undefined };
  sb.globalThis = sb;
  vm.createContext(sb);
  let handoffOn;
  try { vm.runInContext(src['helpers.js'], sb, { filename: 'helpers.js' }); handoffOn = vm.runInContext('handoffOn', sb); }
  catch (e) { return { ok: false, why: 'helpers.js / handoffOn: ' + String(e).slice(0, 160) }; }
  const D = '2026-11-08';
  const live = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/billing-live-weeks-2026-12-04.json'), 'utf8'));
  const stored = [];
  JSON.stringify(live, (k, v) => { if (k === 'handoffs' && v && typeof v === 'object') stored.push(v); return v; });
  const rec = stored.length ? stored[0][D] : null;
  const got = rec ? handoffOn({ handoffs: { [D]: rec } }, D) : null;
  const liveOk = !!(rec && J(Object.keys(rec).sort()) === J(['at', 'from', 'to']) && got && got.to === rec.to && got.from === rec.from
    && got.at === rec.at && got.hour === Number(rec.at.slice(0, 2)));
  const one = (h) => handoffOn({ handoffs: { [D]: h } }, D);
  const shapeOk = J(one({ to: 's1', from: 's4', at: '12:00' })) === J({ to: 's1', from: 's4', at: '12:00', hour: 12 })
    && one({ to: 's1', at: '07:00' }) === null && one({ to: 's1', at: '24:00' }) === null && one({ to: 's1', at: 12 }) === null
    && one({ from: 's4', at: '12:00' }) === null && J(one({ to: 's1', at: '23:00' })) === J({ to: 's1', from: null, at: '23:00', hour: 23 });
  // an editor save of the week (a night changed) keeps its handoffs
  const block = cut(src['index-source.html'], 'function mergeEditorEdits(openCopy, draft, latest, openEpoch, adoptEpochOfWeek, opts) {', '\n  return { ok: true, week: wk, creating, appEdits };\n}');
  let keptOk = false;
  if (block) {
    try {
      const merge = vm.runInContext('(' + block + ')', vm.createContext({}));
      const nights = { mon: 's2', tue: 's3', wed: 's4', thu: 's5', wknd: 's4' };
      const ho = { [D]: { from: 's4', to: 's1', at: '17:00' } };
      const was = { dayCall: 's1', nights, handoffs: ho };
      const r = merge({ week: was, apps: {} }, { dayCall: 's1', nights: Object.assign({}, nights, { mon: 's7' }), apps: {} }, was, 0, 0, { surgeonIds: ['s1', 's2', 's3', 's4', 's5', 's7'] });
      keptOk = !!(r && r.ok && J(r.week.handoffs) === J(ho) && r.week.nights.mon === 's7');
    } catch (e) { keptOk = false; }
  }
  return { ok: liveOk && shapeOk && keptOk, why: J({ liveOk, shapeOk, keptOk, rec }) };
}

// ── XA11 the counter Silvis copied: six helpers.js functions are carried VERBATIM by the Silvis app's call-totals.js
//         (ported from this repo's 686ffe9 on 2026-12-05, with this app's NIGHT_KEYS value). The Silvis test pins its copy
//         byte for byte, but it reads THIS repo only when a clone sits beside it, so a change made here would reach no
//         Silvis gate. Each function's own source (Function.prototype.toString, LF) must still hash to its 686ffe9
//         digest. Any byte counts, comments included, because the copy is verbatim. A change here is a re-port of
//         call-totals.js, agreed with the Silvis side first; move these digests in the same change. ──
const PORTED_AT = '686ffe9';
const PORTED = {
  weekBillingUnits: 'c77409568c0f816bf0e8c37c514bc2b36ba1561143d5e493f99485301b0e5da9',
  weekBillingDetail: 'aded8fa7f41ef1103e8b997cdc1cd66e4796cca03d2a82943963f3576e454d22',
  callTotalPeriods: 'e1180e7dabdede899ff62715f2a22e9760af8d8a9856ebc582dd39156981aa12',
  callTotalsFor: '67a58ddba2d28bc09c63ce7bd5cb0ae8b0856dd8a114497d7c712c49f5cc5a44',
  handoffOn: 'e689062300e9934bea3487f3a6c3d92da50fc248baec60c073a50deeed8344a7',
  weekHolders: '778c52c5895e1547d964d88fff565a4e3310957970cadc0ea7856e7f1a97968c',
};
const PORTED_NIGHT_KEYS = ['mon', 'tue', 'wed', 'thu'];
// The copied block also calls three date helpers it does not carry: each app supplies its own fmt, parse and addD
// (helpers.js 4-6 here). They are never re-ported, but they must keep meaning the same in both apps (SIL 1624): a change
// here is a prompt to look at Silvis's own three, and these digests move with that look.
const PORTED_HELPERS = {
  fmt: '7587911297466947996895e39ace65b95c8b3d48dd782c3e7c3fe5ccde26449f',
  parse: 'cda83e317f3def71daa6de7569af9d36f08f7ee730b83995cb0c6587d085a9de',
  addD: 'ddc3137ff388443be8da8d61522b014c22ce003cabce3de083409aa189081da4',
};
function pinPortedCounter(src) {
  const crypto = require('crypto');
  const sb = { console: { log() {}, warn() {}, error() {}, info() {} }, window: {}, document: undefined };
  sb.globalThis = sb;
  vm.createContext(sb);
  try {
    vm.runInContext(src['helpers.js'], sb, { filename: 'helpers.js' });
    vm.runInContext(src['config.js'], sb, { filename: 'config.js' });
  } catch (e) { return { ok: false, why: 'helpers.js + config.js would not load: ' + String(e).slice(0, 160) }; }
  const digestMoved = (table) => Object.keys(table).filter((n) => {
    const fn = vm.runInContext(`typeof ${n} === 'function' ? ${n} : null`, sb);
    const got = fn ? crypto.createHash('sha256').update(fn.toString().replace(/\r\n/g, '\n')).digest('hex') : 'missing';
    return got !== table[n];
  });
  const moved = digestMoved(PORTED);
  const helpersMoved = digestMoved(PORTED_HELPERS);
  const nk = vm.runInContext("typeof NIGHT_KEYS !== 'undefined' ? NIGHT_KEYS : null", sb);
  const nkOk = J(nk) === J(PORTED_NIGHT_KEYS);
  const why = [];
  if (moved.length || !nkOk) why.push(`changed since ${PORTED_AT}: ${J(moved)}${nkOk ? '' : ' and NIGHT_KEYS ' + J(nk)}. That is a re-port of Silvis's call-totals.js: agree it with the Silvis side first, then move these digests`);
  if (helpersMoved.length) why.push(`the date helpers ${J(helpersMoved)} changed: Silvis's call-totals.js calls its OWN copies, so check they still mean the same (no re-port unless the meaning changed), then move these digests`);
  return { ok: why.length === 0, why: why.join(' | ') };
}

const PINS = [
  ['XA1 the blob (call_schedule_data main): the REAL buildStateBundle carries surgeons, backupMondays, fierceBackup and east-forecast\'s keys (priorCounts, year1Counts, numWeeks, startMondayOverride, holidayAssignments, pendingLocks); every blob write stamps updated_at and drops only schedule, vacations and noCallDays', pinBlob],
  ['XA2 the roster: entries are {id, name} with name the 2-4 letter code (FAK among them), the editor adds and renames that shape, and the Silvis rule watches the code FAK', pinRoster],
  ['XA3 the weeks the REAL generator stores: dayCall, the five nights, isBackup / isFierceBackup from the Monday sets, and holidayCoverage[date].surgeonId and .name from a real holiday card', pinWeeks],
  ['XA4 the REAL week-editor merge: an override lands as dayCallOverrides {date: id}, and a week the save creates takes its isBackup / isFierceBackup flags', pinOverrides],
  ['XA5 the week rows: schedule_weeks, written with week_monday + data (POST) and data (PATCH, keepalive), read with week_monday,data', pinWeekRows],
  ['XA6 time_off: inserted with person_id, kind, start_date, end_date; kind is "vacation" or "nocall"; read with those columns', pinTimeOff],
  ['XA7 this client never calls the Silvis project: its ref is in no client file, and the only Supabase host in build.js is this project\'s', pinNoSilvis],
  ['XA9 the code east-forecast runs: helpers.js, config.js and generator.js load in that order and give generate, getHolidays, fmt, parse, addD, monOf, getMondays, INIT_SURGEONS, COUNTS_1YR and COUNTS_MULTIYEAR; generate\'s first twelve parameters keep their order', pinCode],
  ['XA10 handoffs {date: {to, from, at "HH:00"}}: the REAL handoffOn reads the live record and refuses a bad hour, a number or no "to"; the REAL week-editor merge keeps a week\'s handoffs through a save', pinHandoffs],
  ['XA11 the counter Silvis copied verbatim: weekBillingUnits, weekBillingDetail, callTotalPeriods, callTotalsFor, handoffOn and weekHolders still hash to their ' + PORTED_AT + ' source, and NIGHT_KEYS is still mon-thu; the three date helpers it calls (fmt, parse, addD) are a tripwire too', pinPortedCounter],
];

console.log('XA. The cross-app contract, Davenport\'s side (2026-12-06)');
const SRC = sources();
PINS.forEach(([name, fn]) => {
  let r;
  try { r = fn(SRC); } catch (e) { r = { ok: false, why: 'threw: ' + (e && e.stack || e) }; }
  check(name, r.ok, r.why);
});

// ── XA8 mutants: each planted rename or drop must turn its pin red (an anchor found other than once fails too) ──
const MUTANTS = [
  ['XA1', 'index-source.html', 'backupMondays: [...backupMondaySet],', 'backupWeeks: [...backupMondaySet],', 'the blob key backupMondays renamed'],
  ['XA1', 'index-source.html', '        const blobData = { ...payload }; delete blobData.schedule;', '        const blobData = { ...payload }; delete blobData.schedule; delete blobData.fierceBackup;', 'the autosave drops fierceBackup from the blob'],
  ['XA2', 'config.js', '{ id:"s6", name:"FAK" }', '{ id:"s6", code:"FAK" }', 'a roster entry carries code instead of name'],
  ['XA2', 'silvis-feed.js', 'const SF_RULE_DEFAULT = { enabled: true, code: "FAK" };', 'const SF_RULE_DEFAULT = { enabled: true, code: "s6" };', 'the Silvis rule watches an id instead of the code'],
  ['XA3', 'generator.js', 'sched[mStr] = { dayCall:dc, nights, off, isBackup, isFierceBackup,', 'sched[mStr] = { dayCall:dc, nights, off, isBackup, fierce: isFierceBackup,', 'the generator stores isFierceBackup under another key'],
  ['XA3', 'generator.js', '    const nights = { wknd: wn.wknd || null, mon: wn.mon || null, tue: wn.tue || null, wed: wn.wed || null, thu: wn.thu || null };', '    const nights = { wknd: wn.wknd || null, mon: wn.mon || null, tue: wn.tue || null, wed: wn.wed || null, thu: wn.thu || null, fri: null };', 'shapeScheduleWeeks adds a sixth night'],
  ['XA4', 'index-source.html', '  if (Object.keys(ov).length) wk.dayCallOverrides = ov; else delete wk.dayCallOverrides;', '  if (Object.keys(ov).length) wk.overrides = ov; else delete wk.overrides;', 'the editor saves overrides under another key'],
  ['XA5', 'index-source.html', 'body: JSON.stringify({ week_monday: k, data: target, version: 1,', 'body: JSON.stringify({ week: k, data: target, version: 1,', 'the week POST renames week_monday'],
  ['XA6', 'index-source.html', '        person_id: personId, kind, start_date: start, end_date: end,', '        person_id: personId, kind, start: start, end: end,', 'time_off is written with other column names'],
  ['XA7', 'config.js', 'const INIT_SURGEONS = [', 'const SILVIS_PEEK = "https://' + SILVIS_REF + '.supabase.co";\nconst INIT_SURGEONS = [', 'the client gains a Silvis project URL'],
  ['XA1', 'index-source.html', '    startMonth, startYear, numWeeks, holidayAssignments, startMondayOverride,', '    startMonth, startYear, weeks: numWeeks, holidayAssignments, startMondayOverride,', 'the blob key numWeeks renamed (east-forecast reads it)'],
  ['XA1', 'index-source.html', '.upsert({ id: "main", data, updated_at: ts }, { ifStamp: at });', '.upsert({ id: "main", data }, { ifStamp: at });', 'the autosave stops stamping updated_at (east-forecast reads it)'],
  ['XA9', 'helpers.js', 'function getMondays(yr,mo,numWeeks) {', 'function mondaysOf(yr,mo,numWeeks) {', 'getMondays renamed'],
  ['XA9', 'generator.js', 'function generate(surgeons, mondays, vac, backupMondays, priorCounts, preferences, fierceBackupMondays, holAssignments,', 'function generate(surgeons, mondays, vac, fierceBackupMondays, priorCounts, preferences, backupMondays, holAssignments,', 'generate\'s parameters reordered'],
  ['XA10', 'helpers.js', 'const m = /^(\\d{2}):00$/.exec(String(h.at || ""));', 'const m = /^(\\d{2}):00$/.exec(String(h.time || ""));', 'handoffOn reads the hour from another key'],
  ['XA10', 'index-source.html', '  const wk = Object.assign({}, lt || {});\n', '  const wk = Object.assign({}, lt || {}); delete wk.handoffs;\n', 'an editor save drops the week\'s handoffs'],
  ['XA3', 'generator.js', 'holCoverage[c.date] = { surgeonId: c.surgeon, role: "holiday_24h", hours: "7a–7a", name: c.label,', 'holCoverage[c.date] = { surgeonId: c.surgeon, role: "holiday_24h", hours: "7a–7a", label: c.label,', 'holiday coverage stores its name under another key'],
  ['XA11', 'helpers.js', '    add(day.ds, day.sat, "dc", 2);', '    add(day.ds, day.sat, "dc", 3);', 'the copied counter credits the service Saturday 3 units'],
  ['XA11', 'helpers.js', 'counts from the day the Date reading of it gives, if any (2026-13-40: Tue 2/9/2027)', 'counts from the day the Date reading of it gives, if one (2026-13-40: Tue 2/9/2027)', 'a comment inside the copied counter reworded (the copy is verbatim)'],
  ['XA11', 'config.js', 'const NIGHT_KEYS = ["mon","tue","wed","thu"];', 'const NIGHT_KEYS = ["mon","tue","wed","thu","fri"];', 'NIGHT_KEYS gains a night'],
  ['XA11', 'helpers.js', 'const addD = (d,n) => { const r=new Date(d); r.setDate(r.getDate()+n); return r; };', 'const addD = (d,n) => { const r=new Date(d); r.setUTCDate(r.getUTCDate()+n); return r; };', 'addD, a date helper the copied block calls, changes its meaning'],
];
const BY_ID = {};
PINS.forEach(([name, fn]) => { BY_ID[name.split(' ')[0]] = fn; });
MUTANTS.forEach(([id, file, from, to, what]) => {
  const text = SRC[file];
  const n = text.split(from).length - 1;
  if (n !== 1) { check(`XA8 ${id} mutant anchor found exactly once (${what})`, false, `found ${n} in ${file}`); return; }
  const mutated = Object.assign({}, SRC, { [file]: text.replace(from, to) });
  let r;
  try { r = BY_ID[id](mutated); } catch (e) { r = { ok: false, why: 'threw' }; }
  check(`XA8 ${id} killed: ${what}`, !r.ok, 'the pin still held on the mutant: ' + r.why);
});

// XA11 is aimed: a change to a helpers.js function Silvis did NOT copy (here weekBillingCredits) must leave it green.
{
  const from = 'function weekBillingCredits(mondayStr, wk) {\n  if (!wk || wk.isBackup) return [];';
  const n = SRC['helpers.js'].split(from).length - 1;
  const r = n === 1 ? pinPortedCounter(Object.assign({}, SRC, { 'helpers.js': SRC['helpers.js'].replace(from, from + '\n  const touched = true;') })) : { ok: false, why: `anchor found ${n} times` };
  check('XA11 stays green when a function Silvis did not copy changes (weekBillingCredits)', r.ok, r.why);
}

console.log(`\n${checks} checks, ${failures.length} failure(s)`);
if (failures.length) { console.log('FAIL: the cross-app contract is broken. Fix the code, or agree the change with the Silvis side first.'); process.exitCode = 1; }
else console.log('PASS: the cross-app contract holds.');
