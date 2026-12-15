// DSG Call Schedule — Date Helpers, ICS Generation & Utilities

/* ═══ Date helpers ═══ */
const fmt = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const parse = s => { const [y,m,d]=s.split("-").map(Number); return new Date(y,m-1,d); };
const addD = (d,n) => { const r=new Date(d); r.setDate(r.getDate()+n); return r; };
const monOf = d => { const r=new Date(d); r.setDate(r.getDate()-((r.getDay()+6)%7)); return r; };

function getMondays(yr,mo,numWeeks) {
  const ms=[], s=new Date(yr,mo,1);
  let d=monOf(s); if(d<s) d=addD(d,7);
  while(ms.length<numWeeks){ ms.push(new Date(d)); d=addD(d,7); }
  return ms;
}

function onVac(id,ds,v){ return (v[id]||[]).some(([a,b])=>ds>=a&&ds<=b); }

// A date range's end once its start is picked (owner 2026-10-18: "the end
// date calendar should start where the start date was placed"). A native
// date input's calendar opens at its value, or at today when it is empty, so
// the end follows the start when it is empty, now before the start, or still
// on the previous start (a one-day range, or a form's default of today/today)
// — then the end's calendar opens on the start. An end the user set later
// than the start is kept. Dates are "YYYY-MM-DD", so string order is date
// order. A cleared start leaves the end alone.
function endOnOrAfter(start, end, prevStart) { return start && (!end || end < start || end === prevStart) ? start : end; }

// Start date of a shift, for time-based gating (nav cleanup 2026-09-06):
// a night = its own date, the weekend = its Friday, a service week = its
// Monday — once a shift has STARTED it is history and trade/swap paths
// refuse it. The picker builders in index-source.html inline the same rule.
function shiftStartDate(mondayStr, shiftKey) {
  if (shiftKey === "dayCall") return mondayStr;
  const off = { mon: 0, tue: 1, wed: 2, thu: 3, wknd: 4 }[shiftKey];
  return off === undefined ? mondayStr : fmt(addD(parse(mondayStr), off));
}

// Last day of a shift, the partner of shiftStartDate (Mine tab, 2026-09-25):
// a Mon–Thu night ends on its own date. Whole service, weekend and OFF
// slots run through Sunday. Mine uses the actual held dates when available.
function shiftLastDay(mondayStr, shiftKey) {
  return NIGHT_KEYS.includes(shiftKey) ? shiftStartDate(mondayStr, shiftKey) : fmt(addD(parse(mondayStr), 6));
}

// The Mine tab's "My Shifts" list: only shifts not yet done. Keeps each role
// whose last day is today or later and marks canSwap only while the shift has
// not started, the exact rule every swap and trade path refuses on, so the
// button never opens a swap that would be refused. Weeks with no roles left
// drop out. Returns new objects and never touches its input (the Next call
// card reads the unfiltered list). todayStr is passed in, so there is no clock
// here and the harness can pin the date.
// A service week ends with the last day its surgeon holds (2026-10-25) — the
// held list's last day, or its Saturday with no list: the Next call card's
// rule (owner decision 2026-10-20: it reads Mon–Sat). It was kept to the
// week's Sunday, so it said "in progress" all that Sunday for a call that had
// ended. A Saturday's 24h runs to Sun 7a, so on that Sunday it stays until
// 7:00 — nowTime ("HH:MM", the device's clock, passed in like todayStr) says
// which side of it we are; without one (an old caller), all that Sunday.
// A Friday-only weekend runs to Saturday 7a. A weekend with Sunday follows
// the usual through-Sunday convention. An empty held list means no work,
// whereas older roles with no list retain the whole-slot defaults.
function mineUpcoming(myShifts, todayStr, nowTime) {
  const beforeSeven = typeof nowTime !== "string" || nowTime < "07:00";
  const keeps = (mStr, r) => {
    // A role with a date (a holiday 24h or a single service day, 2026-10-02)
    // ends on that date and never offers a swap.
    if (r.date) return r.date >= todayStr;
    const weekend = r.shiftKey === "wknd";
    if (!weekend && r.shiftKey !== "dayCall") return shiftLastDay(mStr, r.shiftKey) >= todayStr;
    if (Array.isArray(r.held) && !r.held.length) return false;
    const last = r.held?.length ? r.held[r.held.length - 1] : fmt(addD(parse(mStr), weekend ? 6 : 5));
    if (last >= todayStr) return true;
    const overnight = parse(last).getDay() === (weekend ? 5 : 6);
    return overnight && beforeSeven && fmt(addD(parse(last), 1)) === todayStr;
  };
  return myShifts
    .map(w => ({
      ...w,
      roles: w.roles
        .filter(r => keeps(w.mStr, r))
        .map(r => ({ ...r, canSwap: !r.date && !!r.shiftKey && shiftStartDate(w.mStr, r.shiftKey) >= todayStr })),
    }))
    .filter(w => w.roles.length > 0);
}

// The Mine tab for an APP (UX audit 2026-10-19): two of the seven users are
// APPs, and Mine read only the surgeon schedule. appShifts maps a date to the
// APP on call that day ({ "2026-10-20": "a1", ... }: the Calendar's and the
// full export's source). Returns that APP's days from todayStr on (today
// included), oldest first, as { ds, weekend }: a Saturday or Sunday is the
// 7a–7a 24h shift, a weekday the 5p–7a night (buildAppICSEvents' rule).
// Pure: todayStr is passed in, nothing is read but the arguments.
function appUpcoming(appShifts, appId, todayStr) {
  if (!appShifts || typeof appShifts !== "object" || !appId || typeof todayStr !== "string") return [];
  return Object.keys(appShifts)
    .filter(ds => appShifts[ds] === appId && /^\d{4}-\d{2}-\d{2}$/.test(ds) && ds >= todayStr)
    .sort()
    .map(ds => { const dow = parse(ds).getDay(); return { ds, weekend: dow === 0 || dow === 6 }; });
}

// The by-DATE credits for one week (owner rule 2026-10-01). Stats → Billing
// counted with these until 2026-12-04; it now counts by shift, weekBillingUnits
// below, and these numbers must not come back there. The personal totals card
// (callTotalsFor) counts by shift too since then. These stay, unchanged, only
// for an old cached index.html, whose Billing block still calls them (and the
// Silvis app's port of the card holds a copy until it is re-ported). Each
// credit is { ds, sid, kind, n }: kind "dc" for a service day (each of the 7
// days Mon–Sun, a single-day override winning its date), "nights" for a Mon–Thu
// night, "wknd" for Fri, Sat and Sun, all n = 1; and "hol" with n = 2 (the day
// and the night) for the surgeon who covers a holiday. On a covered date every
// regular credit drops, whoever held it. A covered date is a holidayCoverage
// entry that names a coverer, falls inside this week, and is not type "swap"
// (the imported swap Saturdays keep their regular billing; any other type,
// spelled however it was entered, counts as a holiday). A backup week bills
// nothing, holiday included. Pure: no clock, no state.
function weekBillingCredits(mondayStr, wk) {
  if (!wk || wk.isBackup) return [];
  const mon = parse(mondayStr);
  const days = [0, 1, 2, 3, 4, 5, 6].map(i => fmt(addD(mon, i)));
  const covered = {};
  Object.entries(wk.holidayCoverage || {}).forEach(([ds, cov]) => {
    if (cov && cov.surgeonId && cov.type !== "swap" && days.includes(ds)) covered[ds] = cov.surgeonId;
  });
  const credits = [];
  const add = (ds, sid, kind) => { if (sid && !covered[ds]) credits.push({ ds, sid, kind, n: 1 }); };
  if (wk.dayCall) days.forEach(ds => add(ds, (wk.dayCallOverrides && wk.dayCallOverrides[ds]) || wk.dayCall, "dc"));
  NIGHT_KEYS.forEach((sk, i) => add(days[i], wk.nights?.[sk], "nights"));
  if (wk.nights?.wknd) [4, 5, 6].forEach(i => add(days[i], wk.nights.wknd, "wknd"));
  Object.entries(covered).forEach(([ds, sid]) => credits.push({ ds, sid, kind: "hol", n: 2 }));
  return credits;
}

// Billing units for one week (Stats → Billing, owner rule 2026-12-04). One unit
// is 12 hours of call, and a shift's units all count on the date the shift
// STARTS, so in that date's month:
//   service   Mon–Fri 7a–5p, 1 unit a day; the service Saturday, Sat 7a–Sun 7a,
//             2 units
//   nights    Mon–Thu 5p–7a, 1 unit each
//   weekend   its Friday night, Fri 5p–Sat 7a, 1 unit; its Sunday, Sun 7a–Mon
//             7a, 2 units
//   coverage  a covered date — a holiday, or a swap (owner, 2026-12-04: the swap
//             Saturdays go to the surgeon who covered them, like any coverage
//             entry) — is a 24h, 7a–7a: 2 units to its coverer, kind "hol", in
//             place of the shifts that start that date (Mon–Thu the service day
//             and that night, Fri the service day and the weekend's Friday
//             night, Sat the service Saturday, Sun the weekend's Sunday)
//   override  a dayCallOverrides date holds the service shift that starts that
//             date: 1 unit Mon–Fri, both units on a Saturday — in a week with no
//             service surgeon too (owner, 2026-12-04), where the calendar shows
//             no service
//   handoff   a Sunday the week hands off is split by hours, 12 h to the unit,
//             rounded so the two parts still make 2: the weekend surgeon's
//             7a → the hour, then "to" (at 5p: 10 h → 1 and 14 h → 1; before 1p
//             both units are "to"'s; a 1p handoff, 6 h and 18 h, is the one tie
//             and counts 1 + 1)
// weekBillingCredits (above) gave every calendar date a day unit to the service
// surgeon and a night unit to the night or weekend surgeon, Saturday and Sunday
// included — the service surgeon Sunday's day, the weekend surgeon Saturday's
// night. Every date of a fully staffed week carried 2 units under both rules,
// so each month's total was right, but a Saturday / Sunday pair either side of
// a month's end, a holiday on a Saturday, a Saturday override and a Sunday
// handoff were credited to the wrong surgeon (October and November 2026 on
// Stats → Billing).
// Who holds each shift is the calendar's own rule (weekHolders), so the card
// bills what the calendar shows — with Billing's exceptions: a backup week bills
// nothing, a holiday or swap in it included; an entry that names no coverer, or
// is dated outside its week, is not counted (though any entry on a handed-off
// Sunday still stops the split, as on the calendar: it shows the entry, not the
// handoff); and a week with no service surgeon bills its overrides. What the
// rule has no shift for stays with the regular holder: an override on a Sunday
// (the weekend surgeon's day) or outside the week, and a handoff the calendar
// does not show (not this week's Sunday, not a whole hour 8a–11p, a "from" who
// no longer holds the weekend, or a coverage entry of any kind on that Sunday).
// None of that is silent (owner, 2026-12-04): weekBillingNotes, below, lists
// each one, every handoff and how it split, and any week that does not come to
// 14.
// Each unit is { ds, sid, kind, n }: ds the date the shift starts; kind "dc"
// (service), "nights", "wknd" or "hol"; n its units. A fully staffed week is
// 14 — service 7, nights 4, weekend 3 — whatever its coverage, overrides and
// handoff. Pure: no clock, no state.
function weekBillingUnits(mondayStr, wk) {
  return weekBillingDetail(mondayStr, wk).units;
}

// The rule itself, once, for weekBillingUnits and weekBillingNotes: { units,
// facts } — the week's units, and what its notes report, each fact { kind, ds,
// … } (weekBillingNotes words them). Pure: no clock, no state; the week is read,
// never changed.
function weekBillingDetail(mondayStr, wk) {
  const units = [], facts = [];
  if (!wk) return { units, facts };
  // (a backup week under a key that is not a string bills nothing, as weekBillingUnits always gave it; any other such key
  // fails as it always did - the card's keys are strings)
  if (wk.isBackup && typeof mondayStr !== "string") return { units, facts };
  const mon = parse(mondayStr);
  const dates = [0, 1, 2, 3, 4, 5, 6].map(i => fmt(addD(mon, i)));
  const entries = (o) => (o && typeof o === "object" ? Object.entries(o) : []);
  const hc = wk.holidayCoverage || {};
  const ovr = wk.dayCallOverrides || {};
  // a record dated outside the week is listed with the week's months too, and named with the week (by its key, when the key
  // reads as no date at all)
  const inWeek = { week: dates[0], weekEnd: dates[6], key: mondayStr };
  const handoffRec = (h) => { const r = typeof h === "object" ? h : {}; return { to: typeof r.to === "string" && r.to ? r.to : null, from: typeof r.from === "string" && r.from ? r.from : null, at: typeof r.at === "string" ? r.at : null }; };
  // A week stored under a day that is not a Monday counts as a week that starts on that day (weekHolders reads it so);
  // a key that is not a date counts from the day the Date reading of it gives, if any (2026-13-40: Tue 2/9/2027)
  if (dates[0] !== mondayStr || mon.getDay() !== 1) facts.push({ kind: "notMonday", ds: String(mondayStr), start: dates[0], end: dates[6] });
  // What a week stores for a date outside it - a coverage entry (the calendar draws it on its date), an override, a
  // handoff - no week counts, backup week or not
  entries(hc).forEach(([ds, cov]) => { if (cov && !dates.includes(ds)) facts.push({ kind: "coverOutside", ds, sid: cov.surgeonId || null, label: cov.name || "", ...inWeek }); });
  entries(ovr).forEach(([ds, sid]) => { if (sid && !dates.includes(ds)) facts.push({ kind: "overrideOutside", ds, sid, ...inWeek }); });
  entries(wk.handoffs).forEach(([ds, h]) => { if (h && !dates.includes(ds)) facts.push({ kind: "handoffUnused", ds, why: "outside", ...handoffRec(h), holders: [], ...inWeek }); });
  if (wk.isBackup) {
    // A backup week bills nothing - a holiday or swap in it included. What it stores is listed all the same (owner,
    // 2026-12-04: nothing silent): its coverage entries, every handoff, an override on its Sunday
    dates.forEach(ds => {
      const cov = hc[ds];
      if (cov && cov.surgeonId) facts.push({ kind: "backupCover", ds, sid: cov.surgeonId, label: cov.name || "" });
      else if (cov) facts.push({ kind: "coverNobody", ds, label: cov.name || "", holders: [], backup: true });
    });
    entries(wk.handoffs).forEach(([ds, h]) => { if (h && dates.includes(ds)) facts.push({ kind: "handoffUnused", ds, why: "backup", ...handoffRec(h), holders: [] }); });
    entries(ovr).forEach(([ds, sid]) => { if (sid && ds === dates[6]) facts.push({ kind: "overrideSunday", ds, sid, holders: [], backup: true }); });
    return { units, facts };
  }
  const billed = {}; // the coverage Billing counts, by date: an entry inside the week that names a coverer, of any type
  dates.forEach(ds => { const cov = hc[ds]; if (cov && cov.surgeonId) billed[ds] = cov; });
  // The calendar reads no handoff on a date with a coverage entry of any kind (it shows the entry there), so neither
  // does Billing: weekHolders gets only the others - an entry dropped for naming nobody would otherwise let it read
  // that record. Copied as data (Object.fromEntries and a spread, never a "__proto__" setter): a stored "__proto__"
  // key stays a plain key, as the calendar reads it.
  const hos = wk.handoffs && typeof wk.handoffs === "object" ? Object.fromEntries(Object.entries(wk.handoffs).filter(([ds]) => !hc[ds])) : wk.handoffs;
  const add = (ds, sid, kind, n) => { if (sid && n > 0) units.push({ ds, sid, kind, n }); };
  let split = null; // the Sunday handoff Billing splits
  weekHolders(mondayStr, { ...wk, holidayCoverage: billed, handoffs: hos }).days.forEach(day => {
    if (day.cover) { add(day.ds, day.cover.sid, "hol", 2); return; }
    add(day.ds, day.svc, "dc", 1);
    add(day.ds, day.sat, "dc", 2);
    // A week with no service surgeon: an override still holds the service shift that starts its date
    if (!wk.dayCall && day.i <= 5) add(day.ds, ovr[day.ds], "dc", day.i === 5 ? 2 : 1);
    add(day.ds, day.night, "nights", 1);
    add(day.ds, day.wkndFri, "wknd", 1);
    // The weekend's Sunday: 2 - or, handed off as the calendar shows it (a whole hour 8a-11p, to someone, and no
    // coverage entry of any kind on the date), split: the weekend surgeon's share is (hour - 7) of the 24 hours,
    // to the nearest unit, a half up; "to" has the rest. Anything else is not split.
    const h = day.wkndSun && !hc[day.ds] ? day.handoff : null;
    const ho = h && h.to && h.hour >= 8 && h.hour <= 23 ? h : null;
    const first = ho ? Math.floor((ho.hour - 7 + 6) / 12) : 2;
    add(day.ds, day.wkndSun, "wknd", first);
    if (ho) { add(day.ds, ho.to, "wknd", 2 - first); split = { kind: "handoff", ds: day.ds, from: day.wkndSun, to: ho.to, hour: ho.hour, units: [first, 2 - first] }; }
  });
  if (split) facts.push(split);
  // Who a date's units go to, with how many: [{ sid, n }] in the order they are counted (the notes name them)
  const holdersOn = (ds) => { const by = new Map(); units.filter(u => u.ds === ds).forEach(u => by.set(u.sid, (by.get(u.sid) || 0) + u.n)); return [...by].map(([sid, n]) => ({ sid, n })); };
  // A coverage entry naming nobody is not counted: the date's own shifts are
  dates.forEach(ds => { const cov = hc[ds]; if (cov && !cov.surgeonId) facts.push({ kind: "coverNobody", ds, label: cov.name || "", holders: holdersOn(ds) }); });
  // A date whose coverage entry names no surgeon: the calendar shows the entry there ("?" in the month grid, "Unassigned" on
  // the day sheet), not who holds the date's shifts - so its holders are named to each of them alone (coverNobody), and a
  // note about that date shown to anyone else leaves them out (unnamed)
  const unnamed = (ds) => !!hc[ds] && !hc[ds].surgeonId;
  // Every other handoff the week stores for one of its dates is not split - and why: the first reason that holds
  const wknd = (wk.nights || {}).wknd || null;
  entries(wk.handoffs).forEach(([ds, h]) => {
    if (!h || !dates.includes(ds) || (split && split.ds === ds)) return;
    const r = handoffRec(h);
    const why = ds !== dates[6] ? "notSunday" : hc[ds] ? "covered" : !wknd ? "noWeekend"
      : !r.to ? "noOne" : r.to === wknd ? "toSelf" : r.from && r.from !== wknd ? "fromOther" : "time";
    facts.push({ kind: "handoffUnused", ds, why, ...r, holder: wknd, holders: ds === dates[6] ? holdersOn(ds) : [], last: dates[6], unnamed: unnamed(ds) });
  });
  // An override inside the week that is not counted: on the Sunday (the rule has no service shift there), or on a date a
  // coverage entry takes (the coverage replaces the shifts that start that date)
  entries(ovr).forEach(([ds, sid]) => {
    if (!sid || !dates.includes(ds)) return;
    if (ds === dates[6]) facts.push({ kind: "overrideSunday", ds, sid, holders: holdersOn(ds), unnamed: unnamed(ds) });
    else if (billed[ds]) facts.push({ kind: "overrideCovered", ds, sid, holders: holdersOn(ds) });
  });
  if (!wk.dayCall) facts.push({ kind: "noService", ds: dates[0], end: dates[6], counted: units.filter(u => u.kind === "dc").map(u => ({ ds: u.ds, sid: u.sid, n: u.n })) });
  const total = units.reduce((a, u) => a + u.n, 0);
  if (total !== 14) facts.push({ kind: "notFourteen", ds: dates[0], end: dates[6], total });
  return { units, facts };
}

// What Stats → Billing lists under each month (owner, 2026-12-04: the choices
// made where the rule says nothing stay, "but nothing silent"): every Sunday
// handoff and how it split; whatever is stored but not counted — an override on
// a Sunday, on a date a coverage entry takes, or outside its week; a handoff
// the calendar does not show, and why; a coverage entry that names no surgeon
// or is dated outside its week; in a backup week (which counts 0), its coverage
// entries, its handoffs and an override on its Sunday; a week with no service
// surgeon, and each override it counts (a note of its own, for that surgeon);
// a week stored under a day that is not a Monday; units for an id not on the roster; and any week whose units do not
// come to 14 (a backup week's to 0, which it always does: it bills nothing).
// Where an override, a coverage entry or a Sunday handoff on one of the week's
// own days is not counted, the note says who that day counts for instead, and
// names them (sids) — except on a date whose coverage entry names no surgeon:
// the calendar shows that entry there, not who holds the date's shifts, so
// each holder is told their own units in a note naming only them, and the
// date's other notes leave the holders out. A record dated outside its week
// shows its year and is listed under the week's months as well as its own
// date's.
// opts = { nameOf, ids }: nameOf(id) gives the roster code shown (the id
// without it); ids, the roster's ids (units for any other id are listed; with
// no list, none are). Each note is { kind, ds, months, sids, text }: ds the date
// it is about (a week's Monday for a week); months the "YYYY-MM" months it is
// listed under — its date's (a week's: its first and last day's), and for a
// record stored in a week it is dated outside, that week's too; none when no
// date it involves is one; sids the roster ids it names (the card shows a
// member the notes that name them); text the line shown, e.g. "Sun 11/8 — the
// Sunday handed off at 5p: KJH 1 (7a–5p, 10 h), DJA 1 (5p–Mon 7a, 14 h)."
// Sorted by date. Pure: no clock, no state.
function weekBillingNotes(mondayStr, wk, opts) {
  const o = opts || {};
  // Text from a stored value never throws here: JSON can hold an object String() cannot read ({"toString": 1}) where an
  // id or a name belongs — it reads "?" instead. (Where such a value holds units, the card's month block still stops on
  // it, as it always has; where it is only named — an override on the Sunday or outside the week, an entry's name — the
  // notes no longer take the card down.)
  const str = (v) => { try { return String(v); } catch (e) { return "?"; } };
  const name = (id) => { try { return str(typeof o.nameOf === "function" ? o.nameOf(id) : id); } catch (e) { return "?"; } };
  const { units, facts } = weekBillingDetail(mondayStr, wk);
  const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && fmt(parse(s)) === s;
  const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  // "Sun 11/8"; with the year ("Thu 1/1/2026") for a record dated outside its week, where the year can be the slip
  const day = (s, withYear) => { if (!isDay(s)) return JSON.stringify(String(s)); const d = parse(s); return `${WD[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}${withYear ? `/${d.getFullYear()}` : ""}`; };
  // The weekend's Sunday, as the notes name it — a week stored under a key that is not a Monday (listed) ends on another day
  const isSun = (s) => isDay(s) && parse(s).getDay() === 0;
  const sunday = (s) => (isSun(s) ? "the Sunday" : "the week's last day");
  const after = (s) => (isDay(s) ? WD[(parse(s).getDay() + 1) % 7] : "Mon");
  // A record dated outside its week, and the week it is stored in: by its first day — or, under a key that reads as no date
  // at all (listed), by the key
  const stored = (f) => (isDay(f.week) ? `is stored in the week of ${day(f.week)}, outside it: not counted` : `is stored in a week under ${day(f.key)}, which is not a date: not counted`);
  // A week's own lines, by the same rule: "Week of Mon 12/21", or the key when it reads as no date at all
  const weekOf = (s) => (isDay(s) ? `Week of ${day(s)}` : `The week stored under ${day(mondayStr)}`);
  const entry = (f) => (!f.label ? "a coverage entry" : /coverage$/i.test(str(f.label).trim()) ? `the "${str(f.label)}" entry` : `the "${str(f.label)}" coverage`);
  const time = (at) => { const m = /^(\d{2}):00$/.exec(at); return m && Number(m[1]) >= 8 && Number(m[1]) <= 23 ? hourLabel(Number(m[1])) : JSON.stringify(at); };
  const counts = (hs) => hs.map(h => `${name(h.sid)} ${h.n}`).join(" and ");
  const ids = (hs) => (hs || []).map(h => h.sid);
  const offRoster = (sid) => Array.isArray(o.ids) && !o.ids.includes(sid); // an id the card shows in no row
  const BACKUP = "in a backup week: backup weeks count 0.";
  const notes = [];
  // months: the date's month; a week note's (its Monday to its Sunday); and, for a record dated outside its week, the
  // week's too — the note stays with the numbers it concerns, and goes when they do
  const put = (f, sids, text) => notes.push({ kind: f.kind, ds: String(f.ds), months: [...new Set([f.start || f.ds, f.end || f.ds, f.week, f.weekEnd].filter(isDay).map(s => s.slice(0, 7)))], sids: [...new Set(sids.filter(Boolean))], text });
  const WHY = {
    outside: (f) => stored(f),
    backup: () => `is ${BACKUP.slice(0, -1)}`,
    notSunday: (f) => (isSun(f.last) ? "is not on the weekend's Sunday: not counted" : `is not on the week's last day, ${day(f.last)}: not counted`),
    covered: (f) => `is not counted: ${sunday(f.ds)} has a coverage entry${f.unnamed ? " that names no surgeon" : ""}`,
    noWeekend: () => "is not counted: the week has no weekend surgeon",
    noOne: () => "is not counted: it names no one to take over",
    toSelf: (f) => `is not counted: ${name(f.to)} already holds the weekend`,
    fromOther: (f) => `is not counted: ${name(f.from)} does not hold that weekend (${name(f.holder)} does)`,
    // handoffOn reads only "08:00" … "23:00": "9:00", "17:30", "5p" or no time at all is not shown, nor split
    time: (f) => `is not counted: ${f.at === null ? "it has no time" : "its time is not"} written as a whole hour from 08:00 to 23:00`,
  };
  // who a not-split Sunday counts for (from its units), after the reason — not where its coverage entry names no surgeon
  // (unnamed: each holder has a note of their own)
  const sundayFor = (f) => (["outside", "backup", "notSunday"].includes(f.why) || f.unnamed ? "" : f.holders.length ? `; ${sunday(f.ds)} counts for ${counts(f.holders)}` : `; no one holds ${sunday(f.ds)}`);
  facts.forEach(f => {
    const d = day(f.ds), dOut = day(f.ds, true);
    const held = (hs) => (f.unnamed ? [] : ids(hs)); // the holders a note names, not on a date whose entry names no surgeon
    if (f.kind === "handoff") put(f, [f.from, f.to], `${d} — ${sunday(f.ds)} handed off at ${hourLabel(f.hour)}: ${name(f.from)} ${f.units[0]} (7a–${hourLabel(f.hour)}, ${f.hour - 7} h), ${name(f.to)} ${f.units[1]} (${hourLabel(f.hour)}–${after(f.ds)} 7a, ${31 - f.hour} h).`);
    else if (f.kind === "handoffUnused") put(f, [f.from, f.to, f.why === "fromOther" ? f.holder : null, ...held(f.holders)], `${f.why === "outside" ? dOut : d} — a handoff${f.from ? ` from ${name(f.from)}` : ""}${f.to ? ` to ${name(f.to)}` : ""}${f.at !== null ? ` at ${time(f.at)}` : ""} ${WHY[f.why](f)}${sundayFor(f)}.`);
    else if (f.kind === "overrideSunday") {
      // the week's last day is a Sunday when its key reads as a Monday; under a key that does not (listed), another weekday
      const on = isSun(f.ds) ? "on a Sunday" : "on the week's last day";
      put(f, [f.sid, ...held(f.holders)], f.backup ? `${d} — a service-day override names ${name(f.sid)} ${on}, ${BACKUP}`
        : `${d} — a service-day override names ${name(f.sid)} ${on}: not counted (the service week has no ${isSun(f.ds) ? "Sunday shift" : "shift that day"}); ${f.unnamed ? `${sunday(f.ds)} has a coverage entry that names no surgeon` : f.holders.length ? `${sunday(f.ds)} counts for ${counts(f.holders)}` : `no one holds ${sunday(f.ds)}`}.`);
    }
    else if (f.kind === "overrideCovered") put(f, [f.sid, ...ids(f.holders)], `${d} — a service-day override for ${name(f.sid)} is not counted: a coverage entry takes the day, which counts for ${counts(f.holders)}.`);
    else if (f.kind === "overrideOutside") put(f, [f.sid], `${dOut} — a service-day override for ${name(f.sid)} ${stored(f)}.`);
    else if (f.kind === "coverNobody") {
      if (f.backup) put(f, [], `${d} — ${entry(f)} names no surgeon, ${BACKUP}`);
      else if (!f.holders.length) put(f, [], `${d} — ${entry(f)} names no surgeon: not counted; no one holds that day.`);
      // the calendar shows the entry on that date, not who holds its shifts: each holder is told their own units, in a
      // note naming only them (the scheduler sees each) — and an id not on the roster, that the card puts them in no row
      else f.holders.forEach(h => put(f, [h.sid], `${d} — ${entry(f)} names no surgeon: not counted; ${name(h.sid)}'s ${h.n === 1 ? "1 unit that starts that day still counts" : `${h.n} units that start that day still count`}${offRoster(h.sid) ? `, but ${name(h.sid)} is not on the roster: in no row` : ""}.`));
    }
    else if (f.kind === "coverOutside") put(f, [f.sid], `${dOut} — ${entry(f)}${f.sid ? ` (${name(f.sid)})` : ""} ${stored(f)}.`);
    else if (f.kind === "backupCover") put(f, [f.sid], `${d} — ${entry(f)} (${name(f.sid)}) is ${BACKUP}`);
    else if (f.kind === "noService") {
      // the week's line is the scheduler's (it names nobody); each override that counts is its own note, seen by the
      // surgeon it names — the calendar shows no service in such a week, so no one else learns their units from it
      put(f, [], `${weekOf(f.ds)} — no service surgeon: ${f.counted.length ? "service counts only on the days an override names someone" : "no service day counts"}.`);
      f.counted.forEach(c => put({ kind: "overrideNoService", ds: c.ds }, [c.sid], `${day(c.ds)} — a service-day override for ${name(c.sid)} counts in a week with no service surgeon: ${name(c.sid)} ${c.n}.`));
    }
    else if (f.kind === "notFourteen") put(f, [], `${weekOf(f.ds)} — ${f.total} unit${f.total === 1 ? "" : "s"}, not 14.`);
    else if (f.kind === "notMonday") put(f, [], isDay(f.ds) ? `Week of ${d} — stored under a day that is not a Monday: counted as a week that starts that day.`
      : isDay(f.start) ? `A week stored under ${d}, which is not a date, is counted as the week of ${day(f.start)}.` : `A week stored under ${d}, which is not a date: its units are in no month.`);
  });
  if (Array.isArray(o.ids)) {
    const off = new Map(); // date + id → units, for an id not on the roster
    units.forEach(u => { if (!o.ids.includes(u.sid)) { const k = `${u.ds} ${str(u.sid)}`; if (!off.has(k)) off.set(k, { kind: "notOnRoster", ds: u.ds, sid: u.sid, n: 0 }); off.get(k).n += u.n; } });
    off.forEach(f => put(f, [], `${isDay(f.ds) ? day(f.ds) : `In the week stored under ${day(mondayStr)}`} — ${name(f.sid)} holds ${f.n} unit${f.n === 1 ? "" : "s"} but is not on the roster: in no row.`));
  }
  const ORDER = ["notMonday", "noService", "notFourteen", "backupCover", "coverOutside", "coverNobody", "overrideOutside", "overrideNoService", "overrideCovered", "overrideSunday", "handoff", "handoffUnused", "notOnRoster"];
  return notes.sort((a, b) => (a.ds < b.ds ? -1 : a.ds > b.ds ? 1 : ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)));
}

// The order Stats → Billing lists its months in (UX audit 2026-10-19). Oldest
// first meant scrolling past a year of history to reach the month being
// billed. months: "YYYY-MM" keys; todayStr: "YYYY-MM-DD" (the device date).
//   done:  this month and every month before it, NEWEST first
//   ahead: the months after this one, soonest first (shown collapsed)
// Order only: no month is added or dropped. A todayStr that is not a date
// puts every month in done, newest first, so nothing is hidden. Pure: no
// clock, no state; the input is not changed.
function billingMonthOrder(months, todayStr) {
  const ms = (months || []).slice().sort();
  const cur = /^\d{4}-\d{2}-\d{2}$/.test(String(todayStr || "")) ? String(todayStr).slice(0, 7) : null;
  if (!cur) return { done: ms.reverse(), ahead: [] };
  return { done: ms.filter(m => m <= cur).reverse(), ahead: ms.filter(m => m > cur) };
}

// Which months Stats → Billing shows, and how (owner request 2026-10-20: "show the next 4 months by
// default and then make the last year hidden. And then billing prior to the last year drops off",
// clarified the same day: "This month until the start of the next period"). The card uses this in
// place of billingMonthOrder, which stays: an old cached index.html still calls it.
//   months:       "YYYY-MM" keys, the months with a billing day for someone shown
//   todayStr:     "YYYY-MM-DD", the device date
//   nextStartStr: "YYYY-MM-DD", the day the next period starts: the day after the published schedule
//                 ends (publishedThrough + 1, the first unpublished Monday), or null
// → { now, past, through, nextStart, caption }
//   now:       this month and every later listed month, in calendar order (shown open). Billing days
//              exist only in published weeks, so these ARE this month through the month that holds the
//              day before the next period starts; a later month (inputs that disagree) is listed here
//              too, so nothing from this month on is ever hidden.
//   past:      the listed months among the 12 calendar months before this one, newest first (shown
//              collapsed). Months before those 12 are dropped: not returned.
//   through:   "YYYY-MM", the month that holds the day before the next period starts; nextStart: that day
//   caption:   "This month through Feb 2027 — the next period starts Mon 2/22/2027" ("This month — …"
//              when that month is this one); null when nothing is published after today
// Malformed input: months that is not an array → none; an entry that is not a "YYYY-MM" month is
// skipped, a repeated one listed once; a todayStr that is not a real date hides and drops nothing
// (every month in now, calendar order, no caption); a nextStartStr that is not a real date leaves the
// groups as they are, with no through, nextStart or caption. Pure: no clock, no state; the input is not
// changed.
function billingMonthGroups(months, todayStr, nextStartStr) {
  const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && fmt(parse(s)) === s;
  const ms = [...new Set((Array.isArray(months) ? months : []).filter(m => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)))].sort();
  const none = { through: null, nextStart: null, caption: null };
  if (!isDay(todayStr)) return Object.assign({ now: ms, past: [] }, none);
  const cur = todayStr.slice(0, 7);
  const from = `${String(Number(cur.slice(0, 4)) - 1).padStart(4, "0")}${cur.slice(4)}`; // this month a year ago: the first of the 12
  const out = { now: ms.filter(m => m >= cur), past: ms.filter(m => m >= from && m < cur).reverse() };
  if (!isDay(nextStartStr)) return Object.assign(out, none);
  const last = fmt(addD(parse(nextStartStr), -1)); // the published schedule's last day
  const through = last.slice(0, 7);
  const moName = `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(through.slice(5)) - 1]} ${through.slice(0, 4)}`;
  const d = parse(nextStartStr);
  const day = `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
  const caption = last > todayStr ? `${through === cur ? "This month" : `This month through ${moName}`} — the next period starts ${day}` : null;
  return Object.assign(out, { through, nextStart: nextStartStr, caption });
}

/* ═══ Personal call totals: DSG + Silvis (owner request 2026-10-09; decisions 2026-10-11) ═══
   The ONE counter behind the FAK-only totals card in the Mine tab AND the Silvis
   app's copy of that card, so both apps show the same numbers for the same period.
   Pure: no clock (`today` is passed in), no state, nothing read but the arguments.
   Keyed by the roster CODE.
   PARITY CONTRACT for the Silvis port (Silvis Prompt 31):
   - copy weekBillingUnits, weekBillingDetail, weekHolders, handoffOn, callTotalPeriods
     and callTotalsFor VERBATIM, plus this app's NIGHT_KEYS value (["mon","tue","wed","thu"],
     config.js), into a NEW classic-script module loaded after Silvis's helpers.js, with
     its own Node export guard. Reuse Silvis's own fmt / parse / addD (byte-identical to the
     ones at the top of this file) - declaring them a second time is a SyntaxError. Not in
     Silvis helpers.js or config.js: Silvis's data-layer test bans these names there.
     (Until 2026-12-04 the card counted DSG by date and the port copied weekBillingCredits
     in place of the first four; a port of that age counts by date until it is re-ported.)
   - `today` is the DEVICE date, fmt(new Date()), in BOTH apps (decision 2026-10-11) -
     not Silvis's todayCentral(), or the cards disagree on the month and on worked vs
     scheduled whenever the device is not on Central time.
   - the port must give test/fixtures/call-totals-card-synthetic-2026-10-14.json's
     `expected` from its `input`, exactly. */

// callTotalPeriods(today) -> { month, ytd, year, rolling12, months:[12] } | null
//   month     = today's calendar month         ytd    = Jan 1 .. today
//   year      = Jan 1 .. Dec 31                 months = Jan .. Dec of today's year
//   rolling12 = the day after (today minus 12 months; Feb 29 -> Feb 28) .. today
//   Each is { from, to } ('YYYY-MM-DD', both inclusive); months[i] also has month:'YYYY-MM'.
//   A malformed or impossible date gives null, never a guessed period.
function callTotalPeriods(today) {
  if (typeof today !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(today) || fmt(parse(today)) !== today) return null;
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), d = Number(today.slice(8, 10));
  const p2 = (n) => String(n).padStart(2, "0");
  const lastDay = (yy, mm) => new Date(yy, mm, 0).getDate(); // mm is 1-based: day 0 of the next month
  const months = [];
  for (let mm = 1; mm <= 12; mm++) months.push({ month: `${y}-${p2(mm)}`, from: `${y}-${p2(mm)}-01`, to: `${y}-${p2(mm)}-${p2(lastDay(y, mm))}` });
  const back = `${y - 1}-${p2(m)}-${p2(Math.min(d, lastDay(y - 1, m)))}`;
  return {
    month: { from: months[m - 1].from, to: months[m - 1].to },
    ytd: { from: `${y}-01-01`, to: today },
    year: { from: `${y}-01-01`, to: `${y}-12-31` },
    rolling12: { from: fmt(addD(parse(back), 1)), to: today },
    months,
  };
}

// callTotalsFor({ weeks, roster, silvisRows, code, today })
//   -> { ok:true, code, sid, today, range:{ dsgFrom, dsgTo, silvisFrom, silvisTo },
//        periods:{ month, ytd, year, rolling12 }, months:[12] }   (each { from, to, worked, scheduled })
//   -> { ok:false, error }   for a missing/unknown code or a bad date — never zeros that look like "no call"
//   weeks      the PUBLISHED schedule { 'YYYY-MM-DD' Monday: week row } — never a draft or preview
//   roster     [{ id, name }]; the Davenport code IS the roster name (compared case-insensitively)
//   silvisRows silvis_feed rows [{ day, primary_code, backup_code }]
//   code       the roster CODE counted (silvisRule.code — FAK)
//   today      'YYYY-MM-DD'; a day on or before it is worked, after it scheduled
// worked / scheduled: { dc, nights, wknd, hol, dcB, nightsB, wkndB, holB, silvisP, silvisB, dsg, dsgB, total, weighted }
//   DSG = Stats → Billing's own units (weekBillingUnits: 12 hours to the unit, each shift in the
//   month of the date it starts — the owner's rule of 2026-12-04, which this card follows since
//   then; no second definition). A backup week is counted by the SAME function as if it were 1st
//   call and lands in the ...B kinds.
//   Silvis: one 07:00–07:00 day = 1, primary (silvisP) or backup (silvisB).
//   dsg = dc+nights+wknd+hol   dsgB = dcB+nightsB+wkndB+holB   total = dsg+dsgB+silvisP+silvisB
//   weighted = dsg + silvisP + ½ (dsgB + silvisB) — every backup role counts half (Faraz 10/9)
//   range: first published Monday .. the last published week's Sunday; first .. last Silvis
//   row; null when there is none.
function callTotalsFor(input) {
  const inp = input || {};
  const want = String(inp.code || "").trim().toUpperCase();
  if (!want) return { ok: false, error: "no roster code to count" };
  const periods = callTotalPeriods(inp.today);
  if (!periods) return { ok: false, error: `not a date: ${JSON.stringify(inp.today)}` };
  const who = (inp.roster || []).find(s => s && String(s.name || "").toUpperCase() === want);
  if (!who || !who.id) return { ok: false, error: `no roster entry for code ${want}` };
  const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && fmt(parse(s)) === s;
  const items = []; // every dated unit of this person: { ds, kind, n }
  let dsgFrom = null, dsgTo = null, silvisFrom = null, silvisTo = null;
  Object.keys(inp.weeks || {}).sort().forEach(mStr => {
    const wk = inp.weeks[mStr];
    if (!wk || typeof wk !== "object" || !isDay(mStr)) return;
    if (!dsgFrom) dsgFrom = mStr;
    dsgTo = fmt(addD(parse(mStr), 6));
    const backup = !!wk.isBackup;
    // (a spread, not Object.assign: a "__proto__" key stored in the week stays a plain key, as Billing and the calendar read it)
    weekBillingUnits(mStr, backup ? { ...wk, isBackup: false } : wk).forEach(c => {
      if (c.sid === who.id) items.push({ ds: c.ds, kind: backup ? c.kind + "B" : c.kind, n: c.n });
    });
  });
  const seenP = {}, seenB = {};
  (inp.silvisRows || []).forEach(r => {
    if (!r || !isDay(r.day)) return;
    if (!silvisFrom || r.day < silvisFrom) silvisFrom = r.day;
    if (!silvisTo || r.day > silvisTo) silvisTo = r.day;
    if (!seenP[r.day] && String(r.primary_code || "").toUpperCase() === want) { seenP[r.day] = true; items.push({ ds: r.day, kind: "silvisP", n: 1 }); }
    if (!seenB[r.day] && String(r.backup_code || "").toUpperCase() === want) { seenB[r.day] = true; items.push({ ds: r.day, kind: "silvisB", n: 1 }); }
  });
  const KINDS = ["dc", "nights", "wknd", "hol", "dcB", "nightsB", "wkndB", "holB", "silvisP", "silvisB"];
  const tally = (from, to) => {
    const zero = () => { const o = {}; KINDS.forEach(k => { o[k] = 0; }); return o; };
    const worked = zero(), scheduled = zero();
    items.forEach(it => { if (it.ds >= from && it.ds <= to) (it.ds <= inp.today ? worked : scheduled)[it.kind] += it.n; });
    const sums = (o) => {
      o.dsg = o.dc + o.nights + o.wknd + o.hol;
      o.dsgB = o.dcB + o.nightsB + o.wkndB + o.holB;
      o.total = o.dsg + o.dsgB + o.silvisP + o.silvisB;
      o.weighted = o.dsg + o.silvisP + (o.dsgB + o.silvisB) / 2;
      return o;
    };
    return { from, to, worked: sums(worked), scheduled: sums(scheduled) };
  };
  const P = periods;
  return {
    ok: true, code: want, sid: who.id, today: inp.today,
    range: { dsgFrom, dsgTo, silvisFrom, silvisTo },
    periods: { month: tally(P.month.from, P.month.to), ytd: tally(P.ytd.from, P.ytd.to), year: tally(P.year.from, P.year.to), rolling12: tally(P.rolling12.from, P.rolling12.to) },
    months: P.months.map(p => Object.assign({ month: p.month }, tally(p.from, p.to))),
  };
}

// The coverage rows a stored holiday assignment actually means (2026-10-02).
// The standing Christmas two-day cap (2026-08-06, buildCoverage): when one
// surgeon holds both halves of Christmas, coverage is the Eve + the day itself
// and nothing more; the days after go back to the service-week doctor. An
// assignment saved before the cap can still carry later rows (2026 stored Sat
// 12/26), so every READ of stored rows goes through here instead of the data
// being rewritten. Any other assignment comes back unchanged. The swap remap
// in index-source.html still works on the stored rows. Pure; never mutates.
function effectiveHolidayCoverage(h) {
  const rows = h && Array.isArray(h.coverage) ? h.coverage : [];
  if (h && h.name === "Christmas Day" && h.surgeonA && h.surgeonA === h.surgeonB) {
    return rows.filter(c => c.isEve || c.date === h.date);
  }
  return rows;
}

// A Sunday handoff (owner, 2026-11-02: "On Sunday - KJH is covering AM and DJA
// is covering PM"). A week can hand its weekend's Sunday 24h from the weekend
// surgeon to another at a whole Central hour, 8a–11p — wk.handoffs =
// { "2026-11-08": { to: "s1", at: "12:00" } }: the weekend surgeon keeps Sun
// 7a → 12p and "to" holds 12p → Mon 7a. It is shown wherever a person reads who
// is on call — the calendar, the day sheet, On Call Today and "On call now",
// Mine, the calendar files. Counts, Schedule Warnings, trades and the generator
// keep the weekend surgeon; Stats → Billing splits the Sunday's 2 units by the
// hours each holds (weekBillingUnits, 2026-12-04). Only the Sunday of the week's own dates,
// with no holiday coverage on it. A record may name its "from": once that is no
// longer the weekend surgeon (a trade, a re-publish), the handoff is ignored
// rather than handing someone else's Sunday on. Returns { to, from, at, hour }
// (from null when not stored) or null (none, or not valid). Pure.
function handoffOn(wk, ds) {
  const all = wk && wk.handoffs && typeof wk.handoffs === "object" ? wk.handoffs : null;
  const h = all ? all[ds] : null;
  if (!h || typeof h !== "object" || typeof h.to !== "string" || !h.to) return null;
  const m = /^(\d{2}):00$/.exec(String(h.at || ""));
  const hour = m ? Number(m[1]) : NaN;
  return hour >= 8 && hour <= 23 ? { to: h.to, from: typeof h.from === "string" && h.from ? h.from : null, at: m[1] + ":00", hour } : null;
}
// An hour in the app's own style (SHIFT_TIMES writes "7a", "5p"): 12 → "12p", 8 → "8a", 23 → "11p".
function hourLabel(hour) { const h = ((Number(hour) % 24) + 24) % 24; return `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "a" : "p"}`; }

// Who actually holds each date of one week, slot by slot (2026-10-02). This
// is the calendar's rule: calData in index-source.html is the reference, and
// sync-guards section X proves the two agree on every live week. For each of
// the 7 dates:
//   svc      Mon–Fri daytime service: the date's override, else the dayCall
//   sat      the service Saturday 24h, by the same rule
//   night    the Mon–Thu night holder (nightKey "mon".."thu")
//   wkndFri  the weekend's Friday night; wkndSun its Sunday 24h
//   cover    the holidayCoverage entry on that date, if any
// A date with ANY holidayCoverage entry (any type, swaps and backup weeks
// included) drops every regular slot, and the entry's surgeon holds it 7a–7a.
// Billing's exclusions are billing-only: backup weeks and entries naming no
// coverer in weekBillingUnits (weekBillingDetail), and swaps too in the by-date
// weekBillingCredits. covers lists every entry, including one dated outside
// the week, because the calendar draws those too. Service slots exist only
// when the week has a dayCall, as on the calendar. A Sunday the week hands off
// (handoffOn) also carries handoff: { from, to, at, hour } — from is the
// weekend surgeon, whom wkndSun still names. Pure: no clock, no state.
function weekHolders(mondayStr, wk) {
  const w = wk || {};
  const hc = w.holidayCoverage || {};
  const ovr = w.dayCallOverrides || {};
  const n = w.nights || {};
  const mon = parse(mondayStr);
  const covers = Object.entries(hc).filter(([, c]) => !!c).map(([ds, c]) => ({
    ds, sid: c.surgeonId || null, label: c.name || "", type: c.type || null, holiday: c.holiday || null,
  }));
  const days = [0, 1, 2, 3, 4, 5, 6].map(i => {
    const ds = fmt(addD(mon, i));
    const day = { ds, i, svc: null, sat: null, night: null, nightKey: null, wkndFri: null, wkndSun: null, cover: covers.find(c => c.ds === ds) || null };
    if (hc[ds]) return day;
    if (w.dayCall && i <= 4) day.svc = ovr[ds] || w.dayCall;
    if (w.dayCall && i === 5) day.sat = ovr[ds] || w.dayCall;
    if (i <= 3 && n[NIGHT_KEYS[i]]) { day.night = n[NIGHT_KEYS[i]]; day.nightKey = NIGHT_KEYS[i]; }
    if (n.wknd && i === 4) day.wkndFri = n.wknd;
    if (n.wknd && i === 6) day.wkndSun = n.wknd;
    const ho = i === 6 && day.wkndSun ? handoffOn(w, ds) : null;
    if (ho && ho.to !== day.wkndSun && (!ho.from || ho.from === day.wkndSun)) day.handoff = { from: day.wkndSun, to: ho.to, at: ho.at, hour: ho.hour };
    return day;
  });
  return { mondayStr, isBackup: !!w.isBackup, days, covers };
}

// Who holds the OVERNIGHT of date ds in a published schedule, by weekHolders'
// rule: a holiday 24h row, else the Mon–Thu night, Fri / Sun the weekend, Sat
// the service week (or its single-day override). null for nobody / no week.
function overnightHolderOn(schedule, ds) {
  const x = parse(ds), dow = x.getDay(), mStr = fmt(addD(x, dow === 0 ? -6 : 1 - dow));
  const wk = schedule && schedule[mStr];
  if (!wk) return null;
  const day = weekHolders(mStr, wk).days[(dow + 6) % 7];
  if (day.cover) return day.cover.sid || null;
  return day.night || day.wkndFri || day.sat || day.wkndSun || null;
}

// Is slot `slot` of the week a hidden copy (review D8, 2026-12-05)? By
// weekHolders' rule, a date with a holidayCoverage entry drops every regular
// slot, and a single-day override takes a service day. So the slot's holder
// may appear on none of its dates:
//   a Mon–Thu night on a date with a holiday row,
//   a weekend whose Friday and Sunday both have one,
//   a service week none of whose Mon–Sat days shows its surgeon.
// That holder works none of it, so the swap tool and trades never trade such a
// slot: one tap gave its holder a colleague's real night for it (the hidden
// New Year's Eve night of 2026-12-28's week). false for no week or no holder. Pure.
function slotHidden(mondayStr, wk, slot) {
  const w = wk || {};
  const holder = slot === "dayCall" ? w.dayCall : w.nights && w.nights[slot];
  if (!holder) return false;
  const days = weekHolders(mondayStr, w).days;
  if (slot === "dayCall") return !days.slice(0, 6).some(d => (d.i === 5 ? d.sat : d.svc) === holder);
  if (slot === "wknd") return days[4].wkndFri !== holder && days[6].wkndSun !== holder;
  const i = NIGHT_KEYS.indexOf(slot);
  return i >= 0 && days[i].night !== holder;
}

// The overnights a slot really gives its holder, by weekHolders' rule (release
// D2, DAV's review of release D, 2026-12-05):
//   a Mon–Thu night   its own date;
//   the weekend       its Friday and its Sunday;
//   the service week  its Saturday 24h.
// Each counts only where the calendar shows the slot's holder on it: a date with
// a holiday 24h row is the row's surgeon's, and a single-day override takes a
// service day. [] for no week or no holder. Pure.
function slotOvernights(mondayStr, wk, slot) {
  const w = wk || {};
  const holder = slot === "dayCall" ? w.dayCall : w.nights && w.nights[slot];
  if (!holder) return [];
  const days = weekHolders(mondayStr, w).days;
  if (slot === "dayCall") return days[5].sat === holder ? [days[5].ds] : [];
  if (slot === "wknd") return [days[4], days[6]].filter(d => (d.i === 4 ? d.wkndFri : d.wkndSun) === holder).map(d => d.ds);
  const i = NIGHT_KEYS.indexOf(slot);
  return i >= 0 && days[i].night === holder ? [days[i].ds] : [];
}

// Rule 2 (nobody works two overnights in a row) for `id` holding slot `slot`
// of week mondayStr in `schedule`, the schedule as the swap would leave it:
// the dates next to that slot's own overnights whose overnight the calendar
// shows as id's (overnightHolderOn: a holiday 24h row, a night, the weekend's
// Friday or Sunday, the service Saturday). [] when none.
// The slot-level pairs (generator.js HARD_BEND_KEYS) cannot see a holiday 24h
// row next to a night; this reads the calendar itself. Pure.
function overnightClashes(schedule, id, mondayStr, slot) {
  const own = slotOvernights(mondayStr, schedule && schedule[mondayStr], slot);
  const out = [];
  own.forEach(ds => [-1, 1].forEach(dd => {
    const x = fmt(addD(parse(ds), dd));
    if (!own.includes(x) && !out.includes(x) && overnightHolderOn(schedule, x) === id) out.push(x);
  }));
  return out.sort();
}

// The dates of a service week or weekend that its holder does NOT work (release
// D2, DAV's review of release D): those taken by a holiday 24h row, or by a
// single-day override, each with who works it instead:
//   [{ ds, by, what }]   what = the row's label, or "service day".
// A swap of such a slot moves less than its label says. [] for a night (a
// covered night is hidden whole: slotHidden), no week or no holder. Pure.
function slotCoveredDates(mondayStr, wk, slot) {
  const w = wk || {};
  const holder = slot === "dayCall" ? w.dayCall : w.nights && w.nights[slot];
  if (!holder || (slot !== "dayCall" && slot !== "wknd")) return [];
  const days = weekHolders(mondayStr, w).days;
  const mine = (d) => (slot === "dayCall" ? (d.i === 5 ? d.sat : d.svc) : (d.i === 4 ? d.wkndFri : d.wkndSun)) === holder;
  const what = (c) => { const l = c.label || "holiday 24h"; return c.holiday && !l.includes(c.holiday) ? `${l} (${c.holiday})` : l; };
  return (slot === "dayCall" ? days.slice(0, 6) : [days[4], days[6]]).filter(d => !mine(d)).map(d => (d.cover
    ? { ds: d.ds, by: d.cover.sid || null, what: what(d.cover) }
    : { ds: d.ds, by: slot === "dayCall" ? (d.i === 5 ? d.sat : d.svc) : null, what: "service day" }));
}
// Those dates in words, for the swap options and their question.
// e.g. "Fri 1/1 is S1's New Year's Day 24h — not part of this swap."
// "" when there are none. nameOf(id) → a code.
function coveredSaid(list, nameOf) {
  const items = (Array.isArray(list) ? list : []).map(c => `${dayMonthLabel(c.ds)} is ${c.by ? `${nameOf(c.by)}'s ` : "the "}${c.what}`);
  return items.length ? `${items.join("; ")} — not part of this swap.` : "";
}

// The Calendar's day sheet (UX audit 2026-10-19): what one date holds, as
// plain lines. A tapped day shows these; an iPhone never shows the cells'
// title tooltips, and a cell has no room for hours or coverage notes.
// Who holds what is weekHolders' rule (the calendar's own; sync-guards X1),
// so the lines name exactly the holders the cell draws for that date —
// a holiday entry stored in a neighbouring week included, since the
// calendar draws it on its date too. Hours come from SHIFT_TIMES (config.js)
// with the leading day dropped (the sheet is headed with its date): service
// "7a–5p", the service Saturday "7a–Sun 7a", a night "5p–7a", the weekend's
// Friday "5p–Sat 7a" and its Sunday "7a–Mon 7a". A holiday entry shows the
// hours stored with it; an APP shift is 7a–7a on a Sat or Sun and 5p–7a on
// a weekday (the rule of buildAppICSEvents and the On Call Today banner).
// Each line is { slot, sid, backup, label, who, hours, note, holiday, text }:
//   slot    cover | svc | sat | night | wkndFri | wkndSun | app | fierce | fierceBkp
//   sid     the holder's id (the APP's id for "app"); null for an unassigned
//           cover and the two Fierce lines
//   backup  the week is a Fierce primary week, the group is backup (the cell's "B")
//   text    e.g. "Service week: ARW (7a–5p)", "Labor Day 24h: RPC (7a–7a)"
// opts = { appShifts, nameOf }. Pure: no clock, no state.
function dayDetailLines(schedule, ds, opts) {
  const o = opts || {};
  const nameOf = typeof o.nameOf === "function" ? o.nameOf : (id => id);
  const sched = schedule || {};
  const x = parse(ds), dow = x.getDay(), mStr = fmt(addD(x, dow === 0 ? -6 : 1 - dow));
  const T = typeof SHIFT_TIMES === "object" && SHIFT_TIMES ? SHIFT_TIMES : {};
  const hrs = (seg) => String(seg || "").replace(/^\S+\s+/, ""); // "Tue 5p–7a" → "5p–7a"
  const [svcSeg, satSeg] = String(T.dayCall || "").split(" + ");
  const [friSeg, sunSeg] = String(T.wknd || "").split(" & ");
  const lines = [];
  const add = (slot, sid, backup, label, hours, extra) => {
    const fierce = slot === "fierce" || slot === "fierceBkp";
    const line = Object.assign({ slot, sid: sid || null, backup: !!backup, label: label + (backup ? " (backup)" : ""),
      who: fierce ? null : sid ? nameOf(sid) : "Unassigned", hours: hours || "", note: "", holiday: null }, extra || {});
    line.text = fierce ? line.label : `${line.label}: ${line.who}${line.hours ? ` (${line.hours})` : ""}${line.note ? ` — ${line.note}` : ""}`;
    lines.push(line);
  };
  // A holiday or coverage entry dated ds, from whichever week stores it
  Object.keys(sched).sort().forEach(m => {
    const w = sched[m];
    if (!w || typeof w !== "object" || !/^\d{4}-\d{2}-\d{2}$/.test(m)) return;
    weekHolders(m, w).covers.filter(c => c.ds === ds).forEach(c => {
      const label = c.type === "swap" ? (c.label || "Coverage") : `${holidayTitleName(c)} 24h`;
      const stored = String(((w.holidayCoverage || {})[ds] || {}).hours || "");
      // "Memorial Day 24h" needs no second "(24h)"; "7a–7a", or a swap's "24h", is shown
      add("cover", c.sid, w.isBackup, label, /24h$/.test(label) && stored.trim() === "24h" ? "" : stored, { holiday: c.holiday || c.label || "" });
    });
  });
  const wk = sched[mStr];
  if (wk && typeof wk === "object") {
    const day = weekHolders(mStr, wk).days[(dow + 6) % 7];
    const bk = !!wk.isBackup;
    const ovr = (wk.dayCallOverrides || {})[ds];
    const note = ovr && wk.dayCall && ovr !== wk.dayCall ? `covering ${nameOf(wk.dayCall)}'s service week` : "";
    if (day.svc) add("svc", day.svc, bk, note ? "Service day" : "Service week", hrs(svcSeg), { note });
    if (day.sat) add("sat", day.sat, bk, note ? "Service day" : "Service week", hrs(satSeg), { note });
    if (day.night) add("night", day.night, bk, "Night", hrs(T[day.nightKey]));
    if (day.wkndFri) add("wkndFri", day.wkndFri, bk, "Weekend", hrs(friSeg));
    // A handed-off Sunday reads as its two halves: "Weekend: KJH (7a–12p) — then DJA",
    // "Weekend: DJA (12p–Mon 7a) — from KJH" (handoff "from" / "to" on each line)
    const ho = day.handoff, [sunA, sunB] = hrs(sunSeg).split("–");
    if (day.wkndSun && ho) {
      add("wkndSun", ho.from, bk, "Weekend", `${sunA}–${hourLabel(ho.hour)}`, { note: `then ${nameOf(ho.to)}`, handoff: "from" });
      add("wkndSun", ho.to, bk, "Weekend", `${hourLabel(ho.hour)}–${sunB}`, { note: `from ${nameOf(ho.from)}`, handoff: "to" });
    } else if (day.wkndSun) add("wkndSun", day.wkndSun, bk, "Weekend", hrs(sunSeg));
  }
  const aid = (o.appShifts || {})[ds];
  if (aid) add("app", aid, false, "APP", dow === 0 || dow === 6 ? "7a–7a" : "5p–7a");
  if (wk && wk.isBackup) add("fierce", null, false, "Fierce Primary week — the group is backup");
  if (wk && wk.isFierceBackup) add("fierceBkp", null, false, "Fierce Backup week");
  return lines;
}

// Who is on call RIGHT NOW (UX audit 2026-10-19). The On Call Today banner
// reads only today's date, so between midnight and 7a it named TONIGHT's
// holder instead of the one on call since last evening. The handover hours
// are weekHolders' slots (SHIFT_TIMES in config.js gives the same hours):
//   before 7a    the PREVIOUS date's overnight, overnightHolderOn's rule: a
//                holiday 24h on that date, else its Mon–Thu night, the Fri
//                night or Sun 24h weekend leg, or the service Saturday 24h
//   7a – 5p      today: a holiday 24h, else Mon–Fri the daytime service
//                holder (the date's override, else the dayCall) until 5p;
//                Sat the service Saturday 24h, Sun the weekend's Sunday 24h
//   5p – 12a     today's overnight, overnightHolderOn's rule again
// Every overnight and 24h slot runs to 7a. Returns { sid, slot, until, backup }
// with until "7a" or "5p", or null when nobody holds that window (no week
// entry, a blank slot, an unassigned holiday). The weekend's two legs say
// which leg (review fix): "Weekend (Fri night)" (Fri 5p–Sat 7a) and "Weekend
// (Sun)" (Sun 7a–Mon 7a) — before 7a on a Saturday the banner's own WEEKEND
// chip names the service Saturday's holder, so a bare "Weekend" read as two
// people holding one slot. backup is true in a Fierce Primary (isBackup) week:
// Fierce holds first call and this holder is DSG's backup (onCallNowText says
// so). The hours are CENTRAL hours (review fix): the date and the hour come
// from centralClock, so a phone in another time zone names the same holder;
// now is passed in, so there is no clock here.
function onCallNow(schedule, now) {
  const c = centralClock(now);
  if (!c) return null;
  const h = c.h;
  const x = parse(h < 7 ? fmt(addD(parse(c.ds), -1)) : c.ds), dow = x.getDay(), mStr = fmt(addD(x, dow === 0 ? -6 : 1 - dow));
  const wk = schedule && schedule[mStr];
  if (!wk) return null;
  const day = weekHolders(mStr, wk).days[(dow + 6) % 7];
  const svc = (sid) => (sid === wk.dayCall ? "Service Week" : "Service Day");
  let sid = null, slot = "", until = "7a";
  if (day.cover) { sid = day.cover.sid; slot = day.cover.type === "swap" ? (day.cover.label || "Coverage") : `${holidayTitleName(day.cover)} 24h`; }
  else if (h >= 7 && h < 17 && day.i <= 4) { sid = day.svc; slot = svc(sid); until = "5p"; }
  else if (day.night) { sid = day.night; slot = SHIFT_LABELS[day.nightKey]; }
  else if (day.wkndFri) { sid = day.wkndFri; slot = `${SHIFT_LABELS.wknd} (Fri night)`; }
  else if (day.wkndSun) { sid = day.wkndSun; slot = `${SHIFT_LABELS.wknd} (Sun)`; }
  else if (day.sat) { sid = day.sat; slot = `${svc(day.sat)} (Sat 24h)`; }
  // A handed-off Sunday: the weekend surgeon until the handoff hour, then the
  // other surgeon to Mon 7a (before 7a this reads Sunday's overnight: theirs)
  const ho = day.handoff;
  if (ho && sid === ho.from && day.i === 6) { if (h < 7 || h >= ho.hour) sid = ho.to; else until = hourLabel(ho.hour); }
  return sid ? { sid, slot, until, backup: !!wk.isBackup } : null;
}

// The Central (America/Chicago) wall clock of an instant (review fix
// 2026-10-19): the 7a / 5p handovers are Central hours — the schedule, the
// .ics ("Times are Central") and the hospital run on them — so a phone in
// another zone must not apply them at its own hours. formatToParts with a
// timeZone, as silvis-feed.js's sfCentralDay; one formatter, made on first
// use. Returns { ds: "YYYY-MM-DD", h: 0–23 }, or null for no instant or a bad
// one. Where Intl can't name the zone (a very old browser) it falls back to
// the device's own clock, as the app read it before. No clock is read here.
let _centralClockFmt = null;
function centralClock(now) {
  if (!now || typeof now.getTime !== "function" || isNaN(now.getTime())) return null;
  try {
    if (!_centralClockFmt) _centralClockFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
    const parts = _centralClockFmt.formatToParts(now);
    const get = (k) => (parts.find(p => p.type === k) || {}).value;
    const ds = `${get("year")}-${get("month")}-${get("day")}`, h = Number(get("hour")) % 24; // (an engine that ignores hourCycle says "24" at midnight)
    if (/^\d{4}-\d{2}-\d{2}$/.test(ds) && h >= 0 && h <= 23) return { ds, h };
  } catch (e) { /* the device clock, below */ }
  return { ds: fmt(now), h: now.getHours() };
}

// The On Call Today banner's window key (review fix 2026-10-19): the Central
// date plus a / b / c for before 7a, 7a–5p and from 5p — onCallNow's answer
// can change only when this does, so the banner's minute tick re-renders on a
// new key and never misses a handover, in any time zone. "" for no instant.
// Given the schedule, a handed-off Sunday (handoffOn) also changes the key at
// its hour, so the line moves to the taker then, not at 5p.
function onCallWindowKey(now, schedule) {
  const c = centralClock(now);
  if (!c) return "";
  const x = parse(c.ds), wk = schedule && x.getDay() === 0 ? schedule[fmt(addD(x, -6))] : null;
  const ho = wk ? weekHolders(fmt(addD(x, -6)), wk).days[6].handoff : null;
  return c.ds + (c.h < 7 ? "a" : c.h < 17 ? "b" : "c") + (ho && c.h >= ho.hour ? "h" : "");
}

// The banner's top line for onCallNow's answer and the holder's name (review
// fix 2026-10-19). In a Fierce Primary (isBackup) week Fierce holds first
// call: DSG's holder is the BACKUP, so the line says so, with a yellow mark —
// never the green "On call now". null when there is nothing to name.
function onCallNowText(callNow, name) {
  if (!callNow || !name) return null;
  return callNow.backup
    ? { backup: true, text: `🟡 DSG backup now: ${name} — ${callNow.slot} (Fierce is primary), until ${callNow.until}` }
    : { backup: false, text: `🟢 On call now: ${name} — ${callNow.slot}, until ${callNow.until}` };
}

// The APP on call at an instant (UX audit 2026-11-01, QW2). The On Call Today
// card reads only today's APP, so after midnight it dropped the APP whose
// overnight runs to 7a — and named tonight's, who starts at 5p, as if on now.
// An APP shift's hours are the app's own (buildAppICSEvents, the day sheet,
// the card): a weekday's runs 5p → 7a the next morning, a Saturday's or
// Sunday's 7a → 7a. So, at CENTRAL hours (centralClock, as onCallNow):
//   before 7a    the PREVIOUS date's APP, until 7a (lastNight: true)
//   7a – 5p      Sat / Sun that date's APP; Mon–Fri nobody
//   from 5p      that date's APP, until 7a
// appShifts maps a date to an APP id, as calData reads it. Returns { aid, ds,
// until: "7a", lastNight } — ds the shift's own date — or null when no APP
// holds that hour (no shift, a weekday daytime, no instant). now is passed in,
// so there is no clock here.
function appOnCallNow(appShifts, now) {
  const c = centralClock(now);
  if (!c) return null;
  const x = parse(c.ds), dow = x.getDay();
  const ds = c.h < 7 ? fmt(addD(x, -1)) : dow === 0 || dow === 6 || c.h >= 17 ? c.ds : null;
  const aid = ds && appShifts && typeof appShifts === "object" ? appShifts[ds] : null;
  return typeof aid === "string" && aid ? { aid, ds, until: "7a", lastNight: c.h < 7 } : null;
}

// Why a calendar month is blank (UX audit, 2026-10-18). A month with no
// surgeon call looks the same whether nothing loaded or the month is simply
// not published yet, so the Calendar tab asks this for the month it shows
// (month is 0-based, like Date) and says which. A week counts for the month
// when any of its 7 days (Mon–Sun) falls in it AND it holds a dayCall, any
// night, or a holidayCoverage entry; a week entry holding none of these does
// not count, and does not widen the range either.
//   { kind: "empty" }                  no weeks at all (a failed or empty read)
//   { kind: "ok" }                     the month has a counting week
//   { kind: "unscheduled", from, to }  it has none: from = the first counting
//                                      week's Monday, to = the last one's
//                                      Sunday (both null when no week counts)
// Only YYYY-MM-DD keys are weeks, read in date order. Pure: no clock, no state.
function calMonthStatus(schedule, year, month) {
  const keys = Object.keys(schedule || {}).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  if (!keys.length) return { kind: "empty" };
  const first = fmt(new Date(year, month, 1)), last = fmt(new Date(year, month + 1, 0));
  const holds = (w) => !!w && (!!w.dayCall || Object.values(w.nights || {}).some(Boolean) || Object.values(w.holidayCoverage || {}).some(Boolean));
  const counted = keys.filter(k => holds(schedule[k]));
  if (counted.some(k => k <= last && fmt(addD(parse(k), 6)) >= first)) return { kind: "ok" };
  if (!counted.length) return { kind: "unscheduled", from: null, to: null };
  return { kind: "unscheduled", from: counted[0], to: fmt(addD(parse(counted[counted.length - 1]), 6)) };
}

// The weeks of a calendar month, for the Manual Adjustments week picker (UX
// audit 2026-10-19): every week (Mon–Sun) holding a day of the month, as its
// Monday "YYYY-MM-DD", in order — from the Monday of the week holding the 1st,
// which may be in the previous month (October 2026 starts with Sep 28), through
// the last Monday on or before the month's last day. The picker listed only the
// weeks whose Monday fell in the month, so the week of Sep 28 – Oct 4 could not
// be picked from October. month is 0-based, like Date. Pure: no clock, no state.
function calMonthWeekMondays(year, month) {
  const out = [], last = new Date(year, month + 1, 0);
  for (let m = monOf(new Date(year, month, 1)); m <= last; m = addD(m, 7)) out.push(fmt(m));
  return out;
}

// ═══ HOLIDAY PAIRS — who takes which holiday each year (owner 2026-10-13) ═══
// FAK (the Christmas surgeon) takes Christmas Eve + Christmas Day, both slots,
// every year — his major and his minor; the app sets that card itself. Every
// other partner takes ONE minor a year (Memorial Day, July 4th, Labor Day —
// 6 slots for 6 partners) and at most ONE major (New Year's, Thanksgiving —
// 4 slots for 6, so two sit out a major each year, and get one the next).
// The rest rotates. One group at a time (major, minor), every assignment of
// partners to its A / B slots is ranked, in order:
//   1. nobody on time off for the dates their role holds (unavailable)
//   2. nobody on two holidays of the group
//   3. nobody sits out the group two years running (who sat out last year
//      gets one this year)
//   4. nobody gets the same holiday as last year; 5. as two years ago
//   5b. a year already stored AFTER this one (re-generating): not the holiday
//      someone has there, and nobody without a major in both years
//   6. no two partners paired on two cards in the same year
//   7. the holiday each partner has had least often
//   8. who gets one: the shortest run of years with one, ending last year
//      (a major, a major, then a year off — the 3-year cycle)
//   9. then the lower lifetime rate of the group (rate, tenure-normalized)
//  10. new pairings: not the same pair on the same holiday before, nor a
//      pair from the last two years
//  11. the A / B role each has had less often
//   then a random pick among equals (random).
// o = { year, holidays: [{ name, date, type }] to plan (not Christmas),
//       partners: [ids], history: holidayAssignments (only years < year are
//       read), fixed: [{ name, type, surgeonA, surgeonB }] already set this
//       year (they count), unavailable(id, hol, role), rate(id, type), random }
// → { picks: { [name]: { surgeonA, surgeonB } }, notes: [plain words], cost: { major, minor } }
// A year already stored AFTER this one (re-generating) is checked too: the
// notes say what the new picks break against it.
function planHolidayPairs(o) {
  const year = Number(o.year), hist = o.history || {}, rnd = o.random || Math.random;
  const unavailable = o.unavailable || (() => false), rate = o.rate || (() => 0);
  const partners = (o.partners || []).filter(Boolean), fixed = o.fixed || [];
  const yearArr = (y) => Array.isArray(hist[String(y)]) ? hist[String(y)] : null;
  const heldMemo = {};
  const heldIn = (y) => { // { id: [{ name, type, role }] } — a collapsed A = B pair is ONE holiday
    if (heldMemo[y]) return heldMemo[y];
    const m = {};
    (yearArr(y) || []).forEach(h => {
      if (!h || !h.name) return;
      const add = (id, role) => { if (id) (m[id] = m[id] || []).push({ name: h.name, type: h.type, role }); };
      add(h.surgeonA, "A"); if (h.surgeonB !== h.surgeonA) add(h.surgeonB, "B");
    });
    return (heldMemo[y] = m);
  };
  const past = Object.keys(hist).map(Number).filter(y => Number.isFinite(y) && y < year);
  const nameCt = {}, roleCt = {}, run = {};
  const pairKey = (a, b) => a < b ? a + "|" + b : b + "|" + a;
  const pairsOf = (arr) => (arr || []).filter(h => h && h.surgeonA && h.surgeonB && h.surgeonA !== h.surgeonB).map(h => ({ name: h.name, k: pairKey(h.surgeonA, h.surgeonB) }));
  const pairHol = {}; past.forEach(y => pairsOf(yearArr(y)).forEach(({ name, k }) => { pairHol[name + "#" + k] = (pairHol[name + "#" + k] || 0) + 1; }));
  const pairY1 = new Set(pairsOf(yearArr(year - 1)).map(x => x.k)), pairY2 = new Set(pairsOf(yearArr(year - 2)).map(x => x.k));
  const pairNow = new Set(pairsOf(fixed).map(x => x.k)); // this year's cards so far (presets, then the major group's picks)
  const pairCost = (a, b, name) => { const k = pairKey(a, b); return 3 * (pairHol[name + "#" + k] || 0) + (pairY1.has(k) ? 2 : 0) + (pairY2.has(k) ? 1 : 0); };
  partners.forEach(id => { nameCt[id] = {}; roleCt[id] = { major: { A: 0, B: 0 }, minor: { A: 0, B: 0 } }; run[id] = { major: 0, minor: 0 }; });
  past.forEach(y => { const m = heldIn(y); partners.forEach(id => (m[id] || []).forEach(x => {
    nameCt[id][x.name] = (nameCt[id][x.name] || 0) + 1;
    if (roleCt[id][x.type]) roleCt[id][x.type][x.role]++;
  })); });
  partners.forEach(id => ["major", "minor"].forEach(t => {
    let k = 0; for (let y = year - 1; yearArr(y); y--) { if ((heldIn(y)[id] || []).some(x => x.type === t)) k++; else break; }
    run[id][t] = k;
  }));
  const hasLast = !!yearArr(year - 1), Y1 = heldIn(year - 1), Y2 = heldIn(year - 2), hasNext = !!yearArr(year + 1), YN = heldIn(year + 1);
  const had = (m, id, name) => (m[id] || []).some(x => x.name === name);
  const satOutLast = (id, t) => hasLast && !(Y1[id] || []).some(x => x.type === t);
  const picks = {}, notes = [], cost = {};
  const nm = o.nameOf || ((id) => id);
  ["minor", "major"].forEach(type => { // minors first: the tighter group (one each) — the majors then avoid its pairs
    const hols = (o.holidays || []).filter(h => h && h.type === type && h.name !== "Christmas Day");
    if (!hols.length || !partners.length) return;
    const fixedUse = {};
    fixed.filter(h => h && h.type === type).forEach(h => [h.surgeonA, h.surgeonB].filter((v, i, a) => v && a.indexOf(v) === i).forEach(id => { fixedUse[id] = (fixedUse[id] || 0) + 1; }));
    const slots = []; hols.forEach((h, hi) => { slots.push({ hi, role: "A" }); slots.push({ hi, role: "B" }); });
    const order = partners.slice();
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
    // additive per (slot, partner): [unavailable, same as last year, as two years ago, times had it, role had, as the stored next year]
    const add = slots.map(({ hi, role }) => { const h = hols[hi], r = {}; order.forEach(id => {
      r[id] = [unavailable(id, h, role) ? 1 : 0, had(Y1, id, h.name) ? 1 : 0, had(Y2, id, h.name) ? 1 : 0, nameCt[id][h.name] || 0, (roleCt[id][type] || {})[role] || 0, had(YN, id, h.name) ? 1 : 0];
    }); return r; });
    const score = (cur) => {
      const use = Object.assign({}, fixedUse);
      let un = 0, r1 = 0, r2 = 0, sp = 0, rl = 0, nx = 0;
      cur.forEach((id, k) => { const a = add[k][id]; un += a[0]; r1 += a[1]; r2 += a[2]; sp += a[3]; rl += a[4]; nx += a[5]; use[id] = (use[id] || 0) + 1; });
      let multi = 0, sat2 = 0, runs = 0, rates = 0, pairs = 0, twice = 0;
      for (let k = 0; k + 1 < cur.length; k += 2) { pairs += pairCost(cur[k], cur[k + 1], hols[k >> 1].name); if (cur[k] !== cur[k + 1] && pairNow.has(pairKey(cur[k], cur[k + 1]))) twice++; }
      partners.forEach(id => {
        const u = use[id] || 0;
        if (u > 1) multi += u - 1;
        if (u === 0 && satOutLast(id, type)) sat2++;
        if (u === 0 && hasNext && !(YN[id] || []).some(x => x.type === type && x.name !== "Christmas Day")) nx++;
        if (u > 0 && !fixedUse[id]) { runs += run[id][type]; rates += Math.round((rate(id, type) || 0) * 1000); }
      });
      return [un, multi, sat2, r1, r2, nx, twice, sp, runs, rates, pairs, rl];
    };
    const cmp = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
    let best = null, bestV = null;
    const cur = new Array(slots.length), useP = Object.assign({}, fixedUse);
    // the first two tiers (time off, two in a group) only grow down a path: cut a branch already worse than the best
    const dfs = (k, unP, multiP) => {
      if (bestV && (unP > bestV[0] || (unP === bestV[0] && multiP > bestV[1]))) return;
      if (k === slots.length) { const v = score(cur); if (!bestV || cmp(v, bestV) < 0) { bestV = v; best = cur.slice(); } return; }
      for (const id of order) {
        if (slots[k].role === "B" && cur[k - 1] === id && order.length > 1) continue; // A ≠ B
        const u0 = useP[id] || 0;
        cur[k] = id; useP[id] = u0 + 1;
        dfs(k + 1, unP + add[k][id][0], multiP + (u0 >= 1 ? 1 : 0));
        useP[id] = u0;
      }
    };
    dfs(0, 0, partners.reduce((n, id) => n + Math.max(0, (fixedUse[id] || 0) - 1), 0));
    if (!best) return;
    cost[type] = bestV;
    hols.forEach((h, hi) => { picks[h.name] = { surgeonA: best[2 * hi], surgeonB: best[2 * hi + 1] }; if (best[2 * hi] !== best[2 * hi + 1]) pairNow.add(pairKey(best[2 * hi], best[2 * hi + 1])); });
    // plain words for anything the rules could not all have
    hols.forEach((h, hi) => ["A", "B"].forEach((role, j) => { const id = best[2 * hi + j];
      if (add[2 * hi + j][id][0]) notes.push(`${nm(id)} is on time off for ${h.name} ${year} (surgeon ${role}) — nobody else fit; change it with the swap controls`);
      if (add[2 * hi + j][id][1]) notes.push(`${nm(id)} has ${h.name} again (${year - 1} too) — no other way this year`); }));
    const use = Object.assign({}, fixedUse); best.forEach(id => { use[id] = (use[id] || 0) + 1; });
    const free = partners.filter(id => !fixedUse[id]);
    const oneEach = free.length <= slots.length, short = free.length < slots.length; // everyone gets one (the minors); someone must take two
    const offAll = (id) => slots.every((sl, k) => add[k][id][0]); // off for every date this group's roles hold
    const offNames = partners.filter(id => !use[id] && offAll(id)).map(nm);
    partners.forEach(id => {
      if ((use[id] || 0) > 1) notes.push(`${nm(id)} has two ${type} holidays in ${year} — ${short ? "not enough partners for one each" : (offNames.length ? offNames.join(", ") + " off on every " + type + " holiday" : "the others' time off")}`);
      if (!use[id] && !fixedUse[id] && oneEach) notes.push(`${nm(id)} has no ${type} holiday in ${year}${offAll(id) ? " — off on every " + type + " holiday date" : ""}`);
      else if (!use[id] && satOutLast(id, type)) notes.push(`${nm(id)} has no ${type} holiday in ${year} or ${year - 1}`);
    });
  });
  // a year already stored AFTER this one: what the new picks break against it
  const next = yearArr(year + 1);
  if (next) {
    const typeOf = {}; (o.holidays || []).concat(fixed).forEach(h => { if (h && h.name) typeOf[h.name] = h.type; });
    const mine = (id) => Object.keys(picks).filter(n => picks[n].surgeonA === id || picks[n].surgeonB === id)
      .concat(fixed.filter(h => h && (h.surgeonA === id || h.surgeonB === id)).map(h => h.name));
    const plannedMajor = Object.keys(picks).some(n => typeOf[n] === "major");
    partners.forEach(id => {
      const nowH = mine(id), nextH = next.filter(h => h && (h.surgeonA === id || h.surgeonB === id));
      nowH.forEach(n => { if (nextH.some(h => h.name === n)) notes.push(`${nm(id)} has ${n} in ${year} and in ${year + 1} (already stored) — re-generate ${year + 1} too`); });
      if (plannedMajor && !nowH.some(n => typeOf[n] === "major") && !nextH.some(h => h.type === "major" && h.name !== "Christmas Day"))
        notes.push(`${nm(id)} has no major in ${year} or in ${year + 1} (already stored) — re-generate ${year + 1} too`);
    });
  }
  return { picks, notes, cost };
}

// The holiday card's rotation checks (owner 2026-10-13) — one pure function
// the card renders. Each group's holders (A = B is ONE holiday: FAK's
// Christmas), duplicates within a group, who sits out a major, and the issues:
// a partner with no minor, FAK on another holiday, no major two years running,
// a holiday again from last year. A hand-written preset year is a fact: no
// rotation issues (preset).
// o = { assignments, prior (last year's cards), surgeons, fakId, year, preset, nameOf? }
function holidayRotationCheck(o) {
  const assignments = (o.assignments || []).filter(Boolean), prior = (o.prior || []).filter(Boolean), surgeons = o.surgeons || [], fakId = o.fakId || null, year = Number(o.year);
  const holders = (h) => [h.surgeonA, h.surgeonB].filter((v, i, a) => v && a.indexOf(v) === i);
  const nm = o.nameOf || ((id) => (surgeons.find(s => s.id === id) || {}).name || id);
  const group = (type, label) => {
    const seen = {}, dupes = [];
    assignments.filter(h => h.type === type).forEach(h => holders(h).forEach(sid => { if (seen[sid]) dupes.push({ surgeon: sid, hol1: seen[sid], hol2: h.name }); else seen[sid] = h.name; }));
    return { label, ok: dupes.length === 0, dupes, uniqueCount: Object.keys(seen).length, none: surgeons.filter(sg => sg.id !== fakId && !seen[sg.id]).map(sg => sg.id) };
  };
  const major = group("major", "Major"), minor = group("minor", "Minor"), issues = [];
  if (!o.preset) {
    minor.none.forEach(id => issues.push(`${nm(id)} has no minor holiday`));
    if (fakId) assignments.filter(h => h.name !== "Christmas Day" && holders(h).includes(fakId)).forEach(h => issues.push(`${nm(fakId)} is on ${h.name} (his holidays are Christmas Eve + Day)`));
    if (prior.length) {
      const hadMajor = new Set(prior.filter(h => h.type === "major").flatMap(holders));
      major.none.filter(id => !hadMajor.has(id)).forEach(id => issues.push(`${nm(id)} has no major in ${year - 1} or ${year}`));
      assignments.forEach(h => holders(h).forEach(id => { if (id !== fakId && prior.some(p => p.name === h.name && holders(p).includes(id))) issues.push(`${nm(id)} has ${h.name} again (${year - 1} too)`); }));
    }
  }
  return { major, minor, issues, preset: !!o.preset };
}

// A covered date's holiday name: the generator's own holiday field when it
// stored one, else the label without its trailing "24h" ("Labor Day 24h" → "Labor Day").
function holidayTitleName(cover) {
  return (cover && cover.holiday) || String((cover && cover.label) || "").replace(/\s*\(?24h\)?\s*$/i, "").trim() || "Holiday";
}

// "Mon 9/7" for a YYYY-MM-DD date (local, via parse).
function dayMonthLabel(ds) {
  const d = parse(ds);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}`;
}

// Mine tab dates (UX audit 2026-10-19). My Shifts headed each week with ISO
// dates ("2026-10-19 → 2026-10-25") and listed rows like "Tue Night 5p–7a"
// with no date, so a member had to work out which night was theirs; the
// header showed the Generate tab's setup window, not what is published.
// Pure: no clock, no state; dates are local, via parse.
//   monthDayLabel("2026-10-19")       → "Oct 19"
//   monthDayLabel("2026-12-27", true) → "Dec 27, 2026"
//   weekRangeLabel("2026-10-19")      → "Oct 19 – Oct 25" (the week's Monday → Sunday)
function monthDayLabel(ds, withYear) {
  const d = parse(ds);
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${d.getDate()}${withYear ? `, ${d.getFullYear()}` : ""}`;
}
function weekRangeLabel(mStr) {
  return `${monthDayLabel(mStr)} – ${monthDayLabel(fmt(addD(parse(mStr), 6)))}`;
}

// Mine's date style for every date on screen (UX audit 2026-11-01): the
// weekday and the month/day, "Mon 11/9", with the year when it isn't today's
// year ("Mon 1/4/2027": a date booked a year ahead must not read as next
// week), as Mine writes its vacation and no-call days. Requests, Stats, the
// toasts and questions, Generate and Schedule Warnings showed raw ISO dates,
// sometimes three formats in one card; raw "YYYY-MM-DD" now stays only in the
// CSV and calendar files.
//   mineDayLabel("2026-11-09", "2026-11-02")                 → "Mon 11/9"
//   mineDayLabel("2027-01-04", "2026-11-02")                 → "Mon 1/4/2027"
//   mineRangeLabel("2026-11-09", "2026-11-13", "2026-11-02") → "Mon 11/9 → Fri 11/13"
//   mineRangeLabel("2026-11-09", "2026-11-09", "2026-11-02") → "Mon 11/9" (one day)
// A value that isn't a date is shown as it is ("" for none). Pure: today is
// passed in; dates are local, via parse.
function mineDayLabel(ds, today) {
  const s = String(ds || "");
  if (!/^\d{4}-\d\d-\d\d$/.test(s)) return s;
  return s.slice(0, 4) === String(today || "").slice(0, 4) ? dayMonthLabel(s) : `${dayMonthLabel(s)}/${s.slice(0, 4)}`;
}
function mineRangeLabel(start, end, today) {
  return !end || end === start ? mineDayLabel(start, today) : `${mineDayLabel(start, today)} → ${mineDayLabel(end, today)}`;
}

// The time-off request form's one line under its dates (UX audit 2026-10-19),
// so the range is read back before it is sent. Days counted inclusive, by date.
//   rangeSummary("2026-12-14", "2026-12-18") → "5 days, Mon Dec 14 – Fri Dec 18"
//   rangeSummary("2026-12-14", "2026-12-14") → "1 day, Mon Dec 14"
//   across a new year each date carries its year ("Mon Dec 28, 2026 – Fri Jan 1, 2027")
// null while a date is missing or the end is before the start (the submit says why).
function rangeSummary(start, end) {
  if (!start || !end || end < start) return null;
  const a = parse(start), b = parse(end);
  const withYear = a.getFullYear() !== b.getFullYear();
  const day = (ds, d) => `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${monthDayLabel(ds, withYear)}`;
  const n = Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000) + 1;
  return n === 1 ? `1 day, ${day(start, a)}` : `${n} days, ${day(start, a)} – ${day(end, b)}`;
}

// One calendar for a date range (owner 2026-10-19: "when we pick dates in the
// calendar - we can pick the start date and then pick the end date in the same
// calendar and it will mark all the dates in between"). Every start/end pair
// was two native date boxes, an iPhone date wheel each; it is now ONE month
// calendar (DateRangeField in index-source.html). These are its rules. Pure:
// no clock (today is passed in), no state; dates are "YYYY-MM-DD" (string order
// is date order), local, via parse.
//
// rangeTap(start, end, tapped, phase, min) → { start, end, phase }: one tap.
//   phase "start": the tap begins a range (the first tap, or the one after a
//     finished range): start = end = tapped (a one-day range); the next tap
//     ends it (phase "end").
//   phase "end": the tap ends it — a later day is the end; an EARLIER day
//     makes the range tapped → the old start; the start again keeps a one-day
//     range. The tap after that begins a new range (phase "start").
//   phase "edit" (review fix 2026-10-19 — the 4 edits of an EXISTING range:
//     Setup's inline edit, My vacations, and the request edits): one tap
//     changes one end. A day BEFORE the start moves the start (the end
//     stays); the start or any later day moves the end (shortening or
//     extending). The phase stays "edit", so each tap adjusts again. (With
//     the add rule, one tap on the new last day of Oct 14 → Oct 23 began a
//     NEW one-day range, and Done + Save wrote Oct 21 → Oct 21.) A phase
//     "edit" without a whole range acts as "end" (a start) or "start" (none).
//   A day before min (the request forms: today) is not tappable — nothing
//   changes. A phase "end" with no start acts as phase "start".
//     rangeTap("", "", "2026-12-14", "start")                   → 12-14 → 12-14, "end"
//     rangeTap("2026-12-14", "2026-12-14", "2026-12-18", "end") → 12-14 → 12-18, "start"
//     rangeTap("2026-12-14", "2026-12-14", "2026-12-10", "end") → 12-10 → 12-14, "start"
//     rangeTap("2026-10-14", "2026-10-23", "2026-10-21", "edit") → 10-14 → 10-21, "edit"
//     rangeTap("2026-10-14", "2026-10-23", "2026-10-10", "edit") → 10-10 → 10-23, "edit"
function rangeTap(start, end, tapped, phase, min) {
  if (!tapped || (min && tapped < min)) return { start: start || "", end: end || "", phase: phase === "end" || phase === "edit" ? phase : "start" };
  if (phase === "edit" && start && end) return tapped < start ? { start: tapped, end, phase: "edit" } : { start, end: tapped, phase: "edit" };
  if ((phase !== "end" && phase !== "edit") || !start) return { start: tapped, end: tapped, phase: "end" };
  return tapped < start ? { start: tapped, end: start, phase: "start" } : { start, end: tapped, phase: "start" };
}

// rangeEditHint(start, today, min) → the line under the range while an
// existing range is being edited (phase "edit"): "Tap a new end date — or a
// day before Wed Oct 14 to move the start"; just "Tap a new end date" when no
// day before the start can be picked (min at or after it).
function rangeEditHint(start, today, min) {
  if (!start || (min && start <= min)) return "Tap a new end date";
  return `Tap a new end date — or a day before ${rangeDayLabel(start, today)} to move the start`;
}

// monthCells(year, month) → one month's grid, Sunday first (DAY_HDR, as the
// Calendar tab's calGrid): null for each blank before the 1st and after the
// last day, else the day's "YYYY-MM-DD"; whole weeks (a multiple of 7).
// month is 0-based, as Date's.
function monthCells(year, month) {
  const days = new Date(year, month + 1, 0).getDate(), first = new Date(year, month, 1).getDay();
  const c = [];
  for (let i = 0; i < first; i++) c.push(null);
  for (let d = 1; d <= days; d++) c.push(fmt(new Date(year, month, d)));
  while (c.length % 7) c.push(null);
  return c;
}

// A day as the range field writes it: "Mon Dec 14", with its year when that
// isn't today's year ("Fri Jan 1, 2027"). A value that isn't a date is shown as
// it is.
function rangeDayLabel(ds, today) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(ds || ""))) return String(ds || "");
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][parse(ds).getDay()]} ${monthDayLabel(ds, ds.slice(0, 4) !== String(today || "").slice(0, 4))}`;
}

// rangeLabel(start, end, today) → the range on the field (and in its sheet):
//   "Mon Dec 14 → Fri Dec 18 · 5 days"; one day: "Mon Dec 14 · 1 day";
//   a date outside today's year carries it: "Mon Dec 28 → Fri Jan 1, 2027 · 5 days".
//   Only a start: "Mon Dec 14 → …". "" with no start (the field's placeholder
//   shows). An end before the start is shown as it is, uncounted — the save
//   refuses it and says why. Days counted inclusive, by date (DST-proof).
function rangeLabel(start, end, today) {
  if (!start) return "";
  if (!end) return `${rangeDayLabel(start, today)} → …`;
  if (end < start || !/^\d{4}-\d\d-\d\d$/.test(start) || !/^\d{4}-\d\d-\d\d$/.test(end)) return `${rangeDayLabel(start, today)} → ${rangeDayLabel(end, today)}`;
  const a = parse(start), b = parse(end);
  const n = Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000) + 1;
  return n === 1 ? `${rangeDayLabel(start, today)} · 1 day` : `${rangeDayLabel(start, today)} → ${rangeDayLabel(end, today)} · ${n} days`;
}

// rangeSheetLine(start, end, phase, today) → the sheet's live line above the
// month: "Pick the start date" before a tap; "Mon Dec 14 → pick the end date"
// after the first (the day is a one-day range already — Done keeps it);
// otherwise the range, as rangeLabel writes it (phase "edit" too — its
// rangeEditHint is the line under it).
function rangeSheetLine(start, end, phase, today) {
  if (!start) return "Pick the start date";
  if (phase === "end") return `${rangeDayLabel(start, today)} → pick the end date`;
  return rangeLabel(start, end || start, today);
}

// The scheduler's trade builder (UX audit 2026-10-19). Who holds a week's
// shift, by the accept's own rule (acceptTradeRequest's holderIn: the service
// week's dayCall, else that night or the weekend); "" when no one does.
function tradeSlotHolder(schedule, mondayStr, shiftKey) {
  const wk = schedule && schedule[mondayStr];
  return (shiftKey === "dayCall" ? wk && wk.dayCall : wk && wk.nights && wk.nights[shiftKey]) || "";
}
// What the builder warns about before a trade is proposed: a leg whose giver
// doesn't hold it can never be accepted (the accept refuses it as out of date).
// t: { from, to, week, shift, returnWeek, returnShift }; nameOf(id) → a code.
function tradePickNotes(schedule, t, nameOf) {
  const notes = [], nm = (id) => (id ? nameOf(id) : "no one");
  if (t.from && t.week && t.shift) {
    const h = tradeSlotHolder(schedule, t.week, t.shift);
    if (h !== t.from) notes.push(`${nm(t.from)} doesn't hold the shift to give — ${nm(h)} does.`);
  }
  if (t.to && t.returnWeek && t.returnShift) {
    const h = tradeSlotHolder(schedule, t.returnWeek, t.returnShift);
    if (h !== t.to) notes.push(`${nm(t.to)} doesn't hold the return shift — ${nm(h)} does.`);
  }
  return notes;
}

// The date chip on a My Shifts row (role = the Mine builder's role object):
//   a Mon–Thu night  → its own date, "Tue 10/20" (shiftStartDate's rule)
//   the weekend      → the legs this surgeon holds (role.held), "Fri 10/23 + Sun 10/25";
//                      with no held list, both legs
//   the service week → the days held, as runs of consecutive days: "Mon 10/19 – Sat 10/24";
//                      a day someone else holds (a covered holiday) splits it, so the chip
//                      never spans it: "Mon 11/23 – Wed 11/25 + Sat 11/28" (review 2026-10-19);
//                      with no held list, Monday to Saturday
//   null for a dated role (a holiday 24h, a single service day: its detail
//   already starts with the date), an OFF week (the week header has it), and a
//   held list that is empty (every day covered by someone else; the detail says so).
function roleDateLabel(mStr, role) {
  const r = role || {};
  if (r.date || !r.shiftKey) return null;
  if (NIGHT_KEYS.includes(r.shiftKey)) return dayMonthLabel(shiftStartDate(mStr, r.shiftKey));
  const held = (offsets) => (Array.isArray(r.held) ? r.held.slice().sort() : offsets.map(i => fmt(addD(parse(mStr), i))));
  if (r.shiftKey === "wknd") {
    const legs = held([4, 6]);
    return legs.length ? legs.map(dayMonthLabel).join(" + ") : null;
  }
  if (r.shiftKey === "dayCall") {
    const runs = []; // [first, last] of each run of consecutive held days
    for (const d of held([0, 1, 2, 3, 4, 5])) {
      const run = runs[runs.length - 1];
      if (run && d <= run[1]) continue; // a day listed twice
      if (run && fmt(addD(parse(run[1]), 1)) === d) run[1] = d;
      else runs.push([d, d]);
    }
    return runs.length ? runs.map(([a, b]) => (a === b ? dayMonthLabel(a) : `${dayMonthLabel(a)} – ${dayMonthLabel(b)}`)).join(" + ") : null;
  }
  return null;
}

// The last date of the published schedule, for the Mine header ("Published
// through Jan 3, 2027"): the Sunday of the last week that holds any call — a
// dayCall, a night or a holidayCoverage entry, calMonthStatus's rule, so this
// header and the Calendar's "the published schedule runs … → …" agree. Only
// YYYY-MM-DD keys are weeks. null when no week counts. Pure: no clock, no state.
function publishedThrough(schedule) {
  const holds = (w) => !!w && (!!w.dayCall || Object.values(w.nights || {}).some(Boolean) || Object.values(w.holidayCoverage || {}).some(Boolean));
  const keys = Object.keys(schedule || {}).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && holds(schedule[k])).sort();
  return keys.length ? fmt(addD(parse(keys[keys.length - 1]), 6)) : null;
}

// The one question Generate & Publish asks before it starts (UX audit
// 2026-10-19): it used to run on the tap, and a publish notifies everyone, so
// one mis-tap published. Names the period (its first Monday through its last
// Sunday) and the number of weeks, warns when weeks of it are already
// published (publishWeeks' rule: a period Monday the schedule already holds
// is replaced) — "Both weeks" for a two-week period (review fix) — or when it
// has already started (its first Monday is before today: the app's own
// "started" rule, shiftStartDate(m) < today, as trades and swaps use), or is
// wholly over (its last Sunday is before today — review fix: republishing a
// finished period changes call history, counts and billing), and says who is
// notified. What it says is what doGenerateAndNotify does (review fix): a
// publish that goes straight through broadcasts the "Schedule Published"
// notice (the in-app notice and a device push) and the e-mail (sent by the
// server to everyone whose settings take schedule e-mails); a result that
// needs your OK — or that changed during the search — opens the preview
// instead, and Accept & Publish there (acceptPreview) sends no notice by
// itself: the Calendar then asks the scheduler whether to notify everyone
// (owner decision 2026-10-20 — said so here since the review fixes).
// The Calendar's ↻ Regenerate asks it too (UX audit 2026-11-01, QW4: one tap
// re-rolled and re-published the period, even one already over): the same
// period, the same weeks it replaces, the same warnings — only its first
// words and its last line differ (opts.regenerate), since it tells nobody by
// itself: once it has published, the Calendar offers 📣 Notify everyone.
//   mondays: the period's Mondays, as Dates or "YYYY-MM-DD"
//   opts:    { schedule: the published weeks by Monday, today: "YYYY-MM-DD",
//              regenerate: true for ↻ Regenerate }
// Pure: no clock, no state.
function publishConfirmText(mondays, opts) {
  const o = opts || {};
  const ms = (mondays || []).map(m => (typeof m === "string" ? m : fmt(m))).sort();
  const verb = o.regenerate ? "Regenerate and publish" : "Generate and publish";
  const notify = o.regenerate
    ? "Nobody is notified by itself: once it is published, the Calendar offers 📣 Notify everyone. If anything needs your OK, it opens in the preview on the Generate tab instead."
    : "If it publishes straight away, everyone is notified by push and email (per their notification settings). If anything needs your OK, the preview opens instead — after ✓ Accept & Publish there, you choose whether to notify everyone.";
  if (!ms.length) return `${verb} the schedule?\n\n${notify}`;
  const n = ms.length, first = ms[0], end = fmt(addD(parse(ms[n - 1]), 6));
  const sched = o.schedule || {};
  const k = ms.filter(m => sched[m]).length;
  const warn = [];
  if (k > 0) warn.push(n === 1 ? "⚠ This week is already published and will be replaced."
    : k === n ? `⚠ ${n === 2 ? "Both weeks" : `All ${n} weeks`} are already published and will be replaced.`
    : `⚠ ${k} of the ${n} weeks ${k === 1 ? "is" : "are"} already published and will be replaced.`);
  if (typeof o.today === "string" && end < o.today) warn.push("⚠ This whole period is already over — publishing it changes past call history, counts and billing.");
  else if (typeof o.today === "string" && first < o.today) warn.push("⚠ This period has already started.");
  return `${verb} ${monthDayLabel(first, true)} → ${monthDayLabel(end, true)} (${n} week${n === 1 ? "" : "s"})?\n\n${warn.length ? warn.join("\n") + "\n\n" : ""}${notify}`;
}

// A schedule period, said one way (UX audit 2026-10-19): its first Monday
// through its last Sunday (the last Monday + 6 days), with the year — once,
// at the end, when both ends share it.
//   periodLabel("2027-01-04", "2027-04-05") → "Jan 4 – Apr 11, 2027"
//   periodLabel("2026-11-16", "2027-02-15") → "Nov 16, 2026 – Feb 21, 2027"
// The "Schedule Published" e-mail, the office e-mail's prefill and Stats →
// This Period use it. They were built from the Generate tab's start month and
// year selects, which a start-Monday override leaves behind (the e-mail said
// "May – April 2026" for a Jan 4 – Apr 11, 2027 publish), with no end year.
// Mondays as Dates or "YYYY-MM-DD"; "" when either is missing.
// Pure: no clock, no state; dates are local, via parse.
function periodLabel(firstMonday, lastMonday) {
  const ds = (m) => (typeof m === "string" ? m : m ? fmt(m) : "");
  const first = ds(firstMonday), last = ds(lastMonday);
  if (!first || !last) return "";
  const end = fmt(addD(parse(last), 6));
  return `${monthDayLabel(first, first.slice(0, 4) !== end.slice(0, 4))} – ${monthDayLabel(end, true)}`;
}

// A span of dates said as periodLabel says a period (UX audit 2026-11-01), its
// two ends as they are — Stats → This year ("Jan 5, 2026 – Jan 3, 2027") and
// the APP table ("Jun 2, 2025 – Feb 20, 2027"):
//   dateSpanLabel("2026-11-02", "2027-01-03") → "Nov 2, 2026 – Jan 3, 2027"
//   dateSpanLabel("2026-05-04", "2026-08-09") → "May 4 – Aug 9, 2026"
//   dateSpanLabel("2026-11-02", "2026-11-02") → "Nov 2, 2026"
// "YYYY-MM-DD" ends; "" when either is missing. Pure: no clock, no state.
function dateSpanLabel(start, end) {
  if (!start || !end) return "";
  if (start === end) return monthDayLabel(start, true);
  return `${monthDayLabel(start, start.slice(0, 4) !== end.slice(0, 4))} – ${monthDayLabel(end, true)}`;
}

// What Stats says where its numbers would be (UX audit 2026-11-01): it told
// everyone "Generate a schedule first." — while the schedule was still
// loading, after its read failed, and to members, who can't generate. Now as
// Mine's empty state says it: still loading; the read failed; and only the
// scheduler is told to generate — everyone else that nothing is published
// (in This year, when other years' weeks are: nothing for this year yet).
//   o: { loaded (the blob), seeded / loadFailed (the schedule's own load, as
//        schedSync reports it), isScheduler, hasWeeks (any week at all),
//        scope ("ytd" = This year) }
// Pure: no clock, no state.
function statsEmptyText(o) {
  const x = o || {};
  if (!x.loaded || (!x.seeded && !x.loadFailed)) return "Loading the schedule…";
  if (x.loadFailed) return "The schedule didn't load — these numbers will show once it does.";
  if (x.isScheduler) return "Generate a schedule first.";
  return x.scope === "ytd" && x.hasWeeks ? "No schedule published for this year yet." : "No schedule published yet.";
}

// Where the Generate tab's period sits against the published schedule (UX
// audit 2026-10-19), for the line under its settings:
//   overlap — how many of the period's Mondays the schedule already holds
//             (publishConfirmText's rule: publishing replaces those weeks)
//   started — its first Monday is before today (the app's "started" rule)
//   over    — its last Sunday is before today
//   gap     — whole weeks between the last published week BEFORE the period
//             and its first Monday: 0 = it continues straight on; null = no
//             published week before it
//   after   — that last published week's Sunday ("YYYY-MM-DD"), or null
//   publishedMondays: the schedule's weeks ("YYYY-MM-DD"; other keys ignored)
//   periodMondays:    the period's Mondays, Dates or "YYYY-MM-DD"
// Pure: no clock, no state.
function periodSeam(publishedMondays, periodMondays, todayStr) {
  const out = { overlap: 0, started: false, over: false, gap: null, after: null };
  const ms = (periodMondays || []).map(m => (typeof m === "string" ? m : fmt(m))).sort();
  if (!ms.length) return out;
  const first = ms[0], end = fmt(addD(parse(ms[ms.length - 1]), 6));
  const pub = [...new Set((publishedMondays || []).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)))].sort();
  const inPeriod = new Set(ms);
  out.overlap = pub.filter(m => inPeriod.has(m)).length;
  if (typeof todayStr === "string") { out.started = first < todayStr; out.over = end < todayStr; }
  const before = pub.filter(m => m < first);
  if (before.length) {
    const last = before[before.length - 1];
    out.gap = Math.max(0, Math.round((parse(first) - parse(last)) / 6048e5) - 1); // (rounded: a DST week is an hour short or long)
    out.after = fmt(addD(parse(last), 6));
  }
  return out;
}

// The holidays in a period that have no holiday card (UX audit 2026-10-19):
// ONE check, for Setup → Setup Issues and the Generate tab's banner. A holiday
// counts when any day of it falls in the period (first Monday … last Sunday;
// New Year's runs Dec 31 → Jan 1). It has no card when its year's cards
// (holidayAssignments["YYYY"]) hold no entry for its date with a Surgeon A —
// and then the generator gives it no holiday 24h coverage (generator.js
// holidayCoverageMap reads only the cards). Every calendar year the period
// touches is looked up, and the year before (its New Year's ends on Jan 1);
// Setup's check used to look up the start year − 1, the start year and the
// end year, so a 56-week period from late December skipped the middle year.
//   getHolidays: generator.js's, passed in (the page loads helpers.js first)
// → [{ year, name, date }], by date.
function periodHolidayGaps(periodMondays, holidayAssignments, getHolidays) {
  const ms = (periodMondays || []).map(m => (typeof m === "string" ? m : fmt(m))).sort();
  if (!ms.length || typeof getHolidays !== "function") return [];
  const start = ms[0], end = fmt(addD(parse(ms[ms.length - 1]), 6));
  const cards = holidayAssignments || {};
  const out = [];
  for (let y = +start.slice(0, 4) - 1; y <= +end.slice(0, 4); y++) {
    let defs = [];
    try { const h = getHolidays(y); defs = [...h.major, ...h.minor]; } catch (e) { console.warn("Holiday preset lookup failed:", e); }
    defs.forEach(hol => {
      if (hol.date > end || (hol.endDate || hol.date) < start) return; // no day of it in the period
      const yr = Array.isArray(cards[String(y)]) ? cards[String(y)] : [];
      const card = yr.find(a => a && a.date === hol.date);
      if (!card || !card.surgeonA) out.push({ year: y, name: hol.name, date: hol.date });
    });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// The line a service week or weekend carries for a date someone else holds,
// e.g. "Mon 9/7 covered by RPC (Labor Day)". holderSid is who holds it; a swap
// names its own label; a single-day override has no parenthesis.
function coverNote(day, holderSid, nameOf) {
  const name = holderSid ? (typeof nameOf === "function" ? nameOf(holderSid) : holderSid) : "someone else";
  const why = day.cover ? ` (${day.cover.type === "swap" ? (day.cover.label || "coverage") : holidayTitleName(day.cover)})` : "";
  return `${dayMonthLabel(day.ds)} covered by ${name}${why}`;
}

/* ═══ TRADE MESSAGE COMPOSERS (2026-09-07) ═══
   ONE composition per trade event, shared by in-app, push, and email — so
   the three channels cannot drift (push reuses addNotification's message
   verbatim; email carries the composed string as data.detail).

   WHO GETS WHAT, proven at the accept-time apply (index-source.html
   ~2610-2616) AND confirmed against the first real member accept (trade #5,
   2026-09-07: the schedule_weeks row came back thu=s4 wed=s6):
     to_surgeon   receives  shift_key  @ week_monday
     from_surgeon receives  return_shift @ return_week
   Every date is composed through slotLabel → shiftStartDate, so a trade
   message can never print the week-Monday for a Thursday night (the defect
   these replace, and the same class PR #51 removed from the pickers).

   One-way trades are legitimate (scheduler emergency override) and carry
   null return fields — they degrade EXPLICITLY, never silently back into
   the old one-leg shape. */
function tradeLegsText(req, tense) {
  // tense: "takes" (accepted) | "would take" (proposed) | "would have taken" (declined)
  const gets = slotLabel(req.week_monday, req.shift_key);
  if (!req.return_week || !req.return_shift) {
    return `${req.to_surgeon_name} ${tense} ${gets} (one-way — no return shift)`;
  }
  const back = slotLabel(req.return_week, req.return_shift);
  return `${req.to_surgeon_name} ${tense} ${gets}; ${req.from_surgeon_name} ${tense} ${back}`;
}
/* The same two legs, said to the person reading them (UX audit 2026-10-19),
   for each row of Requests → Pending Trades. The surgeon who has to answer
   reads what they would take and what they would give; the proposer reads
   the mirror; anyone else (the scheduler on two colleagues' trade) reads
   tradeLegsText's line. Who gets what is the rule above: to_surgeon takes
   shift_key @ week_monday, from_surgeon takes return_shift @ return_week.
   Composed with slotLabel HERE, so the card adds no slotLabel call site to
   index-source.html (sync-guards L keeps its ledger). A one-way trade names
   its one leg only: the row's badge line right above already says
   "(one-way — no return shift)", so the row says it once (review
   2026-10-19); tradeLegsText keeps the suffix for the notifications. */
function tradeLegsFor(req, viewerId) {
  const gets = slotLabel(req.week_monday, req.shift_key);
  const oneWay = !req.return_week || !req.return_shift;
  const back = oneWay ? "" : slotLabel(req.return_week, req.return_shift);
  if (viewerId && viewerId === req.to_surgeon_id) {
    return oneWay ? `You'd take ${gets}` : `You'd take ${gets}; you'd give ${back}`;
  }
  if (viewerId && viewerId === req.from_surgeon_id) {
    return oneWay ? `You'd give ${gets}` : `You'd give ${gets}; you'd take ${back}`;
  }
  return oneWay ? `${req.to_surgeon_name} would take ${gets}` : tradeLegsText(req, "would take");
}
/* The SWAP family (2026-09-07), same doctrine as the trade composers above.
   executeTwoWaySwap's semantics, read off its own apply:
     the CANDIDATE (newName) takes targetShift @ targetMon
     the ORIGINAL holder (oldName) takes returnShift @ returnMon
   One-way swaps are a first-class feature here (the scheduler's emergency
   override), so they degrade explicitly rather than looking two-way.
   No leading "Shift swap —" label: the in-app title is already "Shift Swap"
   and the email header is "Schedule Change" — a label here would stutter
   against both, the defect caught in v16 by rendering the email body. */
function swapMsg(s) {
  const gets = slotLabel(s.targetMon, s.targetShift);
  if (!s.returnMon || !s.returnShift) {
    return `${s.newName} takes ${gets} (one-way — no return shift)`;
  }
  return `${s.newName} takes ${gets}; ${s.oldName} takes ${slotLabel(s.returnMon, s.returnShift)}`;
}
// The question asked before a two-way swap is made (review D10, 2026-12-05).
// One tap on a "↔" chip used to make it at once, and only the scheduler can
// undo one. Its first line is the decision — both legs, dated as swapMsg dates
// them — so a phone shows it without scrolling (DAV's review, release C); then
// any rule the swap bends (s.bends: lines, from findSwapSuggestions); then who
// is told: both people and the scheduler, in the app, by push and by e-mail.
// s.member adds that only the scheduler can undo it.
function swapAskText(s) {
  const lines = [`Swap? ${s.newName} takes ${slotLabel(s.targetMon, s.targetShift)}; ${s.oldName} takes ${slotLabel(s.returnMon, s.returnShift)}.`];
  // (release D2) what either leg leaves where it is — a date a holiday 24h row or an override holds (coveredSaid)
  const notes = Array.isArray(s.notes) ? s.notes.filter(Boolean) : [];
  if (notes.length) lines.push("", ...notes);
  const bends = Array.isArray(s.bends) ? s.bends.filter(Boolean) : [];
  if (bends.length) lines.push("", ...bends.map(b => `⚠ ${b}`));
  lines.push("", `${s.oldName}, ${s.newName} and the scheduler are told in the app, by push and by e-mail.${s.member ? " Only the scheduler can undo it." : ""}`);
  return lines.join("\n");
}
/* Cascade = the knock-on reassignment a trade forces on someone who was not
   party to it. Composed once and used for BOTH the in-app notification and
   the email that this PR adds (previously there was no email at all — the
   person with the least warning got the weakest notice). */
function cascadeMsg(c) {
  return `${slotLabel(c.week, c.shiftKey)} moved from ${c.fromName} to ${c.toName} due to a trade`;
}

function tradeProposeMsg(req) {
  return `${req.from_surgeon_name} proposed a trade: ${tradeLegsText(req, "would take")}`;
}
function tradeAcceptMsg(req) {
  return `${req.to_surgeon_name} accepted the trade: ${tradeLegsText(req, "takes")}`;
}
// byName (review fix 2026-10-19): who declined, when it was not the trade's
// recipient — a scheduler answering for them (the Requests tab's canAnswer).
// The audit line is the scheduler's, so its summary, the notice and the
// e-mail (which all carry this text) say "FAK declined the trade for RPC";
// without byName, or naming the recipient, the recipient declined.
function tradeDeclineMsg(req, byName) {
  const who = byName && byName !== req.to_surgeon_name ? `${byName} declined the trade for ${req.to_surgeon_name}` : `${req.to_surgeon_name} declined the trade`;
  return `${who}: ${tradeLegsText(req, "would have taken")}`;
}

// Dated slot label for pickers and rows where the WEEK is known (2026-09-06):
// composed THROUGH shiftStartDate, so a rendered date can never disagree with
// the validation that gates the same slot. SHIFT_LABELS stays context-free —
// this composes at the point a week is known, never mutates it.
//   dayCall  → "Service Wk of Sep 14"   (a week, not a single day)
//   mon..thu → "Thu Sep 17 — Night"
//   wknd     → "Wknd — Fri Sep 18"      (shift start, per shiftStartDate)
// Accepts the lock UI's legacy "dc" key (same normalization the lock
// applier does).
function slotLabel(mondayStr, shiftKey) {
  if (shiftKey === "dc") shiftKey = "dayCall";
  const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const d = parse(shiftStartDate(mondayStr, shiftKey));
  const md = `${MO[d.getMonth()].slice(0, 3)} ${d.getDate()}`;
  if (shiftKey === "dayCall") return `Service Wk of ${md}`;
  if (shiftKey === "wknd") return `Wknd — ${DOW[d.getDay()]} ${md}`;
  return `${DOW[d.getDay()]} ${md} — Night`;
}

/* ═══ Notices say the day (UX audit 2026-11-01) ═══
   A schedule change's notice read "Thu Night: DJA → RPC" in the bell and the
   push — which Thursday? — and its e-mail added only "week of 2026-12-14"; a
   two-shift e-mail said "multiple → open app for details"; the swap tool's
   reassignment said "Thu Night (wk of 2026-12-14)"; a request's notices said
   "2026-12-14 to 2026-12-18". Each change now names its own day, composed with
   slotLabel above (the labels the week editor shows, so a notice and the
   editor can't disagree): ONE composition per event for the bell, the push
   and the e-mail, as the trade composers do. Pure: no clock, no state; dates
   are local, via parse. */
// "Wed Dec 9": a date's weekday and day, as slotLabel writes them (no year).
function noticeDay(ds) {
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][parse(ds).getDay()]} ${monthDayLabel(ds)}`;
}
// One change of a week, said with its day. c.key is the slot ("dayCall",
// "mon" … "thu", "wknd"), or "override" / "app" with c.date (one day's
// service coverage / APP call):
//   "Service Wk of Dec 14", "Thu Dec 17 — Night", "Wknd — Fri Dec 18"
//   (slotLabel; its legacy "dc" too), "Service day Wed Dec 16", "APP Thu Dec 17"
// Anything else keeps the label it came with (c.slotLabel).
function changeSlotText(mondayStr, c) {
  if (c.key === "override") return `Service day ${noticeDay(c.date)}`;
  if (c.key === "app") return `APP ${noticeDay(c.date)}`;
  if (["dayCall", "dc", "mon", "tue", "wed", "thu", "wknd"].includes(c.key)) return slotLabel(mondayStr, c.key);
  return String(c.slotLabel || c.key || "");
}
// A week's changes, told (the week editor's save; the swap tool's one-way
// reassignment): the bell's notice — the push says the same — and the
// schedule_changed e-mail's data.
//   changes: [{ key, date, oldName, newName }], in the editor's order
//   reason:  the editor's Reason ("" or none: nothing added)
//   one change → { title: "Schedule Change", message: "Thu Dec 17 — Night: DJA → RPC (Covering)" }
//   several    → { title: "2 Shifts Updated",
//                  message: "Mon Jan 4 — Night: DJA → RPC; Tue Jan 5 — Night: MCC → FAK" }
//   email: send-notification puts data.detail into the e-mail as it is (v17),
//     so a multi-shift e-mail lists each change on its own line ("<br>"), each
//     line escaped; data.shift is the e-mail's subject — the one change's slot,
//     or "2 shifts, week of Jan 4". week / old_surgeon / new_surgeon go as before.
function weekChangeNotice(mondayStr, changes, reason) {
  const list = changes || [];
  const one = list.length === 1;
  const lines = list.map(c => `${changeSlotText(mondayStr, c)}: ${c.oldName} → ${c.newName}`);
  const why = reason ? ` (${reason})` : "";
  const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return {
    title: one ? "Schedule Change" : `${list.length} Shifts Updated`,
    message: lines.join("; ") + why,
    email: {
      shift: one ? changeSlotText(mondayStr, list[0]) : `${list.length} shifts, week of ${monthDayLabel(mondayStr)}`,
      week: mondayStr,
      old_surgeon: one ? list[0].oldName : "multiple",
      new_surgeon: one ? list[0].newName : "open app for details",
      detail: lines.map(esc).join("<br>") + esc(why),
    },
  };
}
// A time-off request's dates in words: "Mon Dec 14 – Fri Dec 18"; one day
// "Mon Dec 14"; across a new year each date has its year (rangeSummary's
// dates, without the count). Anything else is said as it came.
// today ("YYYY-MM-DD", optional): a range in another year says that year once,
// at the end — "Mon Jan 4 – Fri Jan 8, 2027", one day "Mon Jan 4, 2027" — as
// Mine's dates carry theirs (follow-up to the review of QW5, 2026-11-02: a
// request a year ahead, or a past year's record, read as this year's).
function requestDates(start, end, today) {
  const s = rangeSummary(start, end);
  if (!s) return `${start || ""} → ${end || ""}`;
  const words = s.slice(s.indexOf(", ") + 2), y = String(start).slice(0, 4), ty = String(today || "").slice(0, 4);
  return /^\d{4}$/.test(ty) && y !== ty && String(end).slice(0, 4) === y ? `${words}, ${y}` : words;
}
// A time-off request's notice (the bell's; the push says the same, and so
// does the revoke's e-mail). req: the request ({ surgeon_name, start_date,
// end_date, request_type }); a no-call request says "no-call day" for one
// day, "no-call days" for several.
//   ("submitted", req)        → "RPC requested vacation Mon Dec 7 – Fri Dec 11"
//   ("approved", req)         → "KJH's vacation Mon Dec 14 – Fri Dec 18 was approved"
//   ("denied", req, { note }) → "ARW's vacation Mon Jan 4 – Tue Jan 5 was denied: Too many out"
//   ("revoked", req, { by })  → "MCC's approved vacation Mon Oct 26 – Fri Oct 30 was revoked by FAK"
//                                (no by: no "by …"; nothing about the schedule — a revoke puts nobody on call,
//                                and its time off can outlive it: review of QW5, 2026-11-02)
// o.today ("YYYY-MM-DD", any of them): dates in another year carry it (requestDates) —
//   ("approved", req, { today: "2026-11-02" }) → "KJH's vacation Mon Jan 4 – Fri Jan 8, 2027 was approved"
function requestNoticeText(what, req, o) {
  const one = !!req.start_date && req.start_date === req.end_date;
  const noCall = req.request_type === "nocall";
  const noun = noCall ? (one ? "no-call day" : "no-call days") : "vacation";
  const was = noCall && !one ? "were" : "was";
  const dates = requestDates(req.start_date, req.end_date, o && o.today);
  const name = req.surgeon_name;
  if (what === "submitted") return `${name} requested ${noCall && one ? "a no-call day" : noun} ${dates}`;
  if (what === "approved") return `${name}'s ${noun} ${dates} ${was} approved`;
  if (what === "denied") return `${name}'s ${noun} ${dates} ${was} denied${o && o.note ? ": " + o.note : ""}`;
  if (what === "revoked") return `${name}'s approved ${noun} ${dates} ${was} revoked${o && o.by ? " by " + o.by : ""}`;
  return `${name}'s ${noun} ${dates}`;
}
// The first day a period's label names, read back (periodLabel writes it):
//   "Feb 22 – May 30, 2027" → "2027-02-22"; "Dec 28, 2026 – Mar 28, 2027" → "2026-12-28"
// The "Schedule Published" notice opens the Calendar there (its link's week,
// and the bell's). null for anything else.
function periodLabelStart(label) {
  const m = /^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))? – [A-Z][a-z]{2} \d{1,2}, (\d{4})$/.exec(String(label || ""));
  const mo = m ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].indexOf(m[1]) : -1;
  if (mo < 0) return null;
  const d = new Date(Number(m[3] || m[4]), mo, Number(m[2]));
  return d.getMonth() === mo ? fmt(d) : null;
}

/* ═══ Toasts: the app's short messages stack (UX audit 2026-10-19) ═══
   The app had ONE toast slot: each message replaced the one before, so a
   burst — opening the app offline fires three errors — left only the last.
   Now up to three show at once, oldest on top; each goes by itself after
   toastMs or when tapped. */
// toastAdd(list, toast, max) → a NEW list with `toast` ({ id, msg, tone })
// last. A toast already showing the same words in the same style (toastText)
// is taken out first, so a repeated message shows once, as the newest, on a
// fresh timer; then the oldest beyond `max` go. `list` is never changed.
function toastAdd(list, toast, max = 3) {
  const same = toastText(toast);
  const next = (list || []).filter(t => toastText(t) !== same);
  next.push(toast);
  return next.length > max ? next.slice(next.length - max) : next;
}
// How long a toast stays, in ms: an error 8 s, info or success 4 s — and a
// long text longer (about 50 ms a character past what fits in that), at most
// 15 s.
function toastMs(type, text) {
  const floor = type === "error" ? 8000 : 4000;
  const n = String(text == null ? "" : text).length;
  return Math.min(15000, Math.max(floor, 1000 + 50 * n));
}
// The words a toast shows: "✓ " before a success, "⚠ " before an error. An
// error that already starts with its own ⚠ loses it, so it never reads
// "⚠ ⚠ 2 locks were NOT honored…" (doGenerate's dropped-locks toast).
function toastText(t) {
  const msg = String(t && t.msg != null ? t.msg : "");
  const tone = t && t.tone;
  return tone === "success" ? "✓ " + msg : tone === "error" ? "⚠ " + msg.replace(/^\s*⚠\uFE0F?\s*/, "") : msg;
}

/* ═══ Recent errors: the last error toasts, kept to be read again (2a, 2026-12-06 — the Silvis app's, Review 9/27
   Do first 8) ═══
   An error toast goes by itself after a few seconds, and a burst pushes the oldest off the stack of three, so an
   error was gone before anyone could read or copy it. Every error toast is also kept here, in memory only (a reload
   or a session boundary empties it), and the header's "N errors" opens the list. */
const TOAST_ERROR_LOG_MAX = 10;
// toastErrorLogPush(list, msg, at, max) → a NEW list, newest first, at most `max` (TOAST_ERROR_LOG_MAX): the message
// on top as { msg, at, first, count }. The same message again moves to the top and counts up, keeping the time it
// first came (`first`); entries that are not { msg: string } are dropped. Verbatim from the Silvis app's helpers.js.
function toastErrorLogPush(list, msg, at, max) {
  const m = String(msg == null ? "" : msg);
  const prev = (Array.isArray(list) ? list : []).filter(e => e && typeof e.msg === "string");
  const same = prev.find(e => e.msg === m) || null;
  const entry = { msg: m, at: at, first: same ? same.first : at, count: same ? (Number(same.count) || 1) + 1 : 1 };
  return [entry].concat(prev.filter(e => e.msg !== m)).slice(0, Math.max(1, Number(max) || TOAST_ERROR_LOG_MAX));
}
// focusTrapNext(shiftKey, focusable, active) → the element Tab should move to inside a dialog, or null to let the
// browser move it: Tab on the last focusable wraps to the first, Shift+Tab on the first to the last, and focus that
// has left the dialog comes back in (first, or last with Shift). Verbatim from the Silvis app's helpers.js.
function focusTrapNext(shiftKey, focusable, active) {
  const list = Array.isArray(focusable) ? focusable : [];
  if (!list.length) return null;
  const first = list[0], last = list[list.length - 1];
  if (list.indexOf(active) < 0) return shiftKey ? last : first;
  if (shiftKey && active === first) return last;
  if (!shiftKey && active === last) return first;
  return null;
}

// ─── 2b: a crash's first line, for the person's own client_versions row (SEC 1548; DAV 2134; SEC 2136) ───
// crashLine(err) → the ONE line a crash sends: "<name>: <message>", its first line only. The line lands in a table every
// scheduler reads, so secrets go first (SEC 2136: a JWT; the value after token= / access_token= / refresh_token= /
// apikey= / key= / "Bearer "; any unbroken base64 or hex run of 24 or more that holds a digit, so a long code name like
// getDerivedStateFromError stays readable), each as "[…]"; then e-mail addresses, phone numbers (10 digits or more, so
// a date is not one) and every digit run ("#"); the CRASH_LINE_MAX cap is last (characters, never half of one). A thrown
// non-Error is String(it); nothing (null, undefined, "") gives "".
const CRASH_LINE_MAX = 200;
function crashLine(err) {
  if (err === null || err === undefined) return "";
  let s = "";
  try {
    if (typeof err === "object" && typeof err.message === "string") s = (typeof err.name === "string" && err.name ? err.name : "Error") + ": " + err.message;
    else s = String(err);
  } catch (e) { return ""; } // an object whose toString throws: nothing to send
  s = String(s).split(/\r?\n|\r/)[0]
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[…]")
    .replace(/\b(access_token|refresh_token|token|apikey|key)=[^&\s"'<>]+/gi, "$1=[…]")
    .replace(/\bBearer\s+[^\s"'<>]+/gi, "Bearer […]")
    .replace(/(?=[A-Za-z0-9+\/_-]*\d)[A-Za-z0-9+\/_-]{24,}={0,2}/g, "[…]")
    .replace(/[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[A-Za-z]{2,}/g, "[e-mail]")
    .replace(/\+?\d(?:[\s().-]*\d){9,}/g, "[phone]")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ").trim();
  if (s.length > CRASH_LINE_MAX) s = s.slice(0, CRASH_LINE_MAX).replace(/[\uD800-\uDBFF]$/, ""); // never half a character
  return s;
}
// crashFromApp(folder, filename, stack) → true when an uncaught error is the app's own: its file is in the app's folder
// (the page itself, its modules, its vendored React), or, with no file (a rejection), its stack names that folder. The
// FOLDER (".../Call-Schedule-App/"), never the origin: the Silvis app shares the origin (SEC 2136). A third-party script
// (OneSignal), an extension, a cross-origin "Script error." and a rejection with no frames (Safari's bare "Load failed",
// network noise) are not the app's, so a recurring one never overwrites a real crash's line.
function crashFromApp(folder, filename, stack) {
  const f = typeof folder === "string" ? folder : "";
  if (!/^https?:\/\/[^/]+\/(?:[^?#]*\/)?$/.test(f)) return false; // a folder URL, ending in "/"
  if (typeof filename === "string" && filename) return filename.indexOf(f) === 0;
  return typeof stack === "string" && stack.indexOf(f) >= 0;
}

// The sign-in, sign-up and password-reset forms' error line, in plain words
// (UX audit 2026-10-19). A request that never reached the server makes fetch
// throw ("Load failed" on an iPhone, "Failed to fetch" in Chrome,
// "NetworkError …" in Firefox): that reads as no connection. An answer from
// the auth server — config.js auth's { error } text, a GoTrue body's msg /
// error_description / message, or the text itself — is shown as it said it.
// Anything else (a reply that wasn't JSON, a code error) gets one generic
// line, never the raw exception text.
function authErrorText(e) {
  const NO_CONNECTION = "No connection — check your internet and try again.";
  const GENERIC = "Something went wrong — please try again.";
  if (typeof e === "string") return e.trim() || GENERIC;
  if (!e || typeof e !== "object") return GENERIC;
  // A thrown Error (from any realm) or DOMException is never a server answer.
  if (Object.prototype.toString.call(e) !== "[object Object]") return isNoConnectionError(e) ? NO_CONNECTION : GENERIC;
  for (const k of ["msg", "error_description", "message", "error"]) {
    if (typeof e[k] === "string" && e[k].trim()) return e[k].trim();
  }
  return GENERIC;
}
// Did this request never reach the server? authErrorText's own test, on its
// own (owner decision 2026-10-20, review fix): a thrown Error or DOMException
// whose message is a browser's no-connection words. A server's answer (a
// plain object), a string or nothing is never one. The sign-in card keeps its
// "you're still signed in" note after an attempt that failed this way.
function isNoConnectionError(e) {
  if (!e || typeof e !== "object" || Object.prototype.toString.call(e) === "[object Object]") return false;
  const m = typeof e.message === "string" ? e.message : "";
  return /failed to fetch|load failed|networkerror|network request failed|network connection was lost|internet connection appears to be offline/i.test(m);
}

/* ═══ Fierce's trauma weeks: a year's table, pasted (owner 2026-11-01) ═══
   Nathan Fierce sends the Davenport trauma call weeks as a table "Week |
   Primary | Backup", one Mon–Sun week a row ("Jan 04-10", "Mar 29-Apr 04",
   "Dec 27-Jan 02 2028"). Setup's Backup Weeks card takes it pasted — what
   Excel copies (tab-separated, CRLF or LF), or commas. Only a cell that says
   "Fierce" matters: Fierce as Primary → a Backup week (backupMondays: our
   whole week is 2nd call); as Backup → a Fierce Backup week (fierceBackup: a
   label). Every other name in his table is a placeholder our group fills in
   from our own schedule — never read, matched or kept here. */
// parseFierceWeeks(text, year) → { rows, refused, header }
//   rows:    [{ line, monday ("YYYY-MM-DD"), primary, backup }] — primary /
//            backup: Fierce is in that column (booleans; nothing else is kept)
//   refused: [{ line, label, why }] — a line that can't be read (label: its
//            Week cell). Any refused line → nothing may be applied.
//   header:  the first row named the columns (Week / Primary / Backup, found by
//            name in any order); without one they are columns 1 / 2 / 3.
// A label is "Mon DD-DD" or "Mon DD-Mon DD", with an optional year after it —
// the END date's ("Dec 27-Jan 02 2028"). The Monday is the start's month and
// day in `year`, the year picked for the table: it must be a Monday, and its
// week must end on the label's end date (with no end year, in `year`, or the
// next one when the label runs past December). Blank lines are skipped; a line
// without both name columns, a week listed twice, Fierce in both columns or a
// cell naming him with anything else is refused.
// (Review fixes 2026-11-01:) a quoted cell is kept whole — tabs or commas in
// it are part of the cell; on a comma line a label's own ", 2028" is joined
// back to it; a line with more cells than the table has columns ("Smith, J"
// unquoted), or "Fierce" in a column that isn't Primary or Backup, is refused
// — never read one column off; a week that starts in the December before the
// table's year is refused with that reason.
// (Round 2:) the ", 2028" is joined back only when that cell can't be one of
// the table's columns — no header, more cells than the header names, or a
// year where Primary or Backup should be (never a Year / FY / Pager column).
// A TAB line's columns can't shift: its extra cells are ignored, and so is
// "Fierce" in a column the header names as something else (Notes); on a
// comma line, or without a header, both are refused. A quote left open (a
// cell holding a line break) is refused with that reason, and the next line
// says it looks like the rest of that cell. An empty Primary or Backup cell
// right under "Fierce" — a merged cell, copied into its first row only — is
// refused, never read as "Fierce in neither".
// Pure: no clock, no state.
function parseFierceWeeks(text, year) {
  const out = { rows: [], refused: [], header: false };
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) { out.refused.push({ line: 0, label: String(year), why: "pick the table's year first" }); return out; }
  const monthOf = (w) => { const s = String(w).toLowerCase(); return s === "sept" ? 8 : s.length >= 3 ? FULL.findIndex(f => f.indexOf(s) === 0) : -1; };
  const md = (d) => `${MON[d.getMonth()]} ${String(d.getDate()).padStart(2, "0")} ${d.getFullYear()}`;
  const LABEL = /^([A-Za-z]{3,9})\.?\s*(\d{1,2})\s*[-–—]\s*(?:([A-Za-z]{3,9})\.?\s*)?(\d{1,2})(?:\s*,?\s*(\d{4}))?$/;
  // A line's cells: split on tabs (what a spreadsheet copies) or, on a line
  // with none, on commas — either way keeping a quoted cell whole (its
  // separators kept, "" one quote), as Excel and CSV writers quote a cell that
  // holds one. A quote left open (a cell running onto the next line) keeps its
  // opening quote, so that cell never reads as just "Fierce".
  const cellsOf = (ln) => {
    const sep = ln.indexOf("\t") >= 0 ? "\t" : ",", cells = [];
    let cur = "", q = false;
    for (let j = 0; j < ln.length; j++) {
      const ch = ln[j];
      if (q) { if (ch !== '"') cur += ch; else if (ln[j + 1] === '"') { cur += '"'; j++; } else q = false; }
      else if (ch === '"' && !cur.trim()) { q = true; cur = ""; }
      else if (ch === sep) { cells.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    cells.push((q ? '"' + cur : cur).trim());
    return { cells, sep, open: q };
  };
  const norm = (c) => String(c || "").toLowerCase().replace(/\s+/g, "");
  const isFierce = (c) => norm(c) === "fierce";
  // openAt: the line that left a quote open; -1 for none yet (review M117, 2026-12-05: it started at 0, so line 1's
  // "line - 1" matched it and an unreadable first line was refused as "the rest of a cell from line 0")
  let col = { week: 0, primary: 1, backup: 2 }, width = 3, first = true, hdr = [], prevCells = null, openAt = -1;
  const seen = {};
  const lines = String(text == null ? "" : text).replace(/^﻿/, "").split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = i + 1, split = cellsOf(lines[i]), cells = split.cells;
    if (cells.every(c => !c)) continue; // a blank line (Excel's trailing ones, a row of empty cells)
    if (first) {
      first = false;
      const names = cells.map(norm);
      const wk = names.findIndex(n => n.indexOf("week") === 0), pr = names.findIndex(n => n.indexOf("primary") >= 0), bk = names.findIndex(n => n.indexOf("backup") >= 0);
      if ((wk >= 0 || pr >= 0 || bk >= 0) && !LABEL.test(cells[0])) {
        out.header = true;
        const missing = [["Week", wk], ["Primary", pr], ["Backup", bk]].filter(x => x[1] < 0).map(x => x[0]);
        if (missing.length) { out.refused.push({ line, label: "", why: `the header row has no ${missing.join(" or ")} column` }); return out; }
        col = { week: wk, primary: pr, backup: bk };
        width = Math.max(3, cells.reduce((w, c, k) => (c ? k + 1 : w), 0)); // (the header's last named column)
        hdr = cells.slice();
        continue;
      }
    }
    // On a comma line a label's own year ("Dec 27-Jan 02, 2028") was split off into the next cell: joined back —
    // only when that cell can't be a column of the table (no header, more cells than it names, or a year where
    // Primary / Backup should be): a Year / FY / Pager column right after Week stays a column
    const filled = cells.reduce((w, c, k) => (c ? k + 1 : w), 0);
    if (split.sep === "," && /^\d{4}$/.test(cells[col.week + 1] || "") && LABEL.test(cells[col.week] + ", " + cells[col.week + 1])
      && (!out.header || filled > width || col.week + 1 === col.primary || col.week + 1 === col.backup)) cells.splice(col.week, 2, cells[col.week] + ", " + cells[col.week + 1]);
    const label = cells[col.week] || "";
    const refuse = (why) => { out.refused.push({ line, label, why }); };
    const above = prevCells, afterOpen = openAt === line - 1;
    prevCells = cells;
    // A quote left open: a cell holding a line break (Excel / Sheets copy it as a quoted cell over two lines) — the real cause, said
    if (split.open) { openAt = line; refuse("a quote in this line isn't closed — does a cell hold a line break? Put that cell on one line in the spreadsheet, then copy again"); continue; }
    const m = LABEL.exec(label);
    if (!m) { refuse(afterOpen ? `this looks like the rest of a cell from line ${line - 1} (a line break inside a cell) — put that cell on one line` : label ? "this isn't a week like \"Jan 04-10\"" : "no week in the Week column"); continue; }
    const m1 = monthOf(m[1]), m2 = m[3] ? monthOf(m[3]) : m1, d1 = Number(m[2]), d2 = Number(m[4]);
    if (m1 < 0 || m2 < 0) { refuse(`"${m1 < 0 ? m[1] : m[3]}" isn't a month`); continue; }
    const start = new Date(y, m1, d1);
    if (start.getMonth() !== m1 || start.getDate() !== d1) { refuse(`${MON[m1]} ${d1} isn't a date in ${y}`); continue; }
    if (start.getDay() !== 1) {
      // A week that runs into the table's year from the December before ("Dec 28-Jan 03 2027") starts the year before: that year's table holds it
      const prev = new Date(y - 1, m1, d1), prevSun = addD(prev, 6);
      if (m2 < m1 && prev.getDay() === 1 && prevSun.getFullYear() === y && prevSun.getMonth() === m2 && prevSun.getDate() === d2 && (!m[5] || Number(m[5]) === y)) { refuse(`this week starts ${md(prev)} — it belongs to ${y - 1}'s table; leave this line out, or mark that week with the buttons`); continue; }
      refuse(`${md(start)} is a ${DAY[start.getDay()]}`); continue;
    }
    const sun = addD(start, 6), endY = m[5] ? Number(m[5]) : m2 < m1 ? y + 1 : y;
    if (sun.getFullYear() !== endY || sun.getMonth() !== m2 || sun.getDate() !== d2) { refuse(`the week of ${md(start)} ends ${md(sun)}, not ${MON[m2]} ${String(d2).padStart(2, "0")} ${endY}`); continue; }
    // (a line without both columns — only the Week column copied — would read as "Fierce in neither": refused instead)
    if (cells.length <= Math.max(col.primary, col.backup)) { refuse("this line has no Primary and Backup columns"); continue; }
    // (more cells than the table has columns on a COMMA line — a comma inside a name, unquoted — would shift Primary / Backup:
    // refused, never read one column off. A TAB line's columns can't shift — a tab in a cell is quoted: its extra cells are left out)
    if (split.sep === "," && cells.slice(width).some(c => c)) { refuse("this line has more cells than the table has columns — a comma inside a name? Copy the rows from the spreadsheet, or put that name in quotes"); continue; }
    // ("Fierce" in another column: a TAB line with a header reads it as that column — Notes, say — and leaves it; otherwise refused)
    const other = cells.findIndex((c, k) => k !== col.primary && k !== col.backup && isFierce(c));
    if (other >= 0 && !(split.sep === "\t" && out.header && hdr[other])) {
      refuse(!out.header ? "\"Fierce\" is in a column that isn't Primary or Backup — paste the table with its header row"
        : split.sep === "," ? `"Fierce" is in ${hdr[other] ? `the ${hdr[other]} column` : "a column the header doesn't name"}, not Primary or Backup — a comma inside a name may have moved it: copy the rows from the spreadsheet, or put that name in quotes`
        : "\"Fierce\" is in a column the header doesn't name — name that column in the header, or leave it out of the copy");
      continue;
    }
    // (a merged cell copies its value into its first row only: an empty Primary / Backup cell right under "Fierce" is refused, never read as "Fierce in neither")
    const merged = [["Primary", col.primary], ["Backup", col.backup]].filter(x => !cells[x[1]] && above && isFierce(above[x[1]])).map(x => x[0]);
    if (merged.length) { refuse(`the ${merged.join(" and ")} cell is empty right under "Fierce" — a merged cell? Unmerge it in the spreadsheet (a name in every week), then copy again`); continue; }
    const pc = cells[col.primary], bc = cells[col.backup];
    // "Fierce" and nothing else: a cell that names him with more ("Fierce/…", "Fierce?") is refused, never guessed
    const unclear = [["Primary", pc], ["Backup", bc]].filter(x => !isFierce(x[1]) && norm(x[1]).indexOf("fierce") >= 0).map(x => x[0]);
    if (unclear.length) { refuse(`the ${unclear.join(" and ")} cell names Fierce with something else — it must say just "Fierce"`); continue; }
    if (isFierce(pc) && isFierce(bc)) { refuse("Fierce is in both Primary and Backup"); continue; }
    const monday = fmt(start);
    if (seen[monday]) { refuse(`the week of ${monday} is listed twice (line ${seen[monday]} too)`); continue; }
    seen[monday] = line;
    out.rows.push({ line, monday, primary: isFierce(pc), backup: isFierce(bc) });
  }
  return out;
}
// planFierceWeeks(rows, backupMondays, fierceMondays, stored) → what a paste
//   changes: { backup: { add, remove, same }, fierce: { add, remove, same } } —
//   Mondays, sorted. The paste is the truth for the weeks it lists, and only
//   those: a listed week is marked when Fierce is in its column and unmarked
//   when he isn't; a week it doesn't list is left alone (a partial paste never
//   clears the rest of the year). `same`: listed weeks already marked as it
//   says. `stored` (optional, round 2): { Monday: { isBackup, isFierceBackup } }
//   for the listed weeks already published — a week whose stored flag says
//   otherwise than the paste is a change too, even when its set agrees (a
//   split a refused write or an ↩ Undo left: pasting again repairs it).
// Pure: the sets are read, never changed.
function planFierceWeeks(rows, backupMondays, fierceMondays, stored) {
  const bk = new Set(backupMondays || []), fb = new Set(fierceMondays || []), st = stored || {};
  const out = { backup: { add: [], remove: [], same: [] }, fierce: { add: [], remove: [], same: [] } };
  // have: in the set; flag: the stored week's flag (undefined — no week yet: the set alone decides)
  const one = (m, want, have, flag, o) => {
    if (want && !(have && flag !== false)) o.add.push(m);
    else if (!want && (have || flag === true)) o.remove.push(m);
    else if (want) o.same.push(m);
  };
  (rows || []).forEach(r => {
    const s = st[r.monday];
    one(r.monday, !!r.primary, bk.has(r.monday), s ? !!s.isBackup : undefined, out.backup);
    one(r.monday, !!r.backup, fb.has(r.monday), s ? !!s.isFierceBackup : undefined, out.fierce);
  });
  [out.backup, out.fierce].forEach(o => { o.add.sort(); o.remove.sort(); o.same.sort(); });
  return out;
}

/* ═══ ICS Calendar Generation ═══ */
// ALL-DAY events (2026-09-25, same format as the calendar-sync v15 feed): a
// service week is one Mon–Sat event, each weeknight one event on its date, the
// weekend two events (Friday night, Sunday) so Saturday stays with the
// service-week holder. The exact Central hours go in the description. Personal
// exports use the short titles; the full export passes withCode so each title
// names the surgeon. DTEND is exclusive, so an event's end is the day AFTER
// its last day. There is no timed variant here; the live feed keeps one.
// Call events are marked transparent (owner decision 2026-09-25): an all-day
// event counts as busy by default, so an imported file would block the whole
// day on every call day. Vacations are built elsewhere without the flag and
// stay busy, because they are real unavailability. The live feed needs none
// of this, since a subscribed calendar never counts toward free/busy.
const icsDay = d => `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}${String(d.getDate()).padStart(2,"0")}`;
const ICS_TZ_NOTE = "Times are Central.";

// Holidays and single-day coverage (2026-10-02): who holds each date comes
// from weekHolders, the calendar's rule. A service week is one event per
// contiguous run of the days its surgeon actually holds (Mon–Sat), and each
// day someone else took adds a line such as "Mon 9/7 covered by RPC (Labor Day)".
// A night or weekend leg on a covered date drops. The surgeon covering a
// holiday gets an all-day event on its date ("DSG Holiday — <name>", or
// "DSG <label>" for a swap), and the surgeon covering a single service day
// gets "DSG Service Day". In a backup week every event carries " [BACKUP]".
// opts.nameOf maps an id to its code for those lines (the id itself without it).
function buildICSEvents(schedule, surgeonId, surgeonName, opts) {
  const events = [];
  const who = opts?.withCode ? ` — ${surgeonName}` : "";
  const nameOf = typeof opts?.nameOf === "function" ? opts.nameOf : (sid => sid);
  const add = (first, endExclusive, title, bkLabel, hours, notes) => events.push({
    allDay: true, transparent: true, start: icsDay(first), end: icsDay(endExclusive),
    summary: `${title}${bkLabel}${who}`,
    desc: `${hours}${bkLabel}${notes && notes.length ? "\n" + notes.join("\n") : ""}\n${ICS_TZ_NOTE}`
  });

  Object.entries(schedule).forEach(([mondayStr, wk]) => {
    const mon = parse(mondayStr);
    const bkLabel = wk.isBackup ? " [BACKUP]" : "";
    const H = weekHolders(mondayStr, wk);
    const svcDays = H.days.slice(0, 6); // Mon–Fri daytime + the service Saturday
    const svcHolder = (d) => (d.i <= 4 ? d.svc : d.sat);

    if (wk.dayCall === surgeonId) {
      // A day the surgeon still holds as its holiday coverer was not given away: no note
      const notes = svcDays.filter(d => svcHolder(d) !== surgeonId && !(d.cover && d.cover.sid === surgeonId))
        .map(d => coverNote(d, d.cover ? d.cover.sid : svcHolder(d), nameOf));
      const runs = [];
      svcDays.forEach(d => {
        if (svcHolder(d) !== surgeonId) return;
        const last = runs[runs.length - 1];
        if (last && last.last === d.i - 1) last.last = d.i; else runs.push({ first: d.i, last: d.i });
      });
      runs.forEach(r => add(addD(mon, r.first), addD(mon, r.last + 1), "DSG Service Week", bkLabel,
        "Mon–Fri 7:00 AM – 5:00 PM daytime call\nSat 7:00 AM – Sun 7:00 AM (24h)", notes));
    }

    // A single service day held by someone other than the week's service surgeon
    svcDays.forEach(d => {
      if (wk.dayCall === surgeonId || svcHolder(d) !== surgeonId) return;
      add(addD(mon, d.i), addD(mon, d.i + 1), "DSG Service Day", bkLabel,
        d.i === 5 ? "Sat 7:00 AM – Sun 7:00 AM (24h)" : "7:00 AM – 5:00 PM daytime call");
    });

    const nightDays = [["Mon", "Tue"], ["Tue", "Wed"], ["Wed", "Thu"], ["Thu", "Fri"]];
    H.days.slice(0, 4).forEach((d, i) => {
      if (d.night === surgeonId) add(addD(mon, i), addD(mon, i + 1), "DSG Night", bkLabel, `${nightDays[i][0]} 5:00 PM – ${nightDays[i][1]} 7:00 AM`);
    });

    if (H.days[4].wkndFri === surgeonId) add(addD(mon, 4), addD(mon, 5), "DSG Weekend — Fri night", bkLabel, "Fri 5:00 PM – Sat 7:00 AM");
    // A handed-off Sunday: each surgeon's own half (handoffOn)
    const hoSun = H.days[6].handoff, atText = (hr) => `${hr % 12 === 0 ? 12 : hr % 12}:00 ${hr < 12 ? "AM" : "PM"}`;
    if (hoSun) {
      if (hoSun.from === surgeonId) add(addD(mon, 6), addD(mon, 7), "DSG Weekend — Sun", bkLabel, `Sun 7:00 AM – ${atText(hoSun.hour)}, then ${nameOf(hoSun.to)}`);
      if (hoSun.to === surgeonId) add(addD(mon, 6), addD(mon, 7), `DSG Weekend — Sun (from ${nameOf(hoSun.from)})`, bkLabel, `Sun ${atText(hoSun.hour)} – Mon 7:00 AM`);
    } else if (H.days[6].wkndSun === surgeonId) add(addD(mon, 6), addD(mon, 7), "DSG Weekend — Sun", bkLabel, "Sun 7:00 AM – Mon 7:00 AM (24h)");

    H.covers.forEach(c => {
      if (c.sid !== surgeonId) return;
      const d = parse(c.ds);
      add(d, addD(d, 1), c.type === "swap" ? `DSG ${c.label || "Coverage"}` : `DSG Holiday — ${holidayTitleName(c)}`, bkLabel,
        `${c.label || holidayTitleName(c)}: 7:00 AM – 7:00 AM next day (24h)`);
    });
  });

  return events;
}

// APP shifts for the FULL export: one all-day event per shift date. A weekend
// APP shift runs 7 AM to 7 AM; a weekday one runs 5 PM to 7 AM.
function buildAppICSEvents(appShifts, aMap) {
  return Object.entries(appShifts || {}).map(([ds, aid]) => {
    const d = parse(ds);
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    return {
      allDay: true, transparent: true, start: icsDay(d), end: icsDay(addD(d, 1)),
      summary: `DSG APP Call — ${aMap?.[aid]?.name || aid}`,
      desc: `${isWeekend ? "7:00 AM – 7:00 AM next day (24h)" : "5:00 PM – 7:00 AM next day"}\n${ICS_TZ_NOTE}`
    };
  });
}

// RFC 5545 TEXT escaping, and folding of content lines longer than 75 octets
// (a CRLF plus one space; the continuation's space counts toward its 75).
// Counts UTF-8 octets so a multi-byte character is never split.
const icsEsc = t => String(t).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
const icsOctets = ch => { const cp = ch.codePointAt(0); return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4; };
function icsFold(line) {
  let total = 0;
  for (const ch of line) total += icsOctets(ch);
  if (total <= 75) return line;
  const parts = [];
  let cur = "", bytes = 0, limit = 75;
  for (const ch of line) {
    const n = icsOctets(ch);
    if (bytes + n > limit) { parts.push(cur); cur = ""; bytes = 0; limit = 74; }
    cur += ch; bytes += n;
  }
  parts.push(cur);
  return parts.join("\r\n ");
}

function generateICS(events, calName) {
  const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2,9)}@callsched`;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DSG Call Schedule//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${icsEsc(calName)}`];
  events.forEach(e => {
    lines.push("BEGIN:VEVENT", `UID:${uid()}`,
      e.allDay ? `DTSTART;VALUE=DATE:${e.start}` : `DTSTART:${e.start}`,
      e.allDay ? `DTEND;VALUE=DATE:${e.end}` : `DTEND:${e.end}`,
      // Free, not busy: TRANSP is the RFC 5545 property; Outlook reads its own for Show-as on import
      ...(e.transparent ? ["TRANSP:TRANSPARENT", "X-MICROSOFT-CDO-BUSYSTATUS:FREE"] : []),
      `SUMMARY:${icsEsc(e.summary)}`, `DESCRIPTION:${icsEsc(e.desc)}`, "END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return lines.map(icsFold).join("\r\n") + "\r\n";
}

// The live calendar-sync feed for one surgeon (UX audit 2026-10-19), the URL
// Settings → Live Calendar Sync has always offered: { https } to paste into a
// calendar app ("From URL"), and the same address as { webcal }, which an
// iPhone opens as Calendar's "Subscribe" sheet. A subscribed calendar updates
// itself; a downloaded .ics is a snapshot whose random UIDs add every shift
// again on a re-import. calendar-sync matches ?surgeon= against a SURGEON's
// code (or id) only — an APP's code would 404 — so callers offer it to
// surgeons only. The code is URL-encoded; no base or no code → null.
function calendarFeedUrls(base, code) {
  const b = String(base == null ? "" : base).trim().replace(/\/+$/, ""), c = String(code == null ? "" : code).trim();
  if (!b || !c) return null;
  const https = `${b}/functions/v1/calendar-sync?surgeon=${encodeURIComponent(c)}`;
  return { https, webcal: https.replace(/^https?:\/\//i, "webcal://") };
}

function downloadICS(content, filename) {
  // Through saveFile (UI review U8, 2026-12-05): on an iPhone the share sheet — Calendar takes the .ics — and on a
  // computer the link as before. Answers saveFile's promise (an older index.html ignores it).
  return saveFile(content, filename, "text/calendar;charset=utf-8");
}

// Save a file the app made — a CSV, an .ics, the shareable .html (UI review U8 / M13, 2026-12-05: on an iPhone these
// could silently do nothing). On a computer or an Android phone: a link in the document, clicked there, its URL
// revoked a second later, not in the same tick (UX audit 2026-10-19: iOS Safari ignores a click on a detached link,
// and revoking at once can cancel the download). On an iPhone or iPad: the share sheet with the file — Save to Files,
// AirDrop, Mail; Calendar takes an .ics — where the browser can share files (Safari 15 and later, the home-screen app
// included, where <a download> does nothing at all). Without it, Safari in a tab takes the link, and the home-screen
// app has no way to save a file: the answer says so, for the caller to tell the person.
// Answers a promise of how it went: "downloaded", "shared", "dismissed" (the sheet closed without a choice) or
// "unsupported" (the home-screen app on a phone that can't share files).
function saveFile(content, filename, type) {
  const t = type || "application/octet-stream";
  const nav = typeof navigator !== "undefined" ? navigator : null;
  const ios = !!nav && (/iP(hone|ad|od)/.test(String(nav.userAgent || "")) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1));
  if (ios && typeof File === "function" && typeof nav.share === "function" && typeof nav.canShare === "function") {
    let file = null, can = false;
    try { file = new File([content], filename, { type: t }); can = nav.canShare({ files: [file] }) === true; } catch (e) { can = false; }
    // share() is called in the tap's own turn (no await before it): the sheet needs the tap
    if (can) return nav.share({ files: [file], title: filename }).then(() => "shared", (e) => (e && e.name === "AbortError" ? "dismissed" : saveFileLink(content, filename, t, ios)));
  }
  return Promise.resolve(saveFileLink(content, filename, t, ios));
}
function saveFileLink(content, filename, t, ios) {
  const w = typeof window !== "undefined" ? window : null;
  let standalone = false;
  try { standalone = !!w && ((w.navigator && w.navigator.standalone === true) || (typeof w.matchMedia === "function" && w.matchMedia("(display-mode: standalone)").matches)); } catch (e) { standalone = false; }
  if (ios && standalone) return "unsupported";
  const blob = new Blob([content], { type: t });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return "downloaded";
}

// Download an arbitrary object as a pretty-printed JSON file. Used for the
// manual schedule backup in the Data Management card.
// Returns true if a real file download was triggered, false if it had to fall
// back to opening the JSON in a new view (standalone iOS PWAs ignore the
// <a download> attribute and would otherwise silently do nothing).
function downloadJSON(obj, filename) {
  const text = JSON.stringify(obj, null, 2);
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);

  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);

  if (isIOS && isStandalone) {
    // Open in a new view; user saves via Share → Save to Files.
    const w = window.open(url, "_blank");
    if (!w) { try { location.href = url; } catch(e) { console.warn("Couldn't open download (popup blocked and redirect failed):", e); } }
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return false;
  }

  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/* ═══════════════════════════════════════════════════════════════
   Printable Calendar Creator–style View
   Generates a self-contained HTML document for printing.
   Mimics the Calendar Creator for Windows style used by the group.
   ═══════════════════════════════════════════════════════════════ */
function buildPrintableCalendarHTML({
  startYear,        // e.g. 2026
  startMonth,       // 0-indexed (0=Jan, 11=Dec)
  numMonths,        // how many consecutive months to render
  schedule,         // live state — keyed by Monday YYYY-MM-DD
  vacations,        // live state — keyed by surgeon/APP id
  surgeons,         // [{id,name}, ...]
  apps,             // [{id,name}, ...]
  appShifts,        // live state — { "YYYY-MM-DD": appId }
  fierceBackupSet,  // Set of Monday strings (extra fierce backup weeks)
}) {
  const MONTH_NAMES = ["January","February","March","April","May","June",
                       "July","August","September","October","November","December"];

  const sMap = {};
  surgeons.forEach(s => { sMap[s.id] = s.name; });
  const aMap = {};
  apps.forEach(a => { aMap[a.id] = a.name; });
  const nameOf = pid => sMap[pid] || aMap[pid] || pid;
  // Stored text goes into the page as TEXT, never as markup (security review 2026-12-05): a code, a
  // holiday name or a vacation's person id typed with "<" used to run as script in the printout's
  // window, with the sign-ins of both apps on this origin. Only &, < and > are escaped, so every
  // printout of today's data is byte for byte the same ("New Year's" keeps its apostrophe).
  const escText = v => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  // Build the bars list (vacations + fierce) once for the full range
  const bars = [];
  Object.entries(vacations || {}).forEach(([pid, ranges]) => {
    const isSurgeon = !!sMap[pid];
    const name = nameOf(pid);
    (ranges || []).forEach(([start, end]) => {
      bars.push({
        label: `${name} VAC`,
        start, end,
        type: isSurgeon ? "surgeon" : "app",
      });
    });
  });
  Object.entries(schedule || {}).forEach(([mondayStr, wk]) => {
    const mon = parse(mondayStr);
    const sun = addD(mon, 6);
    if (wk.isBackup) {
      bars.push({ label: "FIERCE 1ST/ND", start: fmt(mon), end: fmt(sun), type: "fierce" });
    }
    if (wk.isFierceBackup) {
      bars.push({ label: "FIERCE BACKUP", start: fmt(mon), end: fmt(sun), type: "fierce-backup" });
    }
  });
  // Extra fierce-backup weeks that aren't in schedule object
  if (fierceBackupSet) {
    fierceBackupSet.forEach(mondayStr => {
      // Skip if already added via schedule entry
      if (schedule && schedule[mondayStr]?.isFierceBackup) return;
      const mon = parse(mondayStr);
      const sun = addD(mon, 6);
      bars.push({ label: "FIERCE BACKUP", start: fmt(mon), end: fmt(sun), type: "fierce-backup" });
    });
  }

  // Shift text for a given date — Mon/Fri: "DC / Night", Sat: "DC", Sun: "Wknd"
  // Fri night IS the weekend slot. Holiday coverage overrides. DC is the
  // date's dayCallOverrides entry, else the dayCall: weekHolders' rule, the
  // calendar's (2026-11-02 — an override's date printed the dayCall: Sat 11/7
  // read KJH, the calendar DJA). A Sunday the week hands off (handoffOn, as
  // weekHolders reads it) prints both surgeons and the hour, "KJH→DJA 5p":
  // KJH until 5p, then DJA to Mon 7a.
  function shiftTextFor(date) {
    const ds = fmt(date);
    const mon = monOf(date);
    const wkKey = fmt(mon);
    const wk = (schedule || {})[wkKey];
    if (!wk) return "";

    if (wk.holidayCoverage && wk.holidayCoverage[ds]) {
      return nameOf(wk.holidayCoverage[ds].surgeonId);
    }

    const dow = date.getDay();
    const ovr = wk.dayCall && wk.dayCallOverrides ? wk.dayCallOverrides[ds] : null;
    const dc = nameOf(ovr || wk.dayCall);
    if (dow === 0) {
      const ho = weekHolders(wkKey, wk).days[6].handoff;
      if (ho) return `${nameOf(ho.from)}→${nameOf(ho.to)} ${hourLabel(ho.hour)}`;
      return wk.nights?.wknd ? nameOf(wk.nights.wknd) : "";
    }
    if (dow === 6) {
      return dc;
    }
    const slot = ["", "mon", "tue", "wed", "thu", "wknd"][dow];
    const night = wk.nights?.[slot];
    if (!night) return dc;
    return `${dc} / ${nameOf(night)}`;
  }

  function appShiftTextFor(date) {
    const ds = fmt(date);
    const aid = (appShifts || {})[ds];
    if (!aid) return "";
    return nameOf(aid);
  }

  function holidayNoteFor(date) {
    const ds = fmt(date);
    const mon = monOf(date);
    const wkKey = fmt(mon);
    const wk = (schedule || {})[wkKey];
    if (!wk?.holidayCoverage?.[ds]) return "";
    return wk.holidayCoverage[ds].name || "";
  }

  function buildWeeks(year, month) {
    const first = new Date(year, month, 1);
    const last = new Date(year, month+1, 0);
    const gridStart = new Date(first);
    gridStart.setDate(first.getDate() - first.getDay());
    const weeks = [];
    let cursor = new Date(gridStart);
    while (cursor <= last || cursor.getDay() !== 0) {
      const week = [];
      for (let i = 0; i < 7; i++) {
        week.push({
          date: new Date(cursor),
          ds: fmt(cursor),
          dayNum: cursor.getDate(),
          inMonth: cursor.getMonth() === month,
        });
        cursor = addD(cursor, 1);
      }
      weeks.push(week);
      if (weeks.length > 6) break;
    }
    return weeks;
  }

  function computeBarsForWeek(week) {
    const inMonthDays = week.filter(d => d.inMonth);
    if (inMonthDays.length === 0) return { bars: [], laneCount: 0 };

    const firstInMonthCol = week.findIndex(d => d.inMonth);
    const lastInMonthCol = week.length - 1 - [...week].reverse().findIndex(d => d.inMonth);
    const weekStart = week[firstInMonthCol].ds;
    const weekEnd = week[lastInMonthCol].ds;

    const weekBars = [];
    bars.forEach(b => {
      if (b.end < weekStart || b.start > weekEnd) return;
      const segStart = b.start < weekStart ? weekStart : b.start;
      const segEnd = b.end > weekEnd ? weekEnd : b.end;
      const startCol = week.findIndex(d => d.ds === segStart);
      const endCol = week.findIndex(d => d.ds === segEnd);
      if (startCol === -1 || endCol === -1) return;
      weekBars.push({
        label: b.label,
        type: b.type,
        startCol,
        span: endCol - startCol + 1,
      });
    });

    const typeOrder = { surgeon: 0, app: 1, "fierce-backup": 2, fierce: 3 };
    weekBars.sort((a, b) => {
      if (typeOrder[a.type] !== typeOrder[b.type]) return typeOrder[a.type] - typeOrder[b.type];
      return a.startCol - b.startCol;
    });

    const lanes = [];
    weekBars.forEach(bar => {
      const endCol = bar.startCol + bar.span - 1;
      let placed = false;
      for (let i = 0; i < lanes.length; i++) {
        const conflict = lanes[i].some(seg =>
          !(bar.startCol > seg.endCol || endCol < seg.startCol));
        if (!conflict) {
          lanes[i].push({ startCol: bar.startCol, endCol });
          bar.lane = i;
          placed = true;
          break;
        }
      }
      if (!placed) {
        lanes.push([{ startCol: bar.startCol, endCol }]);
        bar.lane = lanes.length - 1;
      }
    });
    return { bars: weekBars, laneCount: lanes.length };
  }

  function buildMiniCal(year, month) {
    const first = new Date(year, month, 1);
    const last = new Date(year, month+1, 0);
    const startDow = first.getDay();
    const days = last.getDate();

    let html = `<div class="mini-cal">`;
    html += `<div class="mini-name">${MONTH_NAMES[month]} ${year}</div>`;
    html += `<div class="mini-grid">`;
    ["S","M","T","W","T","F","S"].forEach(d => {
      html += `<div class="mini-dow">${d}</div>`;
    });
    for (let i = 0; i < startDow; i++) {
      html += `<div class="mini-day empty">0</div>`;
    }
    for (let d = 1; d <= days; d++) {
      html += `<div class="mini-day">${d}</div>`;
    }
    html += `</div></div>`;
    return html;
  }

  function renderMonth(year, month) {
    const weeks = buildWeeks(year, month);
    const firstWeek = weeks[0];
    const emptyLeading = firstWeek.filter(d => !d.inMonth).length;
    let miniPrev = null, miniNext = null;
    if (emptyLeading >= 2) {
      miniPrev = { col: 0 };
      miniNext = { col: 1 };
    } else if (emptyLeading === 1) {
      miniPrev = { col: 0 };
    }
    const prevMonth = month === 0 ? { y: year-1, m: 11 } : { y: year, m: month-1 };
    const nextMonth = month === 11 ? { y: year+1, m: 0 } : { y: year, m: month+1 };

    let html = `<div class="page">`;
    html += `<div class="month-title">${MONTH_NAMES[month]} ${year}</div>`;
    html += `<div class="dow-row">`;
    ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"]
      .forEach(d => html += `<div class="dow">${d}</div>`);
    html += `</div>`;

    weeks.forEach((week, weekIdx) => {
      const { bars: weekBars, laneCount } = computeBarsForWeek(week);
      const barZoneHeight = laneCount * 14 + 4;
      const cellMinHeight = 85 + barZoneHeight;

      html += `<div class="week-row" style="min-height:${cellMinHeight}px">`;

      week.forEach((d, col) => {
        if (weekIdx === 0 && miniPrev && col === miniPrev.col) {
          html += `<div class="cell empty">${buildMiniCal(prevMonth.y, prevMonth.m)}</div>`;
          return;
        }
        if (weekIdx === 0 && miniNext && col === miniNext.col) {
          html += `<div class="cell empty">${buildMiniCal(nextMonth.y, nextMonth.m)}</div>`;
          return;
        }
        if (!d.inMonth) {
          html += `<div class="cell empty"></div>`;
          return;
        }

        html += `<div class="cell">`;
        html += `<div class="day-num">${d.dayNum}</div>`;
        const shift = shiftTextFor(d.date);
        if (shift) html += `<div class="shift">${escText(shift)}</div>`;
        const appTxt = appShiftTextFor(d.date);
        if (appTxt) html += `<div class="app-shift">${escText(appTxt)}</div>`;
        const hol = holidayNoteFor(d.date);
        if (hol) html += `<div class="holiday-note">${escText(hol)}</div>`;
        html += `</div>`;
      });

      if (weekBars.length) {
        html += `<div class="bars-layer">`;
        weekBars.forEach(bar => {
          const leftPct = (bar.startCol / 7) * 100;
          const widthPct = (bar.span / 7) * 100;
          const bottom = (laneCount - 1 - bar.lane) * 14;
          const cls =
            bar.type === "surgeon"        ? "vac-surgeon" :
            bar.type === "app"            ? "vac-app" :
            bar.type === "fierce"         ? "fierce" :
            bar.type === "fierce-backup"  ? "fierce-backup" :
            "vac-surgeon";
          html += `<div class="bar ${cls}" style="`
               +  `left:calc(${leftPct}% + 2px);`
               +  `width:calc(${widthPct}% - 4px);`
               +  `bottom:${bottom}px">`
               +  `${escText(bar.label)}`
               +  `</div>`;
        });
        html += `</div>`;
      }

      html += `</div>`;
    });

    const today = new Date();
    const printed = `${today.getMonth()+1}/${today.getDate()}/${today.getFullYear()}`;
    html += `<div class="footer">Davenport Surgical Group Call Schedule · Printed ${printed}</div>`;
    html += `</div>`;
    return html;
  }

  // Assemble
  const css = `
    @page { size: letter portrait; margin: 0.4in; }
    body {
      margin: 0;
      padding: 20px;
      background: #e8e5dd;
      font-family: Arial, Helvetica, sans-serif;
    }
    .toolbar {
      max-width: 800px;
      margin: 0 auto 16px;
      text-align: center;
    }
    .toolbar button {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 13px;
      font-weight: 600;
      padding: 8px 18px;
      background: linear-gradient(135deg,#1a6fa8,#2488c8);
      color: #fff;
      border: 1px solid #1a6fa8;
      border-radius: 6px;
      cursor: pointer;
      margin: 0 4px;
    }
    .toolbar button.secondary {
      background: #f0f2f5;
      color: #5a6a78;
      border: 1px solid #c8d0d8;
    }
    .toolbar button:hover { opacity: 0.92; }
    .toolbar .hint { color:#5a6a78; font-size:12px; margin-left:10px; }
    .page {
      width: 800px;
      margin: 0 auto 28px;
      background: #fdfbf5;
      border: 1.5px solid #8a1838;
      padding: 0;
      box-shadow: 0 2px 12px rgba(0,0,0,0.12);
      position: relative;
    }
    /* Force browsers to print background colors, gradients, and images.
       Without this, Chrome/Safari/Edge default to "economy mode" and strip
       the maroon borders, navy DOW ribbon, vacation bars, and mini calendars. */
    * {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    @media print {
      body { background: white; padding: 0; }
      .toolbar { display: none; }
      .page {
        margin: 0 auto;
        box-shadow: none;
        page-break-after: always;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      .page:last-child { page-break-after: auto; }
    }
    .month-title {
      text-align: center;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 18pt;
      font-weight: 400;
      color: #7a1038;
      letter-spacing: 0.3px;
      padding: 10px 0 12px;
    }
    .dow-row {
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      background: linear-gradient(180deg,
        #202048 0%, #2a2a55 35%, #4a4a78 50%, #2a2a55 65%, #1a1a3a 100%);
      border-top: 1px solid #8a1838;
      border-bottom: 1px solid #8a1838;
      height: 20px;
    }
    .dow {
      font-family: Georgia, "Times New Roman", serif;
      font-style: italic;
      font-size: 9pt;
      color: #ffffff;
      text-align: right;
      padding: 2px 6px 0 0;
      letter-spacing: 0.2px;
    }
    .week-row {
      position: relative;
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      border-bottom: 1px solid #8a1838;
      min-height: 120px;
    }
    .week-row:last-child { border-bottom: none; }
    .cell {
      position: relative;
      border-right: 1px solid #8a1838;
      padding: 3px 5px;
      min-height: 120px;
      box-sizing: border-box;
    }
    .cell:last-child { border-right: none; }
    .cell.empty { background: #fdfbf5; }
    .day-num {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 12pt;
      font-weight: 400;
      color: #7a1038;
      text-align: center;
      line-height: 1.1;
      margin-top: 2px;
    }
    .shift {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 8.5pt;
      color: #000000;
      text-align: center;
      margin-top: 4px;
      letter-spacing: 0.2px;
    }
    .app-shift {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 8pt;
      color: #985020;
      text-align: center;
      margin-top: 2px;
      letter-spacing: 0.2px;
    }
    .holiday-note {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 7.5pt;
      color: #7a1038;
      text-align: center;
      margin-top: 2px;
      font-weight: 600;
      letter-spacing: 0.2px;
    }
    .mini-cal {
      background: #f5ebc8;
      border: 0.5px solid #d4c890;
      margin: 8px 6px;
      padding: 3px 4px;
      font-family: Georgia, "Times New Roman", serif;
    }
    .mini-name {
      text-align: center;
      font-size: 8pt;
      font-weight: 400;
      color: #000;
      margin-bottom: 2px;
      font-style: italic;
    }
    .mini-grid {
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      gap: 0;
      font-size: 7pt;
      text-align: center;
    }
    .mini-dow {
      font-style: italic;
      color: #000;
      font-weight: 400;
      padding: 1px 0;
    }
    .mini-day {
      color: #000;
      padding: 0.5px 0;
      font-family: Georgia, serif;
    }
    .mini-day.empty { visibility: hidden; }
    .bars-layer {
      position: absolute;
      left: 0; right: 0;
      bottom: 2px;
      pointer-events: none;
    }
    .bar {
      position: absolute;
      height: 13px;
      line-height: 13px;
      font-family: Arial, Helvetica, sans-serif;
      font-size: 7.5pt;
      font-weight: 400;
      text-align: center;
      white-space: nowrap;
      overflow: hidden;
      border: 0.5px solid;
      letter-spacing: 0.2px;
    }
    .bar.vac-surgeon {
      background-image: repeating-linear-gradient(135deg,
        #c8d0dc 0px, #c8d0dc 3px,
        #bec6d2 3px, #bec6d2 4px);
      border-color: #98a0ac;
      color: #202020;
    }
    .bar.vac-app {
      background-image: repeating-linear-gradient(135deg,
        #f0e5b0 0px, #f0e5b0 3px,
        #e6d99e 3px, #e6d99e 4px);
      border-color: #c5b570;
      color: #201800;
    }
    .bar.fierce {
      background: #ba3070;
      border-color: #902050;
      color: #ffffff;
      font-weight: 600;
    }
    .bar.fierce-backup {
      background: #c8548c;
      border-color: #983868;
      color: #ffffff;
      font-weight: 600;
    }
    .footer {
      text-align: center;
      font-family: Arial, Helvetica, sans-serif;
      font-size: 8pt;
      color: #000;
      padding: 6px 0 8px;
      border-top: 1px solid #8a1838;
    }
  `;

  // Generate all month pages
  let pages = "";
  let y = startYear, m = startMonth;
  for (let i = 0; i < numMonths; i++) {
    pages += renderMonth(y, m);
    m++;
    if (m > 11) { m = 0; y++; }
  }

  const firstMonthLabel = `${MONTH_NAMES[startMonth]} ${startYear}`;
  const title = numMonths === 1
    ? `${firstMonthLabel} — DSG Call Schedule`
    : `DSG Call Schedule — ${numMonths} months from ${firstMonthLabel}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${title}</title>
<style>${css}</style>
</head>
<body>
<div class="toolbar">
  <button onclick="window.print()">🖨 Print</button>
  <button class="secondary" onclick="
    try { window.close(); } catch(e) {}
    setTimeout(function() {
      if (!window.closed) {
        document.body.innerHTML = '<div style=\\'text-align:center;padding:60px 20px;font-family:Arial,Helvetica,sans-serif;color:#5a6a78\\'>You can close this tab now.</div>';
      }
    }, 100);
  ">✕ Close</button>
  <span class="hint">Use your browser's print dialog. Choose "Letter" portrait, margins: default. If colors don't print, enable "Background graphics" in the More settings.</span>
</div>
${pages}
</body>
</html>`;
}
