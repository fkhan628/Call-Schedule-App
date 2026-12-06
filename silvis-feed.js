// DSG Call Schedule — Silvis (trauma) feed, READ-ONLY on the client.
//
// FAK is also primary trauma call at Silvis (a separate app + Supabase
// project). The Silvis app already reads THIS project's schedule_weeks and
// refuses him Silvis primary on his Davenport call days (its east-feed.js).
// This module is the MIRROR: it reads this project's public.silvis_feed cache
// — one row per Silvis day { day, primary_code, backup_code, cover_code,
// cover_start, cover_end, fetched_at } (the three cover fields since 2026-12-05),
// written ONLY by the silvis-feed edge function (service role) from the
// Silvis project's public schedule_days + roster — and derives, for rule
// silvisBusy:
//   - FAK's Silvis PRIMARY days  → HARD: no Davenport call may overlap
//                                   07:00 D → 07:00 D+1
//   - FAK's Silvis BACKUP days   → soft note only (backup is standby; the
//                                   Silvis side treats Davenport backup the
//                                   same way)
// A Silvis day is one 24-hour shift, 07:00 D → 07:00 D+1. Codes, never ids:
// Silvis ids are their own s1..s6 namespace (FAK is s1 there, s6 here).
//   - FAK's Silvis DAY COVERS    → HARD for their HOURS only (2026-12-05):
//                                   see "the Silvis day cover" below
//
// Loaded in the browser as a classic script (config → helpers → generator →
// app-styles → silvis-feed), so every top-level name here is prefixed sf/SF
// and must not collide with helpers.js / config.js (fmt, parse, addD, MO …).
// The pure functions are also require()-able from Node (test/sync-guards.js).
//
// CONTRACT (same sentence as the Silvis east-feed.js): a FAILED fetch must
// never look like "no Silvis call". sfLoadFeed throws on any non-2xx or
// non-array body; sfRefreshFeed throws on any non-2xx; callers keep their
// cached rows and WARN. Nothing here writes to silvis_feed (RLS: no client
// write policy — proven live 2026-09-24: anon POST → 42501).

// ---- private date helpers (local-time, same convention as helpers.js) ----
function sfPad2(n) { return (n < 10 ? "0" : "") + n; }
function sfFmt(d) { return d.getFullYear() + "-" + sfPad2(d.getMonth() + 1) + "-" + sfPad2(d.getDate()); }
function sfParse(s) { const p = String(s).split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); }
function sfAddD(d, n) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; }
function sfIsDateStr(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s); }

// ---- the rule as DATA (same shape as the app's other rule flags) ----
// Stored in the config blob as `silvisRule`; missing → these defaults. The
// generator, editor, trade-accept and swap paths all read it through
// sfRuleActive(). `code` is the Silvis roster CODE the rule watches.
// The Davenport id is NOT stored here: the app resolves `code` against its
// roster at runtime (the generator's own idiom — the Davenport code IS the
// roster name), so a roster edit can never strand a stale id in the blob.
const SF_RULE_DEFAULT = { enabled: true, code: "FAK" };
// Tolerates a malformed blob value: a non-object is ignored (defaults), and
// enabled:"false" / 0 / "0" / "off" all read as OFF — a stringly-typed flag
// must never keep a hard rule silently ON; code is always a trimmed string.
function sfRule(blobRule) {
  const src = (blobRule && typeof blobRule === "object" && !Array.isArray(blobRule)) ? blobRule : {};
  const r = Object.assign({}, SF_RULE_DEFAULT, src);
  const e = r.enabled;
  r.enabled = !(e === false || e === 0 || e === "0" || (typeof e === "string" && /^(false|off|no)$/i.test(e.trim())));
  r.code = typeof r.code === "string" ? r.code.trim() : "";
  return r;
}
function sfRuleActive(blobRule) { const r = sfRule(blobRule); return r.enabled !== false && !!r.code; }

// ---- the Silvis DAY COVER (2026-12-05; owner, 23:05 CT: "block only the overlap") ----
// Silvis lets one of its six take the DAY PART of a primary day (Silvis
// revisions ad/ae). Since silvis-feed v7 each silvis_feed row may carry it:
// cover_code (the cover's Silvis roster CODE) and cover_start / cover_end
// (Central wall clock on the row's day; the database returns "HH:MM:SS").
// Silvis keeps a cover inside its day: start at 07:00 or later, end after
// start and before midnight, never the day's primary. Since Silvis revision
// ae the cover may be the day's backup — a swap: inside the cover's hours the
// cover is the acting primary. For the watched code (FAK):
//   - he is the COVER (swap or not) → he is on Silvis primary call for the
//     cover's hours only, so rule silvisBusy blocks exactly the Davenport
//     shifts whose HOURS overlap them. With the default 07:00–17:00 on day D:
//     D's service day, a Saturday 24h, a Sunday 24h and a holiday 24h on D
//     are blocked; the night of D (17:00 → 07:00), the night before D and a
//     Friday night are not;
//   - he is the PRIMARY of a covered day → he still holds the night: the
//     whole 07:00 → 07:00 block stands (a cover never relieves his primary day).
// The hours are read as Silvis's own helpers.dayCoverOf reads them: a pair
// that does not make a day part reads as 07:00–17:00 — both, never half of each.
const SF_COVER_DEFAULT = { start: "07:00", end: "17:00" };
// sfCoverClock("07:00" / "07:00:00") -> "07:00"; anything else -> null
function sfCoverClock(v) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(typeof v === "string" ? v.trim() : "");
  return m ? m[1] + ":" + m[2] : null;
}
function sfCoverMinutes(v) { const c = sfCoverClock(v); return c ? Number(c.slice(0, 2)) * 60 + Number(c.slice(3)) : null; }
// sfCoverHours(start, end) -> { start, end } "HH:MM"
function sfCoverHours(start, end) {
  const s = sfCoverClock(start), e = sfCoverClock(end);
  const ok = !!s && !!e && sfCoverMinutes(s) >= 420 && sfCoverMinutes(e) > sfCoverMinutes(s);
  return ok ? { start: s, end: e } : { start: SF_COVER_DEFAULT.start, end: SF_COVER_DEFAULT.end };
}
// sfHourLabel(420) -> "7a", 1020 -> "5p", 810 -> "1:30p" (Silvis's own short form)
function sfHourLabel(min) {
  const m = ((Math.floor(Number(min) || 0) % 1440) + 1440) % 1440, h = Math.floor(m / 60), mm = m % 60;
  return (h % 12 === 0 ? 12 : h % 12) + (mm ? ":" + sfPad2(mm) : "") + (h < 12 ? "a" : "p");
}
// sfCoverLabel({ start, end }) -> "7a–5p"
function sfCoverLabel(c) { return c ? sfHourLabel(sfCoverMinutes(c.start)) + "–" + sfHourLabel(sfCoverMinutes(c.end)) : ""; }

// ---- derive day sets from cache rows ----
// sfDaysFromRows(rows, code) -> { primary:Set<'YYYY-MM-DD'>, backup:Set, cover:Map, fetchedAt:string|null, from, to }
//   from/to: the first and last cached day (the feed's coverage horizon) — a
//   period generated beyond `to` has NO Silvis data, and the app must say so.
//   cover: the days the watched code COVERS → { start, end ("HH:MM"), swap }
//   (swap: he is that day's backup too). A row naming him as primary AND
//   cover is read as his primary day only (Silvis never stores one).
//   rows: silvis_feed rows [{ day, primary_code, backup_code, cover_code?,
//   cover_start?, cover_end?, fetched_at }] — rows cached before the day
//   cover simply carry none. Codes compare case-insensitively. Malformed rows
//   are ignored.
function sfDaysFromRows(rows, code) {
  const want = String(code || "").toUpperCase();
  const primary = new Set(), backup = new Set(), cover = new Map();
  let fetchedAt = null, from = null, to = null;
  (rows || []).forEach(r => {
    if (!r || !sfIsDateStr(r.day)) return;
    if (!from || r.day < from) from = r.day;
    if (!to || r.day > to) to = r.day;
    const isP = !!want && String(r.primary_code || "").toUpperCase() === want, isB = !!want && String(r.backup_code || "").toUpperCase() === want;
    if (isP) primary.add(r.day);
    if (isB) backup.add(r.day);
    if (want && !isP && r.cover_code && String(r.cover_code).toUpperCase() === want) {
      const h = sfCoverHours(r.cover_start, r.cover_end);
      cover.set(r.day, { start: h.start, end: h.end, swap: isB });
    }
    if (r.fetched_at && (!fetchedAt || r.fetched_at > fetchedAt)) fetchedAt = r.fetched_at;
  });
  return { primary, backup, cover, fetchedAt, from, to };
}

// ---- the rule's window (2026-10-11: the cache now keeps Silvis history) ----
// A silvis-feed build of 2026-10-11 (server branch feat/dsg-silvis-totals,
// which called itself v7) keeps up to 12 months of past Silvis days (and
// pulls up to today + 400) for FAK's totals card. IT WAS NEVER DEPLOYED: the
// deployed silvis-feed v7 (2026-12-05) is the day cover, still on the
// window below — the totals build must be rebased on it before it ships
// (the cache refuses a pull without the cover keys since 2026-12-06).
// Everything else — the silvisBusy rule
// at every mutation point, the generator fold, the 🚑 chips (the office link
// too), the feed card, the generate gate and the horizon note — must keep
// seeing exactly the rows v6 cached: [today − 7, today + 120] in Central time
// on the day of the pull. Every row of one pull carries that pull's
// fetched_at, so the window is rebuilt from the newest one. FROZEN: these are
// v6's WINDOW_BACK_DAYS / WINDOW_FWD_DAYS — do not "sync" them with the
// history build's.
const SF_RULE_BACK_DAYS = 7;
const SF_RULE_FWD_DAYS = 120;
// sfCentralDay(iso) -> 'YYYY-MM-DD' in America/Chicago, or null when unreadable.
// formatToParts, not a locale's date string (en-CA spells it differently in
// some engines); the device's own time zone never matters.
function sfCentralDay(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(t));
    const get = (k) => (parts.find(p => p.type === k) || {}).value;
    const s = get("year") + "-" + get("month") + "-" + get("day");
    return sfIsDateStr(s) ? s : null;
  } catch (e) { return null; }
}
// sfRuleRows(rows) -> the rows inside [Central date of the newest fetched_at − 7, + 120].
// With no readable fetched_at the rows come back unchanged: the rule would
// rather over-block than go blind.
function sfRuleRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  let newest = null;
  list.forEach(r => { if (r && r.fetched_at && (!newest || r.fetched_at > newest)) newest = r.fetched_at; });
  const c = newest ? sfCentralDay(newest) : null;
  if (!c) return list;
  const from = sfFmt(sfAddD(sfParse(c), -SF_RULE_BACK_DAYS)), to = sfFmt(sfAddD(sfParse(c), SF_RULE_FWD_DAYS));
  return list.filter(r => r && sfIsDateStr(r.day) && r.day >= from && r.day <= to);
}

// sfBusyRanges(daySet) -> [[D, D], ...] sorted — the shape the generator's
// availability map already uses for vacations/no-call ([start,end] pairs).
// Folding FAK's Silvis primary days in as single-day ranges gives EXACTLY
// the 07:00→07:00 overlap semantics with zero generator change, because the
// generator already tests: service week = days 0..5 of the week; a weeknight
// = its own day; the weekend = Fri + Sun (+ next-Mon vacation-only trailing
// edge); holiday pre-assignment = the surgeon's availability on that day.
// A no-call day and a Silvis primary day share the same trailing-edge rule:
// the night BEFORE D (ends 07:00 D) does not overlap; the night OF D does.
function sfBusyRanges(daySet) {
  return Array.from(daySet || []).filter(sfIsDateStr).sort().map(d => [d, d]);
}

// ---- the per-slot overlap check (editor / trade-accept / swap refusal) ----
// sfSlotDays(mondayStr, slotKey) -> ['YYYY-MM-DD', ...]: the calendar days a
// Davenport slot's on-call window touches, i.e. the days D whose Silvis
// 07:00 D → 07:00 D+1 shift would overlap it. The exact INVERSE of the
// Silvis side's deriveKhanBusyDays (east-feed.js):
//   dayCall  → Mon..Sat (Mon-Fri 7a-5p + Sat 7a-Sun 7a)
//   mon..thu → that weekday (5p → 7a next day: overlaps D only)
//   wknd     → Fri (Fri 5p-Sat 7a) and Sun (Sun 7a-Mon 7a) — NOT Saturday
//   "dc" (lock UI legacy key) → same as dayCall
// Holiday 24h coverage is a per-DATE assignment and is checked by the caller
// with the date itself (sfConflictDay(set, [date])).
const SF_SLOT_OFFSETS = { dayCall: [0, 1, 2, 3, 4, 5], dc: [0, 1, 2, 3, 4, 5], mon: [0], tue: [1], wed: [2], thu: [3], wknd: [4, 6] };
function sfSlotDays(mondayStr, slotKey) {
  if (!sfIsDateStr(mondayStr)) return [];
  const offs = SF_SLOT_OFFSETS[slotKey];
  if (!offs) return [];
  const m = sfParse(mondayStr);
  return offs.map(o => sfFmt(sfAddD(m, o)));
}
// sfHeldDays(wk, mondayStr, slotKey, id) -> the days of sfSlotDays that the
// holder `id` would ACTUALLY be on call for in week row `wk` (may be
// undefined): minus any day whose holiday 24h coverage is held by someone
// else, and — for the service week — minus any Service Day overridden to
// someone else. The ONE precedence rule (holiday > override > slot) shared by
// sfOverlaps (the Warnings net) and every per-path refusal, so a refusal can
// never fire where the net would show nothing (and vice versa).
function sfHeldDays(wk, mondayStr, slotKey, id) {
  const days = sfSlotDays(mondayStr, slotKey);
  if (!wk) return days;
  const hc = wk.holidayCoverage || {}, ov = wk.dayCallOverrides || {};
  const heldByOther = (ds) => { const c = hc[ds]; return !!(c && c.surgeonId && id && c.surgeonId !== id); };
  const dc = slotKey === "dayCall" || slotKey === "dc";
  return days.filter(ds => !heldByOther(ds) && !(dc && ov[ds] != null && ov[ds] !== "" && ov[ds] !== id));
}
// sfConflictDay(primarySet, days) -> the first day in `days` that is a Silvis
// primary day, or null.
function sfConflictDay(primarySet, days) {
  if (!primarySet || !primarySet.size) return null;
  for (const d of days || []) if (primarySet.has(d)) return d;
  return null;
}
// sfConflict(primarySet, mondayStr, slotKey) -> conflicting day | null
function sfConflict(primarySet, mondayStr, slotKey) {
  return sfConflictDay(primarySet, sfSlotDays(mondayStr, slotKey));
}
// sfBackupNote(backupSet, mondayStr, slotKey) -> first Silvis BACKUP day the
// slot touches, or null. Soft: informational only, never blocks.
function sfBackupNote(backupSet, mondayStr, slotKey) {
  return sfConflictDay(backupSet, sfSlotDays(mondayStr, slotKey));
}

// ---- the day cover's overlap, by the HOUR (2026-12-05) ----
// A whole Silvis day blocks by the DAY (above); a cover blocks only the
// Davenport hours it overlaps, so each slot is spelled out as its hours.
// SF_SLOT_SPANS[slot] = [[day offset from its Monday, start, end]] in minutes
// of that day's wall clock (an end past 1440 runs into the next morning), one
// span per day of SF_SLOT_OFFSETS, in the same order:
//   dayCall → Mon–Fri 7a–5p, the service Saturday 7a → Sun 7a
//   mon..thu → that night, 5p → 7a
//   wknd → the Friday night 5p → 7a and the Sunday 7a → Mon 7a
// Two windows overlap when each starts before the other ends: a shift that
// ENDS at 17:00 and a cover that STARTS at 17:00 do not overlap.
const SF_SLOT_SPANS = {
  dayCall: [[0, 420, 1020], [1, 420, 1020], [2, 420, 1020], [3, 420, 1020], [4, 420, 1020], [5, 420, 1860]],
  dc: [[0, 420, 1020], [1, 420, 1020], [2, 420, 1020], [3, 420, 1020], [4, 420, 1020], [5, 420, 1860]],
  mon: [[0, 1020, 1860]], tue: [[1, 1020, 1860]], wed: [[2, 1020, 1860]], thu: [[3, 1020, 1860]],
  wknd: [[4, 1020, 1860], [6, 420, 1860]],
};
// whole days since 1970 for 'YYYY-MM-DD' (a calendar count: no clock, no DST)
function sfDayNum(ds) { const p = String(ds).split("-").map(Number); return Math.round(Date.UTC(p[0], p[1] - 1, p[2]) / 864e5); }
// sfSlotSpans(mondayStr, slotKey, onlyDays?) -> [{ day, a, b }] in absolute
// minutes; onlyDays (e.g. sfHeldDays) keeps the spans that start on those days.
function sfSlotSpans(mondayStr, slotKey, onlyDays) {
  if (!sfIsDateStr(mondayStr)) return [];
  const spans = SF_SLOT_SPANS[slotKey];
  if (!spans) return [];
  const m = sfParse(mondayStr), keep = Array.isArray(onlyDays) ? new Set(onlyDays) : null;
  return spans.map(([o, s, e]) => { const ds = sfFmt(sfAddD(m, o)), n = sfDayNum(ds) * 1440; return { day: ds, a: n + s, b: n + e }; })
    .filter(x => !keep || keep.has(x.day));
}
// sfDaySpan24(ds) -> a holiday 24h row: 07:00 ds → 07:00 the next day
function sfDaySpan24(ds) { if (!sfIsDateStr(ds)) return null; const n = sfDayNum(ds) * 1440; return { day: ds, a: n + 420, b: n + 1860 }; }
// sfCoverHit(cover, spans) -> null | { day, start, end, swap, spanDay }: the
// first of the watched code's covers (sfDaysFromRows' cover Map) whose hours
// overlap one of the spans.
function sfCoverHit(cover, spans) {
  if (!cover || typeof cover.get !== "function" || !cover.size || !Array.isArray(spans)) return null;
  for (const sp of spans) {
    if (!sp || !sfIsDateStr(sp.day)) continue;
    // a cover lies inside its own day, so only the span's day and the next can hold one
    for (const ds of [sp.day, sfFmt(sfAddD(sfParse(sp.day), 1))]) {
      const c = cover.get(ds);
      if (!c) continue;
      const h = sfCoverHours(c.start, c.end), n = sfDayNum(ds) * 1440;
      const a = n + sfCoverMinutes(h.start), b = n + sfCoverMinutes(h.end);
      if (a < sp.b && sp.a < b) return { day: ds, start: h.start, end: h.end, swap: !!c.swap, spanDay: sp.day };
    }
  }
  return null;
}
// sfCoverConflict(cover, wk, mondayStr, slotKey, id) -> the hit | null, on the
// hours `id` would ACTUALLY hold in week row `wk` (sfHeldDays: a holiday held
// by someone else, a Service Day overridden away) — the per-path refusals.
function sfCoverConflict(cover, wk, mondayStr, slotKey, id) {
  return sfCoverHit(cover, sfSlotSpans(mondayStr, slotKey, sfHeldDays(wk, mondayStr, slotKey, id)));
}
// sfCoverBlockedSlots(cover) -> ["YYYY-MM-DD|slot", ...]: every (week, slot)
// of the generator (dayCall, mon..thu, wknd) whose hours overlap one of the
// covers — the generator's floor reads it (generator.js slotFloorOk,
// silvisPrimary.coverBlocked). A cover is never folded into the availability
// map: a whole-day block would take his nights too.
const SF_GEN_SLOTS = ["dayCall", "mon", "tue", "wed", "thu", "wknd"];
function sfCoverBlockedSlots(cover) {
  const out = [];
  if (!cover || typeof cover.forEach !== "function" || !cover.size) return out;
  const weeks = new Set();
  cover.forEach((v, ds) => {
    if (!sfIsDateStr(ds)) return;
    const d = sfParse(ds), m = sfAddD(d, -((d.getDay() + 6) % 7));
    weeks.add(sfFmt(m)); weeks.add(sfFmt(sfAddD(m, -7)));
  });
  Array.from(weeks).sort().forEach(m => SF_GEN_SLOTS.forEach(k => { if (sfCoverHit(cover, sfSlotSpans(m, k))) out.push(m + "|" + k); }));
  return out;
}
// sfHolidayBusy(days) -> Set: the days whose holiday 24h (07:00 → 07:00) meets
// his Silvis call — his primary days AND his cover days (a cover lies inside
// its day, so it always overlaps that day's 24h and never the next day's).
function sfHolidayBusy(days) {
  const s = new Set((days && days.primary) || []);
  const c = days && days.cover;
  if (c && typeof c.forEach === "function") c.forEach((v, ds) => s.add(ds));
  return s;
}

// sfOverlaps(schedule, primarySet, davenportId) -> [{ day, mondayStr, slot, label }]
//   Every EXISTING overlap in a published schedule (for the Schedule Warnings
//   list): each (week, slot) FAK holds whose window touches a Silvis primary
//   day. Honors dayCallOverrides (an override of a service day to someone
//   else removes that day; an override TO FAK adds it) and holidayCoverage
//   (a holiday held by someone else on D means D is theirs, not FAK's; one
//   held by FAK is an overlap on D). Precedence: holiday > override > dayCall.
function sfOverlaps(schedule, primarySet, davenportId) {
  const out = [];
  if (!primarySet || !primarySet.size || !davenportId) return out;
  Object.keys(schedule || {}).sort().forEach(mStr => {
    const wk = schedule[mStr];
    if (!wk || !sfIsDateStr(mStr)) return;
    const n = wk.nights || {}, ov = wk.dayCallOverrides || {}, hc = wk.holidayCoverage || {};
    const heldByOther = (ds) => { const c = hc[ds]; return !!(c && c.surgeonId && c.surgeonId !== davenportId); };
    const push = (ds, slot, label) => { if (primarySet.has(ds)) out.push({ day: ds, mondayStr: mStr, slot, label }); };
    // service week: the days he EFFECTIVELY holds — dayCall minus days
    // overridden away, plus days overridden TO him — minus holidays held by
    // someone else (same precedence as sfHeldDays; overrides TO him are the
    // one case sfHeldDays cannot express, hence the explicit walk here)
    sfSlotDays(mStr, "dayCall").forEach(ds => {
      if (heldByOther(ds)) return;
      const overridden = ov[ds] != null && ov[ds] !== "";
      if (overridden ? ov[ds] === davenportId : wk.dayCall === davenportId) push(ds, "dayCall", "service");
    });
    ["mon", "tue", "wed", "thu"].forEach(k => { if (n[k] === davenportId) sfHeldDays(wk, mStr, k, davenportId).forEach(ds => push(ds, k, "night")); });
    if (n.wknd === davenportId) sfHeldDays(wk, mStr, "wknd", davenportId).forEach(ds => push(ds, "wknd", "weekend"));
    Object.keys(hc).forEach(ds => { if (hc[ds] && hc[ds].surgeonId === davenportId && sfIsDateStr(ds)) push(ds, "holiday", "holiday 24h"); });
  });
  return out;
}
// sfCoverOverlaps(schedule, cover, davenportId) -> [{ day, mondayStr, slot, label, start, end, swap, spanDay }]
//   The same walk as sfOverlaps, for his Silvis DAY COVERS: every shift he
//   holds whose HOURS overlap one (one entry per overlapping shift day).
function sfCoverOverlaps(schedule, cover, davenportId) {
  const out = [];
  if (!cover || typeof cover.get !== "function" || !cover.size || !davenportId) return out;
  Object.keys(schedule || {}).sort().forEach(mStr => {
    const wk = schedule[mStr];
    if (!wk || !sfIsDateStr(mStr)) return;
    const n = wk.nights || {}, ov = wk.dayCallOverrides || {}, hc = wk.holidayCoverage || {};
    const heldByOther = (ds) => { const c = hc[ds]; return !!(c && c.surgeonId && c.surgeonId !== davenportId); };
    const push = (spans, slot, label) => spans.forEach(sp => { const h = sfCoverHit(cover, [sp]); if (h) out.push({ day: h.day, mondayStr: mStr, slot, label, start: h.start, end: h.end, swap: h.swap, spanDay: h.spanDay }); });
    const svc = sfSlotDays(mStr, "dayCall").filter(ds => {
      if (heldByOther(ds)) return false;
      const overridden = ov[ds] != null && ov[ds] !== "";
      return overridden ? ov[ds] === davenportId : wk.dayCall === davenportId;
    });
    if (svc.length) push(sfSlotSpans(mStr, "dayCall", svc), "dayCall", "service");
    ["mon", "tue", "wed", "thu"].forEach(k => { if (n[k] === davenportId) push(sfSlotSpans(mStr, k, sfHeldDays(wk, mStr, k, davenportId)), k, "night"); });
    if (n.wknd === davenportId) push(sfSlotSpans(mStr, "wknd", sfHeldDays(wk, mStr, "wknd", davenportId)), "wknd", "weekend");
    Object.keys(hc).forEach(ds => { if (hc[ds] && hc[ds].surgeonId === davenportId && sfIsDateStr(ds)) push([sfDaySpan24(ds)], "holiday", "holiday 24h"); });
  });
  return out;
}

// sfStatus(fetchedAt, nowMs) -> { fetchedAt, ageHours, stale }
//   stale = older than 36h (the feed refreshes on every app load; a day and a
//   half without one means nobody has opened the app, or every refresh
//   failed — either way, say so).
const SF_STALE_HOURS = 36;
function sfStatus(fetchedAt, nowMs) {
  if (!fetchedAt) return { fetchedAt: null, ageHours: null, stale: true };
  const age = ((nowMs || Date.now()) - Date.parse(fetchedAt)) / 36e5;
  if (!Number.isFinite(age)) return { fetchedAt, ageHours: null, stale: true }; // an unreadable timestamp fails toward STALE, never fresh
  return { fetchedAt, ageHours: Math.round(age * 10) / 10, stale: age > SF_STALE_HOURS };
}

// ---- ON-DEMAND DISPLAY (owner decision 2026-09-24) ----
// FAK's Silvis days are OFF the calendar by default; a "🚑 Silvis" Show-bar
// switch turns them on (partners, and office staff on ?public=1&silvis=1),
// and his Mine tab lists them. Everything here reads the derived silvisDays
// sets — which hold the watched code's days ONLY (sfDaysFromRows) — never
// calData (a non-Davenport row there renders as a phantom "N" night: #57),
// and never another Silvis surgeon's code. Dates parse LOCAL (sfParse):
// new Date("YYYY-MM-DD") is UTC midnight and renders the PREVIOUS day in
// America/Chicago.
const SF_DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SF_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// sfDayLabel("2026-10-24") -> "Sat Oct 24"
function sfDayLabel(ds) { const d = sfParse(ds); return SF_DOW[d.getDay()] + " " + SF_MON[d.getMonth()] + " " + d.getDate(); }
// sfUpcoming(silvisDays, todayStr) -> [{ day, role:"P"|"C"|"B" }], today onward,
// soonest first. A day that is both primary and backup lists once, as P; a day
// he covers lists once, as C (with its start, end and swap), even on a swap,
// where he is that day's backup too.
function sfUpcoming(days, todayStr) {
  const p = (days && days.primary) || new Set(), b = (days && days.backup) || new Set();
  const c = (days && days.cover && typeof days.cover.forEach === "function") ? days.cover : new Map();
  const out = [];
  p.forEach(d => { if (sfIsDateStr(d) && d >= todayStr) out.push({ day: d, role: "P" }); });
  c.forEach((v, d) => { if (sfIsDateStr(d) && d >= todayStr && !p.has(d)) out.push({ day: d, role: "C", start: v.start, end: v.end, swap: !!v.swap }); });
  b.forEach(d => { if (sfIsDateStr(d) && d >= todayStr && !p.has(d) && !c.has(d)) out.push({ day: d, role: "B" }); });
  return out.sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : 0));
}
// sfRowLabel({day, role}) -> the Mine row, e.g.
//   "Sat Oct 24 · PRIMARY · 07:00 → Sun 07:00" / "Sat Oct 10 · backup · standby, no block"
//   "Thu Dec 10 · COVER 7a–5p · no Davenport shift in those hours" (", a swap" when he is that day's backup too)
function sfRowLabel(it) {
  if (!it || !sfIsDateStr(it.day)) return "";
  if (it.role === "P") return sfDayLabel(it.day) + " · PRIMARY · 07:00 → " + SF_DOW[sfAddD(sfParse(it.day), 1).getDay()] + " 07:00";
  if (it.role === "C") return sfDayLabel(it.day) + " · COVER " + sfCoverLabel(sfCoverHours(it.start, it.end)) + (it.swap ? ", a swap" : "") + " · no Davenport shift in those hours";
  return sfDayLabel(it.day) + " · backup · standby, no block";
}
// sfCellChip(silvisDays, ds, fakId, opts) -> null | { role, label, title }
//   The ONE decision for the calendar cell: nothing unless the switch is on,
//   FAK resolves, the surgeon/department filters admit him, and ds is one of
//   his Silvis days. opts: { on, sf (surgeon filter id or ""), deptOk, fakName, ruleOn }.
function sfCellChip(days, ds, fakId, opts) {
  const o = opts || {};
  if (!o.on || !fakId || !days || !sfIsDateStr(ds)) return null;
  if (o.sf && o.sf !== fakId) return null;
  if (o.deptOk === false) return null;
  const isP = !!(days.primary && days.primary.has(ds));
  const cv = !isP && days.cover && typeof days.cover.get === "function" ? days.cover.get(ds) : null;
  const isB = !isP && !cv && !!(days.backup && days.backup.has(ds));
  if (!isP && !cv && !isB) return null;
  const who = o.fakName || "?";
  if (cv) {
    const h = sfCoverHours(cv.start, cv.end);
    return { role: "C", label: "🚑 Silvis C · " + who + " " + sfCoverLabel(h),
      title: "Silvis day cover " + h.start + "–" + h.end + (cv.swap ? " (a swap: backup the rest of the shift)" : "") + (o.ruleOn === false ? " (rule silvisBusy is OFF)" : " — no Davenport call may overlap those hours") };
  }
  return isP
    ? { role: "P", label: "🚑 Silvis P · " + who, title: "Silvis PRIMARY 07:00 → 07:00 next day" + (o.ruleOn === false ? " (rule silvisBusy is OFF)" : " — no Davenport call may overlap") }
    : { role: "B", label: "🚑 Silvis B · " + who, title: "Silvis backup — standby, no block" };
}
// sfNotice(rowCount, loadError, fetchedAt, nowMs) -> null | { kind, text }
//   When the switch is ON but the data can't be trusted — never silence (a
//   failed feed must not look like "no Silvis days"). Healthy -> null.
function sfNotice(rowCount, loadError, fetchedAt, nowMs) {
  if (!rowCount) return loadError
    ? { kind: "failed", text: "Silvis feed unavailable — last load failed; Silvis days may be missing." }
    : { kind: "empty", text: "No Silvis days cached." };
  if (loadError) return { kind: "failed-kept", text: "Silvis feed: last load failed — showing the previous cache; recent changes may be missing." };
  const st = sfStatus(fetchedAt, nowMs);
  if (st.stale) return { kind: "stale", text: "Silvis data is stale — fetched " + (st.ageHours === null ? "?" : st.ageHours + "h") + " ago." };
  return null;
}
// sfResolveToggle(param, stored) -> boolean. Precedence: the URL param
// (?silvis=1 / 0) → the device's remembered choice → default OFF.
function sfResolveToggle(param, stored) {
  const p = param == null ? "" : String(param).trim().toLowerCase();
  if (/^(1|true|on|yes)$/.test(p)) return true;
  if (/^(0|false|off|no)$/.test(p)) return false;
  const st = stored == null ? "" : String(stored).trim().toLowerCase();
  if (st === "true") return true;
  if (st === "false") return false;
  return false;
}

// ---- browser I/O (this project only; the Silvis project is never touched
//      from the client — the edge function does that with its own read) ----
// sfLoadFeed(supabaseUrl, headers) -> rows. Throws on non-2xx / non-array.
async function sfLoadFeed(supabaseUrl, headers) {
  const f = (typeof globalThis !== "undefined" && globalThis.fetch) ? globalThis.fetch : null;
  if (!f) throw new Error("silvis-feed: fetch is not available in this runtime");
  const res = await f(supabaseUrl + "/rest/v1/silvis_feed?select=day,primary_code,backup_code,cover_code,cover_start,cover_end,fetched_at&order=day.asc", { headers });
  if (!res.ok) throw new Error("silvis-feed: load failed: HTTP " + res.status);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error("silvis-feed: load returned a non-array body");
  return rows;
}
// sfRefreshFeed(supabaseUrl, authHeaders, force) -> the function's JSON.
// Throws on non-2xx (401 = not signed in; 502 = Silvis fetch failed, cache
// untouched). Without `force` the function answers { ok, skipped:true } from
// a cache younger than 15 min (idempotent across 7 users on app load); the
// Refresh button passes force=true (header x-force-refresh: 1) so a person
// asking for a re-pull always gets one.
async function sfRefreshFeed(supabaseUrl, authHeaders, force) {
  const f = (typeof globalThis !== "undefined" && globalThis.fetch) ? globalThis.fetch : null;
  if (!f) throw new Error("silvis-feed: fetch is not available in this runtime");
  const headers = force ? Object.assign({}, authHeaders, { "x-force-refresh": "1" }) : authHeaders;
  const res = await f(supabaseUrl + "/functions/v1/silvis-feed", { method: "POST", headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("silvis-feed: refresh failed: HTTP " + res.status + (body && body.error ? " — " + body.error : ""));
  return body;
}

// Node export for the harness; a no-op in the browser (classic script).
if (typeof module !== "undefined" && module.exports) {
  module.exports = { SF_RULE_DEFAULT, sfRule, sfRuleActive, sfDaysFromRows, sfRuleRows, sfCentralDay, SF_RULE_BACK_DAYS, SF_RULE_FWD_DAYS, sfBusyRanges, sfSlotDays, sfHeldDays, sfConflictDay, sfConflict, sfBackupNote, sfOverlaps, sfStatus, sfLoadFeed, sfRefreshFeed, SF_STALE_HOURS, sfDayLabel, sfUpcoming, sfRowLabel, sfCellChip, sfNotice, sfResolveToggle,
    SF_COVER_DEFAULT, sfCoverClock, sfCoverMinutes, sfCoverHours, sfHourLabel, sfCoverLabel, SF_SLOT_SPANS, sfDayNum, sfSlotSpans, sfDaySpan24, sfCoverHit, sfCoverConflict, sfCoverBlockedSlots, sfHolidayBusy, sfCoverOverlaps };
}
