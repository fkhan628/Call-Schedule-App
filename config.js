// DSG Call Schedule — Configuration & Constants
// This file contains Supabase config, DB helpers, surgeon data, and shift constants.

/* ═══════════════════════════════════════════════════
   SUPABASE CONFIG
   ═══════════════════════════════════════════════════ */
const SUPABASE_URL = "https://xqongyahdnkozqunpwmu.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhxb25neWFoZG5rb3pxdW5wd211Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU3Nzg2NDksImV4cCI6MjA5MTM1NDY0OX0.a2p_twcuDAfI_ju-oGzut_NCPNzKjBEbkhVsMGXYyww";

// Lightweight Supabase REST client (no SDK dependency needed)
const dbHeaders = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" };

// The account THIS TAB is signed in as (auth.bindUser — review r4 branch-4).
// Every tab of a browser shares localStorage's one stored session: after tab 1
// signs out and signs in as B, tab 2 — still showing A, A's role, A's unsaved
// weeks — read B's token on every request, and sent A's pending weeks and every
// later edit with B's JWT. While a user is bound, a stored session whose JWT
// `sub` is someone else's is NO session here: getSession() answers null,
// dbReadHeaders() reads as anon, dbAuthHeaders() sends nothing authenticated
// (anon — RLS refuses it). The tab then shows "Sign in again", and that renews
// the STORED session (refreshKeep), landing as another account: the session
// boundary runs and this tab's unsaved weeks are discarded, said so. The app
// binds on every sign-in (the password, the stored session at app open, Face
// ID, "Sign in again") and unbinds at its sign-out — nothing is bound while the
// sign-in form's own request runs. An undecodable token while bound: no session.
let _authBoundUser = null;
const _jwtSub = (token) => {
  try { const p = JSON.parse(atob(String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); return p && typeof p.sub === "string" ? p.sub : null; }
  catch (e) { return null; }
};
// The stored token as THIS tab may use it: itself, or null when it belongs to
// another account than the bound one.
const _tokenForTab = (token) => (!token ? null : (!_authBoundUser || _jwtSub(token) === _authBoundUser) ? token : null);

// Session-aware headers: returns headers with the logged-in user's JWT when a
// session is stored in localStorage, else falls back to anon-key headers.
// This is what every authenticated WRITE must use so RLS sees the real user.
// NOTE: this deliberately sends the stored token even if it is EXPIRED — an
// expired-token write must fail loudly (401) through each write's error
// contract, never silently degrade to an anon attempt. Reads use
// dbReadHeaders() below, which IS expiry-aware.
function dbAuthHeaders() {
  try {
    const token = _tokenForTab(localStorage.getItem("dsg-auth-token")); // (another account's — another tab's — is none here: anon)
    if (token) return { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  } catch(e) { console.warn("dbAuthHeaders: session read failed, using anon:", e); }
  return dbHeaders;
}

// True when the stored JWT is present, decodable, and not within 30s of its
// exp. Defensive by design: ANY parse failure counts as stale (never throws).
function jwtIsFresh(token) {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp === "number" && payload.exp * 1000 > Date.now() + 30000;
  } catch (e) { return false; }
}

// READ headers: like dbAuthHeaders(), but if the stored token is expired or
// undecodable, fall back to ANON for this request instead of sending a dead
// token. Root fix for the cold-open race (2026-07-18): the data-load effect's
// first pass runs before the auth path refreshes a >1h-old token, so every
// read 401'd — wiping vacations state pre-PR#14 (the blob-mirror poison behind
// the office-digest incident) and toasting after it. The synced tables are
// anon-readable, so an anon first pass succeeds; reads that DO need identity
// (RLS-filtered rows) return [] and are repaired by the reloadTrigger second
// pass. WRITES must never use this — see dbAuthHeaders above.
function dbReadHeaders() {
  try {
    const token = _tokenForTab(localStorage.getItem("dsg-auth-token")); // (another account's: anon)
    if (token && jwtIsFresh(token)) return { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    if (token) console.warn("dbReadHeaders: stored token is expired/undecodable — reading as anon (auth refresh will restore it).");
  } catch(e) { console.warn("dbReadHeaders: session read failed, using anon:", e); }
  return dbHeaders;
}

// The `supabase` wrapper is DELIBERATELY MINIMAL — it implements ONLY the two
// chains the app actually uses:
//   • supabase.from(t).select(cols).eq(col,val).single()  → { data, error }
//       .single() returns the FIRST row or null and never errors on zero rows
//       (maybeSingle semantics) — there is NO .maybeSingle(); use .single().
//   • supabase.from(t).upsert(row)                         → { error }
// For insert/update/delete/order/limit/multiple-filters use db.* (below),
// dbAuth.*, or a raw fetch (see the time_off deletes in index-source.html).
// Any unsupported method throws a clear "not implemented" error. Previously an
// absent method threw a bare "x is not a function" TypeError, which callers'
// catch blocks swallowed — that silence masked a broken delete and a dead
// .maybeSingle() call in the signup path.
const _notImpl = (sig, hint) => () => {
  throw new Error(`supabase wrapper: ${sig} is not implemented — ${hint || "use db.*, dbAuth.*, or a raw fetch."}`);
};
const supabase = {
  from: (table) => ({
    select: (cols) => ({
      eq: (col, val) => ({
        single: async () => {
          // Read path → expiry-aware headers (anon fallback on a dead token).
          const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=${cols}&${col}=eq.${val}`, { headers: dbReadHeaders() });
          // THROW on HTTP failure, exactly like db.query. Previously a failed
          // read returned {data:null, error:null}: a PostgREST error body is an
          // object with message/code and NO `error` key, so rows?.error was
          // undefined and rows?.[0] was undefined — failure was byte-identical
          // to "no such row", AND error:null actively claimed success. Every
          // caller reads only {data}, so a transient 5xx/429 (or a revoked
          // token, or an RLS-blocked read under the anon fallback) silently
          // meant "row absent". At the mount blob read that skipped the whole
          // load block WITHOUT arming loadFailedRef, so a later time_off
          // refresh autosaved default roster/counts/holidays over the real
          // blob and showed "Saved". A genuine empty result is HTTP 200 + []
          // and still returns {data:null} without throwing.
          if (!res.ok) {
            const body = await res.text().catch(() => "");
            throw new Error(`supabase.${table}.single() failed: HTTP ${res.status} ${body.slice(0, 200)}`);
          }
          const rows = await res.json();
          return { data: rows?.[0] || null, error: rows?.error || null };
        },
        maybeSingle: _notImpl(".eq().maybeSingle()", "use .single(), which already has maybeSingle semantics (first row or null, no error on zero rows)."),
        order: _notImpl(".eq().order()"),
        limit: _notImpl(".eq().limit()"),
        eq: _notImpl("chained .eq().eq()"),
      }),
      single: _notImpl(".select().single() without .eq()"),
      maybeSingle: _notImpl(".select().maybeSingle()"),
      order: _notImpl(".select().order()"),
      limit: _notImpl(".select().limit()"),
      in: _notImpl(".select().in()"),
    }),
    // upsert(row, { ifStamp }) — the shared setup's compare-and-swap (review
    // D3, 2026-12-05; as the Silvis app's saveBlobOnce): a PATCH of the row
    // id=row.id ONLY while its updated_at is still ifStamp — URL-encoded (the
    // "+" of "+00:00" reads as a space otherwise); a null stamp matches a NULL
    // updated_at. Prefer: return=representation, so the rows it changed come
    // back: { error: null, rows: [row] } with the server's own stamp, or
    // rows: [] when the row moved since (PostgREST answers 200 + zero rows).
    // { error } on an HTTP failure and a throw on a network one, as below.
    // An older index.html never passes it (a plain upsert, as before); an older
    // config.js ignores it (no `rows` in the answer: written as before).
    upsert: async (row, opts) => {
      if (opts && Object.prototype.hasOwnProperty.call(opts, "ifStamp")) {
        const body = Object.assign({}, row); delete body.id;
        const at = opts.ifStamp;
        const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(row.id)}&updated_at=${at ? "eq." + encodeURIComponent(at) : "is.null"}`, {
          method: "PATCH", headers: { ...dbAuthHeaders(), Prefer: "return=representation" },
          body: JSON.stringify(body),
        });
        const text = await res.text().catch(() => "");
        if (!res.ok) return { error: text || `HTTP ${res.status}` };
        let rows = [];
        try { rows = text ? JSON.parse(text) : []; } catch (e) { rows = []; }
        return { error: null, rows: Array.isArray(rows) ? rows : [] };
      }
      const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
        method: "POST", headers: { ...dbAuthHeaders(), Prefer: "resolution=merge-duplicates" },
        body: JSON.stringify(row),
      });
      return { error: res.ok ? null : await res.text() };
    },
    insert: _notImpl("from().insert()", "use db.insert()."),
    update: _notImpl("from().update()", "use db.update()."),
    delete: _notImpl("from().delete()", "use a raw fetch (see the time_off deletes in index-source.html)."),
    eq: _notImpl("from().eq() without .select()"),
  }),
};

// Extended DB helpers for new tables
const db = {
  async query(table, { eq, order, limit, select, headers } = {}) {
    let url = `${SUPABASE_URL}/rest/v1/${table}?select=${select || "*"}`;
    if (eq) Object.entries(eq).forEach(([k, v]) => { url += `&${k}=eq.${v}`; });
    if (order) url += `&order=${order}`;
    if (limit) url += `&limit=${limit}`;
    // Read path → expiry-aware headers (anon fallback on a dead token); or
    // the headers its caller already chose for it (querySignedIn, below).
    const res = await fetch(url, { headers: headers || dbReadHeaders() });
    // HTTP failure THROWS, exactly like a network failure already does — a
    // failed read must never be indistinguishable from an empty table. (An
    // RLS-filtered read is HTTP 200 + [] — that's data, not an error, and
    // still returns [].) Every call site already try/catches (the network
    // path has exercised those catches for years); on failure they now keep
    // prior state instead of adopting a wrongly-empty []. The old silent-[]
    // contract let a failed time_off read wipe the vacations state and
    // poison the blob mirror (the 2026-07-18 office-digest incident).
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`db.query(${table}) failed: HTTP ${res.status} ${body.slice(0, 200)}`);
    }
    return await res.json();
  },
  // A read of a table only a SIGNED-IN account may read (review D7,
  // 2026-12-05): vacation_requests, shift_trade_requests and notifications are
  // RLS "to authenticated". A read that would go out as anon — dbReadHeaders'
  // fallback when the stored token has expired, or is another account's (tab
  // binding) — answers 200 + [] and would empty the list on screen an hour
  // into a session. It is not sent: null ("not read"), never [], and the
  // caller keeps its list. Decided by the headers this very read would carry
  // (dbReadHeaders' own choice), never by a clock test of its own. A token
  // sent and refused still throws (db.query), as any failed read.
  async querySignedIn(table, opts) {
    const headers = dbReadHeaders();
    if (!headers || headers === dbHeaders) return null;
    return db.query(table, Object.assign({}, opts || {}, { headers }));
  },
  async insert(table, row) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
      method: "POST", headers: { ...dbAuthHeaders(), Prefer: "return=representation" },
      body: JSON.stringify(row),
    });
    const data = await res.json();
    // On failure, return data:null (NOT the PostgREST error body) so callers'
    // `if (data)` success-guards can't mis-fire on the error object — that
    // false-success masked the RLS-blocked notifications insert. `error` still
    // carries the failure detail for callers that check it.
    return { data: res.ok ? (Array.isArray(data) ? data[0] : data) : null, error: res.ok ? null : data, status: res.status }; // (status: a 401 is a sign-in that expired — review M65)
  },
  async update(table, id, data) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, {
      method: "PATCH", headers: { ...dbAuthHeaders(), Prefer: "return=representation" },
      body: JSON.stringify(data),
    });
    return { error: res.ok ? null : await res.text(), status: res.status }; // (status: a 401 is a sign-in that expired — review M65)
  },
  async upsert(table, row) {
    return supabase.from(table).upsert(row);
  },
  // Write only `fields` of the row(s) where `col` = `val` (review D11, 2026-12-05): the notification card saves what
  // changed, never the whole row from this device's copy. Signed-in headers; the rows written come back, so a write
  // that matched nothing — the row is gone, or RLS refused it (200 + []) — is told apart from one that landed.
  // { rows, error, status }; error is null and rows an array when the request answered 2xx.
  async patchWhere(table, col, val, fields) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${col}=eq.${encodeURIComponent(val)}`, {
      method: "PATCH", headers: { ...dbAuthHeaders(), Prefer: "return=representation" },
      body: JSON.stringify(fields),
    });
    const text = await res.text().catch(() => "");
    if (!res.ok) return { rows: null, error: text || `HTTP ${res.status}`, status: res.status };
    let rows = []; try { rows = text ? JSON.parse(text) : []; } catch (e) { rows = []; }
    return { rows: Array.isArray(rows) ? rows : [], error: null, status: res.status };
  },
};

/* ═══════════════════════════════════════════════════
   DATA-LOSS SAFEGUARDS
   ═══════════════════════════════════════════════════
   Context: the May/June 2026 wipe happened because LOAD is permissive
   (only adopts fields that are present) while AUTOSAVE is unconditional
   (always writes the full blob from current state). Any transiently-empty
   state therefore decays the DB one-way. These helpers let the component
   refuse empty-over-real writes and keep recoverable snapshots. */

// A payload "looks wiped" when it carries NONE of the operational data that is
// expensive to recreate: no schedule weeks, no vacations, no APP shifts.
// This deliberately ignores historical count config and the surgeon/APP roster
// (which default to INIT_* and are therefore always "present"). It is true for
// the literal {} blob that the old Reset button wrote, but FALSE for a normal
// clearSchedule (which keeps vacations/appShifts) — so legitimate clears still
// save.
// NOTE: p.schedule/p.vacations here are the reason buildStateBundle keeps
// those keys in the in-memory bundle even though blob writes strip them —
// this predicate IS their consumer. (A dataCounts-marker variant that would
// free the bundle of them was built, verified, and PARKED 2026-08-08 with the
// mirror-retirement cancellation — see REMAINING-WORK.)
function payloadLooksWiped(p) {
  if (!p || typeof p !== "object") return true;
  const noSchedule = !p.schedule || Object.keys(p.schedule).length === 0;
  const noVac      = !p.vacations || Object.keys(p.vacations).length === 0;
  const noApp      = !p.appShifts || Object.keys(p.appShifts).length === 0;
  return noSchedule && noVac && noApp;
}

// Build vacations / noCallDays maps from time_off rows — the same shape the
// app's loadTimeOff produces ({ person_id: [[start, end, id], ...] }, sorted
// by start). Top-level copy so snapshots.capture below can fold time_off;
// the component keeps its own identical local const for now (it shadows this
// one harmlessly — dedupe rides a later refactor, not a data-safety PR).
const buildTimeOffMaps = (rows) => {
  const vac = {}, nc = {};
  (rows || []).forEach(r => {
    // A person id that names a built-in property ("constructor", "__proto__", "toString"...) is
    // skipped: it made this push throw, so ONE such row (anyone who can sign up can store it)
    // blanked everyone's time off and refused the capture (security review 2026-12-05).
    if (r.person_id in Object.prototype) return;
    const tgt = r.kind === "nocall" ? nc : vac;
    (tgt[r.person_id] = tgt[r.person_id] || []).push([r.start_date, r.end_date, r.id]);
  });
  const byStart = (a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  Object.values(vac).forEach(a => a.sort(byStart));
  Object.values(nc).forEach(a => a.sort(byStart));
  return { vac, nc };
};

// Snapshot helper. Before any destructive write, copy the row that is CURRENTLY
// persisted (not local state) into call_schedule_snapshots so it can always be
// restored by hand. Never throws; callers gate destructive actions on .ok.
//
// The schedule (schedule_weeks) fold is REQUIRED when the capture comes right
// before a destructive operation (sync v2, 2026-10-12): clear, regenerate,
// factory reset, and the restore's own before_restore. A snapshot without the
// schedule can't put it back — and restoring such a snapshot used to delete
// every week. A genuine empty table is recorded as schedule: {}. opts.minWeeks
// (the caller's count of weeks it knows exist) turns an EMPTY read into a
// failure too: schedule_weeks is anon-readable, so 200 + [] while weeks exist
// is the RLS/anon shape, not an empty schedule. A periodic capture fails the
// same way (A15): a schedule-less snapshot can't put the schedule back, and
// inserting one would reset captureIfStale's 6-hour clock.
const SNAPSHOT_STRICT_REASONS = ["clear_schedule", "regenerate", "reset_all_data", "before_restore"];
// One request of a capture, with its timeout (snapshots.timeoutMs, 15 s —
// review r3 regress-3). It used to wait for ever: a hung read or insert held
// the destructive tap waiting on it (clear, Generate & Publish, factory reset,
// Accept & Publish, restore's before_restore) open indefinitely — across a
// sign-out too. The timer covers reading the body; at the timeout the request
// is aborted, and the capture fails closed as on any failed request (its
// caller refuses: "Couldn't save a backup snapshot — … cancelled"). Answers a
// settled response (its body already read), or throws.
const snapReq = async (url, init) => {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) { /* already settled */ } }, snapshots.timeoutMs) : null;
  try {
    const res = await fetch(url, ctl ? { ...init, signal: ctl.signal } : init);
    const text = await res.text();
    return { ok: res.ok, status: res.status, text: async () => text, json: async () => JSON.parse(text) };
  } finally { if (timer) clearTimeout(timer); }
};
const snapshots = {
  timeoutMs: 15000,
  async capture(reason, opts) {
    const strict = SNAPSHOT_STRICT_REASONS.includes(reason);
    const minWeeks = (opts && opts.minWeeks) || 0;
    try {
      const res = await snapReq(
        `${SUPABASE_URL}/rest/v1/call_schedule_data?id=eq.main&select=data,updated_at`,
        { headers: dbAuthHeaders() }
      );
      // A FAILED READ MUST NOT LOOK LIKE AN EMPTY ROW. This previously did
      // `res.ok ? json : []` → current=null → the "nothing to snapshot" exit
      // below → {ok:true}. Callers gate destructive actions on .ok, so factory
      // reset / regenerate / clearSchedule all proceeded believing a backup
      // existed when none had been written — the capture-failure-BLOCKS-the-
      // action safeguard (built after two wipe incidents) was hollow. A stale
      // mid-session token guarantees this path: these reads use dbAuthHeaders,
      // which sends the token as-is with no expiry check.
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        console.warn(`Snapshot capture: source read failed (HTTP ${res.status})`, body.slice(0, 200));
        return { ok: false, error: `source read failed: HTTP ${res.status}` };
      }
      const rows = await res.json();
      let current = rows?.[0]?.data ?? null;
      // The schedule lives in the schedule_weeks table, not the blob, so fold
      // it back in here — otherwise the snapshot would have no schedule and
      // couldn't restore one. Required for a destructive reason (see above);
      // best-effort otherwise.
      let foldErr = null;
      try {
        const wres = await snapReq(
          `${SUPABASE_URL}/rest/v1/schedule_weeks?select=week_monday,data&order=week_monday.asc&limit=5000`,
          { headers: dbAuthHeaders() }
        );
        if (wres.ok) {
          const wrows = await wres.json();
          if (!Array.isArray(wrows)) foldErr = "schedule read returned no list";
          else if (wrows.length < minWeeks) foldErr = `schedule read came back with ${wrows.length} weeks while ${minWeeks}+ exist (an anon/RLS-filtered read?)`;
          else {
            const sched = {};
            wrows.forEach(r => { sched[r.week_monday] = r.data; });
            current = { ...(current || {}), schedule: sched }; // {} for a genuinely empty table
          }
        } else foldErr = `schedule read failed: HTTP ${wres.status}`;
      } catch (e) { foldErr = "schedule read failed: " + String(e); }
      // A15: a snapshot without the schedule can't put it back — for ANY
      // reason (a periodic one included: inserting it would reset the 6-hour
      // clock on a backup that can't restore the schedule).
      if (foldErr) {
        console.warn("Snapshot: schedule_weeks fold failed:", foldErr);
        return { ok: false, error: foldErr };
      }
      // Vacations/no-call live in the time_off table (the blob mirror was
      // retired in PR #18), so fold them back in under the old mirror keys —
      // without this, snapshots carry NO vacations and a time_off wipe would
      // be unrecoverable. Best-effort for most reasons — EXCEPT the one whose
      // caller then deletes the time off (review r4 fixes-10): the factory
      // reset's snapshot is its only way back to the vacations, so a time_off
      // read that fails, times out or returns no list fails the capture
      // (ok:false — the reset is refused: "Couldn't save a backup snapshot").
      // (The schedule_weeks fold above is strict for every destructive reason.)
      // The explicit order makes consecutive snapshots byte-stable on ties.
      const timeOffStrict = reason === "reset_all_data";
      let timeOffErr = null;
      try {
        const tres = await snapReq(
          `${SUPABASE_URL}/rest/v1/time_off?select=id,person_id,kind,start_date,end_date&order=start_date.asc`,
          { headers: dbAuthHeaders() }
        );
        if (tres.ok) {
          const trows = await tres.json();
          if (!Array.isArray(trows)) timeOffErr = "time_off read returned no list";
          else if (trows.length) {
            const { vac, nc } = buildTimeOffMaps(trows);
            current = { ...(current || {}), vacations: vac, noCallDays: nc };
          }
        } else timeOffErr = `time_off read failed: HTTP ${tres.status}`;
      } catch (e) { timeOffErr = "time_off read failed: " + String(e); }
      if (timeOffErr) {
        console.warn("Snapshot: time_off fold failed:", timeOffErr);
        if (timeOffStrict) return { ok: false, error: timeOffErr };
      }
      // Don't bother snapshotting an already-empty row. This exit is now
      // reached ONLY on a genuine 200 with nothing worth keeping — a real
      // failure returned above — so an empty DB still doesn't block a
      // legitimate reset.
      if (current && !payloadLooksWiped(current)) {
        const ins = await snapReq(`${SUPABASE_URL}/rest/v1/call_schedule_snapshots`, {
          method: "POST",
          headers: { ...dbAuthHeaders(), Prefer: "return=minimal" },
          body: JSON.stringify({
            reason: reason || "manual",
            data: current,
            source_updated_at: rows?.[0]?.updated_at ?? null,
          }),
        });
        if (!ins.ok) {
          const body = await ins.text().catch(() => "");
          console.warn(`Snapshot capture: insert failed (HTTP ${ins.status})`, body.slice(0, 200));
          return { ok: false, error: `snapshot insert failed: HTTP ${ins.status}` };
        }
        return { ok: true };
      }
      return { ok: true, skipped: "empty_or_missing" };
    } catch (e) {
      console.warn("Snapshot capture failed:", e);
      return { ok: false, error: String(e) };
    }
  },
  // Returns an ARRAY on success, or NULL when the list could not be loaded.
  // Never [] on failure: the restore UI renders the same "No snapshots yet."
  // for an empty array, so a transient failure read as "you have no backups"
  // in exactly the moment someone is trying to recover. Callers must treat
  // null as "couldn't load" and offer a retry. (Deliberately keeps
  // dbAuthHeaders rather than the expiry-aware read headers: this table is
  // RLS-filtered to [] for anon, so an anon fallback would turn a detectable
  // 401 into an undetectable empty list.)
  async list(limit) {
    try {
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/call_schedule_snapshots?select=id,reason,source_updated_at,created_at&order=created_at.desc&limit=${limit || 25}`,
        { headers: dbAuthHeaders() }
      );
      if (!res.ok) {
        console.warn(`Snapshot list failed (HTTP ${res.status})`);
        return null;
      }
      return await res.json();
    } catch (e) { console.warn("Snapshot list failed:", e); return null; }
  },
  // Periodic safety net: capture at most once per maxAgeHours (default 6), so
  // corruption that never passes through a destructive button still has a
  // recent restore point without flooding the table. opts go to capture()
  // (A15: minWeeks, so an empty schedule read while weeks are known fails the
  // capture instead of saving schedule: {}).
  async captureIfStale(reason, maxAgeHours, opts) {
    try {
      const hours = maxAgeHours || 6;
      const recent = await this.list(1);
      const newest = recent?.[0]?.created_at ? new Date(recent[0].created_at).getTime() : 0;
      if (Date.now() - newest < hours * 3600 * 1000) return { ok: true, skipped: "fresh" };
      return await this.capture(reason || "periodic", opts);
    } catch (e) { return { ok: false, error: String(e) }; }
  },
  // Restore a snapshot: roster/config back into the call_schedule_data blob,
  // schedule back into schedule_weeks. The schedule leg MUST go through the
  // app's own sync (the sync engine's authoritative job: a fresh whole-table
  // read, then per-week writes, the outcome reported honestly), which lives
  // in the component — the caller passes it in as applySchedule. A restore is
  // itself destructive, so the CURRENT state is snapshotted first and the
  // restore aborts if that capture fails. opts.confirm(schedule, snap), when
  // given, is asked once the snapshot is read and before anything is written
  // (A15: the caller states the week change); a "no" returns { cancelled }.
  // opts.proceed(), when given, is asked after the before_restore snapshot and
  // right before the blob is written (review r3 regress-3: the caller's session
  // still the one that asked — a sign-out or another account's sign-in during
  // that snapshot); false returns { cancelled } with nothing written.
  async restore(snapshotId, applySchedule, opts) {
    if (!snapshotId) return { ok: false, error: "No snapshot id" };
    if (typeof applySchedule !== "function") {
      return { ok: false, error: "restore() requires the app's schedule applier (the CAS sync path) — refusing to bypass it" };
    }
    try {
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/call_schedule_snapshots?id=eq.${encodeURIComponent(snapshotId)}&select=id,reason,created_at,data`,
        { headers: dbAuthHeaders() }
      );
      if (!res.ok) return { ok: false, error: `Snapshot fetch failed (${res.status})` };
      const rows = await res.json();
      const snap = rows?.[0];
      const payload = snap && (typeof snap.data === "string" ? JSON.parse(snap.data) : snap.data);
      if (!payload) return { ok: false, error: "Snapshot not found or has no data" };
      if (payloadLooksWiped(payload)) return { ok: false, error: "Snapshot looks empty — refusing to restore it" };
      // A snapshot taken while the schedule couldn't be read has no schedule
      // key. Restoring it would mean "make the schedule empty" — every week
      // deleted. Refuse it (sync v2, I6); {} (a genuinely empty schedule) is a
      // real value and is allowed.
      if (!payload.schedule || typeof payload.schedule !== "object") return { ok: false, error: "This snapshot has no schedule in it (the schedule couldn't be read when it was taken) — restoring it would delete every week, so it was refused. Nothing was changed." };
      if (opts && typeof opts.confirm === "function" && !(await opts.confirm(payload.schedule, snap))) return { ok: false, cancelled: true };
      const pre = await this.capture("before_restore", opts && opts.minWeeks ? { minWeeks: opts.minWeeks } : undefined);
      if (!pre.ok) return { ok: false, error: "Couldn't snapshot the current state first — restore aborted, nothing changed" };
      if (opts && typeof opts.proceed === "function" && !opts.proceed()) return { ok: false, cancelled: true };
      const schedule = payload.schedule;
      const blob = { ...payload }; delete blob.schedule;
      const ts = new Date().toISOString();
      const up = await db.upsert("call_schedule_data", { id: "main", data: blob, updated_at: ts });
      if (up && up.error) return { ok: false, error: "Config write failed: " + up.error };
      // The restored setup goes back to the caller NOW, before the weeks job
      // (review D4, 2026-12-05; the Silvis app's onBlobWritten): adopted only
      // after the job, the pre-restore setup on screen was saved back over it
      // meanwhile. Optional both ways — an older index.html passes none (it
      // adopts after the job, as before), and a throw here never stops the
      // restore: the blob is written, the weeks job goes on.
      if (opts && typeof opts.onBlobWritten === "function") {
        try { opts.onBlobWritten(blob, ts); } catch (e) { console.warn("restore: onBlobWritten threw (the blob is written; the weeks job goes on):", e); }
      }
      const applied = await applySchedule(schedule);
      // Still writing past its deadline (A5(f)): the blob is back, the
      // schedule's outcome comes later — the caller adopts the blob as on success.
      if (applied && applied.running) return { ok: false, running: true, error: applied.error, blobRestored: true, blob, schedule, ts, reason: snap.reason, created_at: snap.created_at };
      // The schedule leg refused or not fully landed: the blob is back all the
      // same — the caller adopts it too (left un-adopted, its next autosave
      // wrote the pre-restore setup over it — review r2 fixes-1) and says the
      // setup was restored, the weeks not.
      if (applied && applied.ok === false) {
        return { ok: false, error: applied.error || "Schedule apply failed", blobRestored: true, blob, schedule, ts, reason: snap.reason, created_at: snap.created_at };
      }
      return { ok: true, blob, schedule, ts, reason: snap.reason, created_at: snap.created_at };
    } catch (e) {
      console.warn("Snapshot restore failed:", e);
      return { ok: false, error: String(e) };
    }
  },
};

/* ═══════════════════════════════════════════════════
   CONSTANTS
   ═══════════════════════════════════════════════════ */
const NIGHT_KEYS = ["mon","tue","wed","thu"];
const ALL_SHIFT_KEYS = ["dayCall","mon","tue","wed","thu","wknd"];
const SHIFT_LABELS = { dayCall:"Service Week (incl. Sat)", mon:"Mon Night", tue:"Tue Night", wed:"Wed Night", thu:"Thu Night", wknd:"Weekend" };
const SHIFT_TIMES = { dayCall:"M–F 7a–5p + Sat 7a–Sun 7a", mon:"Mon 5p–7a", tue:"Tue 5p–7a", wed:"Wed 5p–7a", thu:"Thu 5p–7a", wknd:"Fri 5p–Sat 7a & Sun 7a–Mon 7a" };
const SHIFT_ICONS = { dayCall:"🏥", mon:"🌙", tue:"🌙", wed:"🌙", thu:"🌙", wknd:"🌗" };
const DAY_HDR = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const MO = ["January","February","March","April","May","June","July","August","September","October","November","December"];

// `dk` (UI batch 2, 2026-12-05): each colour's text in dark mode — the Calendar's dark cells and chips, where
// tx would sit dark on dark; ≥ 4.5:1 on every dark chip (sync-guards UC). An older index.html ignores it.
// `tx` is ≥ 4.5:1 on every light chip fill and on its own tg (UI batch 3, 2026-12-05, sync-guards UD): five were
// under it and are a shade darker, same hue — DJA #8a6a10 → #866710, ARW #b06050 → #945143 (3.5:1 on its tag),
// PAL[2] #1a8040 → #197b3d, PAL[3] #8a7010 → #81680f, PAL[6] #a85820 → #a5561f.
const PAL = [
  { tx:"#0e6fa8", bd:"#a8d4f0", tg:"#e8f4fc", dk:"#7ac0f0" },
  { tx:"#a8306a", bd:"#e8a0c8", tg:"#fce8f4", dk:"#f0a0c8" },
  { tx:"#197b3d", bd:"#a0d8b0", tg:"#e8fce8", dk:"#90d8a8" },
  { tx:"#81680f", bd:"#e0d090", tg:"#faf4e0", dk:"#e0c860" },
  { tx:"#6030a8", bd:"#c0a8e8", tg:"#f0e8fc", dk:"#c0a8f0" },
  { tx:"#2868a8", bd:"#a0c8e8", tg:"#e8f0fc", dk:"#9cc0ec" },
  { tx:"#a5561f", bd:"#e8c0a0", tg:"#fcf0e8", dk:"#f0b080" },
];

// Name-pinned surgeon colors — each surgeon has consistent colors across
// the entire app regardless of their position in the surgeons[] array.
// Muted palette chosen for visual harmony; tx is the primary accent color
// (labels, chips), bd is the border, tg is the soft background fill.
const SURGEON_COLOR_BY_NAME = {
  "DJA": { tx:"#866710", bd:"#e0c870", tg:"#fcf3d0", dk:"#e0c060" }, // warm mustard yellow
  "MCC": { tx:"#7a5a40", bd:"#c8ac8c", tg:"#f0e4d4", dk:"#d8b898" }, // warm taupe / clay
  "RPC": { tx:"#3a7048", bd:"#a8c8a8", tg:"#e4f0e0", dk:"#9cd0a8" }, // sage green
  "KJH": { tx:"#a04878", bd:"#e0a8c4", tg:"#fce0ec", dk:"#f0a0c8" }, // dusty rose pink
  "REH": { tx:"#2a3040", bd:"#707888", tg:"#d8dce4", dk:"#d0d6e0" }, // deep charcoal (reads as black; in dark mode, near white)
  "FAK": { tx:"#2c5888", bd:"#9cb8d4", tg:"#dde8f4", dk:"#9cc0ec" }, // slate blue
  "ARW": { tx:"#945143", bd:"#e8b0a0", tg:"#fcdcd0", dk:"#f0a898" }, // soft coral
};

// Helper: look up colors for a surgeon by name, falling back to the indexed
// PAL palette if the name isn't in the pinned map (e.g. future surgeons).
function surgeonColors(name, idx) {
  if (name && SURGEON_COLOR_BY_NAME[name]) return SURGEON_COLOR_BY_NAME[name];
  return PAL[(idx || 0) % 7];
}

// APP palette — warm tones to distinguish from surgeon colors
const APP_PAL = [
  { tx:"#985020", bd:"#e0b890", tg:"#faf0e4", dk:"#e8a878" },
  { tx:"#883868", bd:"#d8a0c0", tg:"#f8e8f0", dk:"#e8a8d0" },
  { tx:"#487020", bd:"#b8d898", tg:"#f0f8e8", dk:"#b8e098" },
  { tx:"#306080", bd:"#a0c8d8", tg:"#e8f4f8", dk:"#98d0e8" },
  { tx:"#5a4a90", bd:"#bcb0e0", tg:"#eeeafa", dk:"#c8b8f8" },
];

// `start` = first day on staff, used by the holiday-fairness tenure
// normalization (eligible-holidays denominator). Omitted/null = predates the
// seeded history window (Aug 2022) = eligible for every stored holiday.
// NOTE: the live roster loads from the blob and does NOT carry `start` —
// holiday code reads start dates from THIS constant (INIT fallback), so a
// new hire needs their start date added here.
const INIT_SURGEONS = [
  { id:"s1", name:"DJA" }, { id:"s2", name:"MCC" }, { id:"s3", name:"RPC" },
  { id:"s4", name:"KJH" }, { id:"s5", name:"REH" }, { id:"s6", name:"FAK" },
  { id:"s7", name:"ARW", start:"2023-09-01" },
];

// Holiday fairness rate: lifetime assignments ÷ holidays the surgeon was
// eligible for (stored, assigned holidays dated on/after their start date).
// ZERO ELIGIBLE — any new hire in their first year — MUST resolve to 0, not
// 0/0 = NaN: a NaN-returning comparator makes Array.sort produce ARBITRARY
// order with no error thrown (the silent-failure class this codebase keeps
// eliminating), and it would fire precisely when a new partner joins — when
// the fairness logic most needs to work. A new surgeon has taken nothing and
// should sort FIRST: rate 0 is correct, never NaN or Infinity.
function holidayRate(count, eligible) {
  if (!eligible || eligible <= 0) return 0;
  return count / eligible;
}

// Department membership — used by the calendar filter to quickly show
// only surgeons from a specific center. Name-based so it survives re-ordering.
// A surgeon can be in multiple departments.
const SURGEON_DEPTS = {
  "DJA": ["CWM", "CBH"],
  "MCC": ["CWM"],
  "RPC": ["CBH"],
  "KJH": ["CWM"],
  "REH": [],
  "FAK": ["CBH"],
  "ARW": ["CBH"],
};

// Department display labels (for dropdown)
const DEPT_LABELS = {
  "CWM": "CWM (Weight Mgmt)",
  "CBH": "CBH (Breast Health)",
};

const INIT_APPS = [
  { id:"a1", name:"MA" }, { id:"a2", name:"SJ" }, { id:"a3", name:"MS" }, { id:"a4", name:"SS" },
  { id:"a5", name:"JH" },
];

/* ═══ Verified Call Counts from Shift Distribution Spreadsheets ═══
   Regular vs backup split derived from 1st/2nd call ratios in monthly totals.
   totalDays/totalDaysB = actual call day counts from main sheets (used for pay). */

// 2025 only (1-Year). FRESH-INSTALL SEED for year1Counts — the live values
// accrete in the call_schedule_data blob (rolled forward on publish, editable
// in Setup) and override this constant on load; editing it does not change a
// live installation. Wired into the generator 2026-08-06: the app passes its
// live year1Counts as generate()'s yearCounts, feeding the 10% past-year
// priority term (previously a multi-year/2 proxy — no real recency signal).
const COUNTS_1YR = {
  s1: { dc:7, nights:49, wknd:7, off:0, dcB:1, nightsB:5, wkndB:1, offB:0, totalDays:100, totalDaysB:10 },  // DJA
  s2: { dc:6, nights:45, wknd:7, off:0, dcB:1, nightsB:6, wkndB:1, offB:0, totalDays:89,  totalDaysB:12 },  // MCC
  s3: { dc:7, nights:47, wknd:6, off:0, dcB:1, nightsB:6, wkndB:1, offB:0, totalDays:97,  totalDaysB:13 },  // RPC
  s4: { dc:6, nights:37, wknd:8, off:0, dcB:1, nightsB:6, wkndB:1, offB:0, totalDays:78,  totalDaysB:12 },  // KJH
  s5: { dc:7, nights:40, wknd:6, off:0, dcB:1, nightsB:8, wkndB:1, offB:0, totalDays:80,  totalDaysB:15 },  // REH
  s6: { dc:5, nights:45, wknd:5, off:0, dcB:2, nightsB:14, wkndB:2, offB:0, totalDays:89,  totalDaysB:27 },  // FAK
  s7: { dc:6, nights:50, wknd:6, off:0, dcB:1, nightsB:4, wkndB:0, offB:0, totalDays:99,  totalDaysB:8 },   // ARW
};

// Multi-Year totals — August 2022 through April 2026 (45 months, ~3.75 years;
// renamed from COUNTS_2YR 2026-08-06, which misled about the window).
// Extracted from Calendar Creator PDF via coordinate-based parser, verified
// against source. FRESH-INSTALL SEED for priorCounts — the live values
// accrete in the call_schedule_data blob (rolled forward on publish) and
// override this constant on load; editing it does not change a live
// installation. (Also seeded year2Counts until that legacy mirror tier was
// retired 2026-08-06; the orphaned key in stored blobs is a harmless fossil.)
// KJH is the ACTUAL raw count. An earlier version normalized him up to
// peer-mean (dc:29, nights:147, wknd:29) to neutralize a 6-week surgical
// absence; REVERTED 2026-08-06 by decision: stored history must be true —
// fairness correction belongs in the generator, not in falsified counts.
// (The revert shifts his priority by ~0.098 ≈ 11% of one shift: the multi
// number feeds both prior terms — 15% combined weight.) The matching live-
// blob fix was applied separately the same day. NOTE: s4 totalDays STILL
// CONTAINS the normalization delta — the raw day-count was never recorded;
// correct it from the pay sheets if the raw ever surfaces. totalDays is
// display-only (cumulative table); the generator never reads it.
// ARW lower due to joining September 2023 (partial tenure — intentional, not
// adjusted because the generator balances per-week load going forward).
// Generator uses burden = dc*7 + nights + wknd*3 for fairness balancing.
const COUNTS_MULTIYEAR = {
  s1: { dc:30, nights:149, wknd:32, off:0, dcB:0, nightsB:0, wkndB:0, offB:0, totalDays:394, totalDaysB:0 },  // DJA
  s2: { dc:28, nights:147, wknd:27, off:0, dcB:0, nightsB:0, wkndB:0, offB:0, totalDays:367, totalDaysB:0 },  // MCC
  s3: { dc:28, nights:147, wknd:28, off:0, dcB:0, nightsB:0, wkndB:0, offB:0, totalDays:369, totalDaysB:0 },  // RPC
  s4: { dc:27, nights:141, wknd:27, off:0, dcB:0, nightsB:0, wkndB:0, offB:0, totalDays:381, totalDaysB:0 },  // KJH (ACTUAL — totalDays still carries the old delta, see note)
  s5: { dc:29, nights:146, wknd:29, off:0, dcB:0, nightsB:0, wkndB:0, offB:0, totalDays:379, totalDaysB:0 },  // REH
  s6: { dc:29, nights:148, wknd:30, off:0, dcB:0, nightsB:0, wkndB:0, offB:0, totalDays:381, totalDaysB:0 },  // FAK
  s7: { dc:19, nights:80,  wknd:19, off:0, dcB:0, nightsB:0, wkndB:0, offB:0, totalDays:234, totalDaysB:0 },  // ARW (joined Sept 2023)
};

/* ═══ 2026–2027 Vacation & Fierce Schedule ═══
   Parsed from Calendar Creator screenshots.
   Merged on first load; edit in app to adjust dates. */
const MAY_AUG_VACATIONS = {
  "s1": [["2026-05-01","2026-05-04"],["2026-05-14","2026-05-17"]], // DJA
  "s2": [["2026-05-08","2026-05-20"],["2026-06-27","2026-07-07"],["2026-08-07","2026-08-16"],["2026-08-24","2026-08-30"]], // MCC
  "s3": [["2026-05-18","2026-05-18"],["2026-06-13","2026-06-21"],["2026-07-30","2026-08-16"],["2026-10-21","2026-10-28"],["2026-12-25","2027-01-03"]], // RPC
  "s4": [["2026-05-27","2026-05-27"],["2026-06-24","2026-06-28"],["2026-08-07","2026-08-09"]], // KJH — Aug 7 is no-call (working, not on call)
  "s5": [["2026-05-15","2026-05-17"],["2026-05-23","2026-05-25"],["2026-05-29","2026-05-31"],["2026-06-05","2026-06-07"],["2026-07-10","2026-07-12"],["2026-07-24","2026-07-26"],["2026-08-13","2026-08-13"],["2026-09-18","2026-09-20"]], // REH
  "s6": [["2026-05-07","2026-05-10"],["2026-05-22","2026-05-23"],["2026-05-27","2026-06-14"],["2026-06-27","2026-06-28"]], // FAK
  "s7": [["2026-05-01","2026-05-03"],["2026-05-21","2026-05-27"],["2026-06-05","2026-06-09"],["2026-07-03","2026-07-05"],["2026-07-14","2026-07-15"]], // ARW
  "a1": [["2026-05-01","2026-05-03"],["2026-05-21","2026-05-21"],["2026-05-29","2026-05-29"],["2026-06-16","2026-06-19"],["2026-06-22","2026-06-22"]], // MA
  "a2": [["2026-05-15","2026-05-15"],["2026-05-18","2026-05-18"],["2026-05-27","2026-05-28"],["2026-06-01","2026-06-01"],["2026-06-19","2026-06-19"],["2026-07-06","2026-07-06"],["2026-07-27","2026-08-02"],["2026-11-20","2026-11-20"]], // SJ
  "a3": [["2026-05-27","2026-05-28"],["2026-12-28","2027-01-04"]], // MS
  "a4": [["2026-05-19","2026-05-20"],["2026-06-29","2026-07-03"],["2026-07-06","2026-07-10"],["2026-07-21","2026-07-24"],["2026-07-31","2026-08-01"],["2026-08-28","2026-08-30"],["2026-09-09","2026-09-13"],["2026-09-15","2026-09-15"],["2026-11-27","2026-12-03"]], // SS
};
const MAY_AUG_FIERCE_PRIMARY = ["2026-05-25","2026-07-20","2026-09-14","2026-11-09"];
const MAY_AUG_FIERCE_BACKUP = ["2026-05-04","2026-06-22","2026-08-17","2026-10-12","2026-12-07"];

/* ═══ May–August 2026 Hand-Built Schedule ═══
   Parsed from Calendar Creator PDFs uploaded by Faraz.
   Surgeon IDs: s1=DJA, s2=MCC, s3=RPC, s4=KJH, s5=REH, s6=FAK, s7=ARW
   Format: { "YYYY-MM-DD" (Monday): { dayCall, nights:{mon,tue,wed,thu,wknd}, off, isBackup, isFierceBackup, holidayCoverage } } */
const HAND_SCHEDULE_MAY_AUG = {
  "2026-05-04": { dayCall:"s5", nights:{mon:"s7",tue:"s2",wed:"s1",thu:"s4",wknd:"s3"}, off:"s6", isBackup:false, isFierceBackup:true },
  "2026-05-11": { dayCall:"s6", nights:{mon:"s7",tue:"s1",wed:"s5",thu:"s3",wknd:"s7"}, off:"s4", isBackup:false, isFierceBackup:false },
  "2026-05-18": { dayCall:"s1", nights:{mon:"s4",tue:"s3",wed:"s6",thu:"s5",wknd:"s2"}, off:"s7", isBackup:false, isFierceBackup:false },
  // May 25: Memorial Day. DJA covers Mon 24h (holiday), MCC covers Sun eve. RPC is Service Week starting Tue.
  "2026-05-25": { dayCall:"s3", nights:{mon:null,tue:"s5",wed:"s2",thu:"s7",wknd:"s4"}, off:"s6", isBackup:true, isFierceBackup:false,
                  holidayCoverage:{
                    "2026-05-24":{surgeonId:"s2",role:"holiday_24h",hours:"7a–7a",name:"Memorial Day Eve",type:"minor"},
                    "2026-05-25":{surgeonId:"s1",role:"holiday_24h",hours:"7a–7a",name:"Memorial Day",type:"minor"}
                  }},
  "2026-06-01": { dayCall:"s2", nights:{mon:"s1",tue:"s7",wed:"s4",thu:"s3",wknd:"s1"}, off:"s5", isBackup:false, isFierceBackup:false },
  "2026-06-08": { dayCall:"s4", nights:{mon:"s5",tue:"s2",wed:"s1",thu:"s7",wknd:"s5"}, off:"s6", isBackup:false, isFierceBackup:false },
  "2026-06-15": { dayCall:"s7", nights:{mon:"s6",tue:"s2",wed:"s4",thu:"s5",wknd:"s6"}, off:"s1", isBackup:false, isFierceBackup:false },
  "2026-06-22": { dayCall:"s1", nights:{mon:"s3",tue:"s2",wed:"s6",thu:"s7",wknd:"s3"}, off:"s4", isBackup:false, isFierceBackup:true },
  "2026-06-29": { dayCall:"s5", nights:{mon:"s6",tue:"s4",wed:"s3",thu:"s1",wknd:"s6"}, off:"s7", isBackup:false, isFierceBackup:false },
  "2026-07-06": { dayCall:"s3", nights:{mon:"s7",tue:"s5",wed:"s2",thu:"s6",wknd:"s4"}, off:"s1", isBackup:false, isFierceBackup:false },
  "2026-07-13": { dayCall:"s2", nights:{mon:"s5",tue:"s6",wed:"s3",thu:"s4",wknd:"s5"}, off:"s1", isBackup:false, isFierceBackup:false },
  "2026-07-20": { dayCall:"s4", nights:{mon:"s3",tue:"s2",wed:"s6",thu:"s1",wknd:"s7"}, off:"s5", isBackup:true, isFierceBackup:false },
  "2026-07-27": { dayCall:"s6", nights:{mon:"s3",tue:"s4",wed:"s7",thu:"s5",wknd:"s2"}, off:"s1", isBackup:false, isFierceBackup:false },
  "2026-08-03": { dayCall:"s7", nights:{mon:"s1",tue:"s4",wed:"s2",thu:"s6",wknd:"s1"}, off:"s3", isBackup:false, isFierceBackup:false },
};

/* ═══ Scheduling Period Settings ═══
   SCHEDULE_PERIOD_WEEKS — informational; documents the typical period length.
     Each period spans Sunday-to-Sunday (14 weeks = 98 days). The Mondays stored
     in the `schedule` object are the Mondays within that span — so the latest
     Monday is the start of the FINAL week of the current period, and the next
     period begins one week later (latest Monday + 7 days).
   VACATION_DEADLINE_WEEKS_BEFORE — vacation requests are due this many weeks
     before the next schedule period starts. */
const SCHEDULE_PERIOD_WEEKS = 14;
const VACATION_DEADLINE_WEEKS_BEFORE = 6;

/* ═══ Coverage floor ═══
   Group rule: at least this many surgeons must be AVAILABLE (not on vacation)
   on every day of any period. The Requests tab flags a vacation request when
   approving it would drop any day in its range below this floor. */
const MIN_AVAILABLE_SURGEONS = 3;

/* ═══ 2026 Holiday Assignments (pre-set from handwritten schedule) ═══
   First surgeon = covers the actual holiday day (24h)
   Second surgeon = covers night before (and day after where applicable)
   Format: { "HolidayName": ["surgeonA_id", "surgeonB_id"] } */
const HOLIDAY_PRESETS = {
  "2026": {
    "Memorial Day":    ["s1", "s2"],  // DJA | MCC
    "July 4th":        ["s6", "s5"],  // FAK | REH
    "Labor Day":       ["s3", "s7"],  // RPC | ARW
    "Thanksgiving":    ["s2", "s3"],  // MCC | RPC
    "Christmas Day":   ["s6", "s6"],  // FAK | FAK — standing rule 2026-08-06: FAK covers BOTH Eve and Day, every year (coverage capped to those two days)
    "New Year's":      ["s5", "s1"],  // REH | DJA
  }
};



/* ═══════════════════════════════════════════════════
   SUPABASE AUTH HELPERS
   ═══════════════════════════════════════════════════ */
const AUTH_TOKEN_KEY = "dsg-auth-token";
const AUTH_REFRESH_KEY = "dsg-auth-refresh";

const auth = {
  // Get stored session — as THIS tab may use it: none while another account's
  // is stored (bindUser, review r4 branch-4).
  getSession() {
    const s = auth._storedSession();
    return s && _tokenForTab(s.access_token) ? s : null;
  },
  // The stored session itself, whoever's (the shared localStorage): only
  // refreshKeep renews it (it lands as whichever account it is), and signOut
  // asks whose it is.
  _storedSession() {
    try {
      const token = localStorage.getItem(AUTH_TOKEN_KEY);
      const refresh = localStorage.getItem(AUTH_REFRESH_KEY);
      return token ? { access_token: token, refresh_token: refresh } : null;
    } catch(e) { return null; }
  },
  // Bind this tab to its signed-in account's auth id (null: unbind — at the
  // sign-out, so the sign-in form's own requests run unbound).
  bindUser(id) { _authBoundUser = id || null; },
  boundUser() { return _authBoundUser; },

  // Store session
  _saveSession(data) {
    try {
      if (data?.access_token) {
        localStorage.setItem(AUTH_TOKEN_KEY, data.access_token);
        if (data.refresh_token) localStorage.setItem(AUTH_REFRESH_KEY, data.refresh_token);
      }
    } catch(e) { console.warn("Couldn't store session (you may be signed out on reload):", e); }
  },

  // Clear session
  _clearSession() {
    try {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(AUTH_REFRESH_KEY);
    } catch(e) { console.warn("Couldn't clear stored session:", e); }
  },

  // Sign up with email & password
  async signUp(email, password) {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) return { user: null, error: data.msg || data.error_description || data.message || "Sign up failed" };
    if (data.access_token) auth._saveSession(data);
    return { user: data.user || data, session: data, error: null };
  },

  // Sign in with email & password
  async signIn(email, password) {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) return { user: null, error: data.msg || data.error_description || data.message || "Sign in failed" };
    auth._saveSession(data);
    return { user: data.user, session: data, error: null };
  },

  // Get current user from token
  async getUser() {
    const session = auth.getSession();
    if (!session) return { user: null };
    try {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
      });
      if (res.ok) {
        const user = await res.json();
        return { user };
      }
      // Token rejected. GoTrue may answer 401 OR 403 depending on version/
      // config — attempt a refresh on ANY auth failure when we hold a refresh
      // token, not only on 401. (This project returns 403, which the old
      // 401-only check skipped, silently logging users out on every refresh.)
      if (session.refresh_token) {
        const refreshed = await auth._refresh(session.refresh_token);
        if (refreshed?.user) return refreshed;
        // The refresh got no answer, or one that refuses nothing (an outage, a
        // rate limit): _refresh KEPT the stored session — pass that on, and
        // clear nothing here either (owner 2026-10-20: a network blip must not
        // sign anyone out).
        if (refreshed?.error === "network") return { user: null, error: "network" };
      }
      // Refresh wasn't possible, or the refresh token was refused — token is dead.
      auth._clearSession();
      return { user: null };
    } catch (e) {
      // Network error (offline, transient blip). Do NOT clear the session —
      // the token may still be valid. Report no user for now; the next
      // attempt can recover without forcing a fresh login.
      return { user: null, error: "network" };
    }
  },

  // A refresh REFUSED by the auth server: its own JSON answer to a 400 / 401 /
  // 403 — GoTrue's error / error_code / msg, or its gateway's message (review
  // fix 2026-10-20) — naming something. _refresh clears the stored session on
  // it; refreshKeep says "refused" on it, and only on it (2026-10-25).
  _isRefusal(body) {
    return !!body && typeof body === "object" && ["error", "error_code", "msg", "message"].some((k) => typeof body[k] === "string" && body[k].trim() !== "");
  },

  // Refresh token. The stored sign-in is cleared ONLY when the auth server
  // refuses the refresh token itself (owner 2026-10-20, "getting signed out on
  // a network blip"): GoTrue answers 400 for a refresh token it no longer
  // honours (invalid_grant — refresh_token_not_found, refresh_token_already_used,
  // session_expired …) and 401 / 403 for a request it won't serve — each with
  // its JSON error body. Anything else refuses nothing — no answer at all (no
  // signal), a 5xx (an outage), a 429 (rate limited), any other status, a
  // 400 / 401 / 403 that isn't the auth server's JSON (an edge or firewall
  // page), or a 200 that isn't a session (a captive portal's page): the
  // stored session is KEPT and the answer is
  // { user: null, error: "network" }, which getUser passes on, so the app says
  // "No connection — you're still signed in" instead of showing the sign-in
  // card. Nothing retries on its own: getUser runs at app open and on a Face
  // ID tap, and Retry reloads. (refreshKeep — "Sign in again" — never clears.)
  async _refresh(refreshToken) {
    let res;
    try {
      res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
    } catch(e) { return { user: null, error: "network" }; }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      // A refusal is the auth server's own JSON answer (_isRefusal). The same
      // status on anything else — an edge or firewall HTML page, an empty
      // body, a body that never arrived — refuses nothing: kept, as above.
      let body = null;
      try { body = await res.json(); } catch(e) { body = null; }
      const refused = auth._isRefusal(body);
      if (!refused) return { user: null, error: "network" };
      auth._clearSession(); return { user: null };
    }
    if (!res.ok) return { user: null, error: "network" };
    let data = null;
    try { data = await res.json(); } catch(e) { data = null; }
    if (!data || !data.access_token) return { user: null, error: "network" };
    auth._saveSession(data);
    return { user: data.user, session: data };
  },

  // Refresh that KEEPS the stored session on failure (sync v2 "Sign in
  // again", A7(2)). The same refresh call as _refresh, but a refused answer or
  // a network error never clears the stored session: the app keeps the
  // user's unsaved work on screen and offers a password sign-in instead.
  // Returns { ok: true, user, session } or
  // { ok: false, error: "no-session" | "refused" | "network" }. "refused" is
  // what _refresh clears on — the auth server's own JSON on a 400 / 401 / 403;
  // anything else that didn't renew it (no answer, a 5xx, a 429, an edge page,
  // a 200 that isn't a session) is "network" (2026-10-25: a 5xx read as
  // refused, so the password sheet opened without its "Couldn't reach the
  // server" line).
  async refreshKeep() {
    // The STORED session, whoever's: renewed, it lands as its own account —
    // another tab's sign-in (review r4 branch-4) lands as "another account",
    // and the app's session boundary runs.
    const session = auth._storedSession();
    if (!session || !session.refresh_token) return { ok: false, error: "no-session" };
    let res;
    try {
      res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: session.refresh_token }),
      });
    } catch(e) { return { ok: false, error: "network" }; }
    if ([400, 401, 403].includes(res.status)) {
      const body = await res.json().catch(() => null);
      const refused = auth._isRefusal(body);
      return { ok: false, error: refused ? "refused" : "network" };
    }
    if (!res.ok) return { ok: false, error: "network" };
    const data = await res.json().catch(() => null);
    if (!data || !data.access_token) return { ok: false, error: "network" };
    auth._saveSession(data);
    return { ok: true, user: data.user || null, session: data };
  },

  // Sign out. Only THIS tab's session (review r4 branch-4): another account's
  // stored session (another tab signed in as it) is neither logged out on the
  // server — that would be a request as that account — nor cleared here.
  async signOut() {
    const stored = auth._storedSession(), session = auth.getSession();
    if (session?.access_token) {
      try {
        await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
          method: "POST",
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
        });
      } catch(e) { console.warn("Server-side logout failed (session cleared locally anyway):", e); }
    }
    if (!stored || session) auth._clearSession();
  },

  // Send password reset email
  // The redirect URL is HARDCODED (not built from window.location) because:
  //   1. PWA shortcuts and bookmarks may point to inconsistent paths
  //   2. Some browsers/webviews strip the path segment under redirect
  //   3. Hardcoding ensures reset links always land at the hosted app regardless
  // The hosted app's useEffect detects #type=recovery in the URL hash and
  // switches into "newpassword" mode automatically.
  // NOTE: This URL must ALSO appear in the Supabase dashboard's "Redirect URLs"
  // allow-list (Authentication → URL Configuration). If the allow-list entry
  // doesn't match exactly (including trailing slash), Supabase silently strips
  // redirect_to and falls back to the Site URL default.
  async resetPassword(email) {
    const redirectUrl = "https://fkhan628.github.io/Call-Schedule-App/";
    const url = `${SUPABASE_URL}/auth/v1/recover?redirect_to=${encodeURIComponent(redirectUrl)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        redirect_to: redirectUrl,
        gotrue_meta_security: { captcha_token: "" }
      }),
    });
    if (!res.ok) {
      const data = await res.json();
      return { error: data.msg || data.error_description || data.message || "Reset failed" };
    }
    return { error: null };
  },

  // Update password (after clicking reset link — user has a valid session)
  async updatePassword(newPassword) {
    const session = auth.getSession();
    if (!session?.access_token) return { error: "No active session" };
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      method: "PUT",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ password: newPassword }),
    });
    if (!res.ok) {
      const data = await res.json();
      return { error: data.msg || data.error_description || data.message || "Update failed" };
    }
    return { error: null };
  },

  // Get auth headers for DB queries (user-level RLS)
  getAuthHeaders() {
    const session = auth.getSession();
    if (!session) return dbHeaders;
    return { ...dbHeaders, Authorization: `Bearer ${session.access_token}` };
  },
};

// DB helper that uses auth token for user_profiles table
const dbAuth = {
  async getProfile(userId) {
    const hdrs = auth.getAuthHeaders();
    const res = await fetch(`${SUPABASE_URL}/rest/v1/user_profiles?id=eq.${userId}&select=*`, { headers: hdrs });
    if (!res.ok) return null;
    const rows = await res.json();
    return rows?.[0] || null;
  },
  async upsertProfile(profile) {
    const hdrs = auth.getAuthHeaders();
    const res = await fetch(`${SUPABASE_URL}/rest/v1/user_profiles`, {
      method: "POST",
      headers: { ...hdrs, Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify(profile),
    });
    if (!res.ok) return { error: await res.text() };
    const data = await res.json();
    return { data: data?.[0] || data, error: null };
  },
  // Write only `fields` of one profile (review D42, 2026-12-05): the APP-access switch upserted the whole row as the
  // list loaded it, so a role or name changed since was put back. A write that matched no row (RLS: 200 + []) is an
  // error, never a success. { data, error }.
  async patchProfile(id, fields) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/user_profiles?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { ...dbAuthHeaders(), Prefer: "return=representation" }, // this tab's own account (tab binding), as every mutation
      body: JSON.stringify(fields),
    });
    if (!res.ok) return { error: await res.text().catch(() => "") || `HTTP ${res.status}` };
    const rows = await res.json().catch(() => []);
    if (!Array.isArray(rows) || rows.length !== 1) return { error: "no profile was updated (permission, or the account is gone)" };
    return { data: rows[0], error: null };
  },
  async getAllProfiles() {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/user_profiles?select=*`, { headers: dbAuthHeaders() });
    if (!res.ok) return [];
    return await res.json();
  },
};

/* ═══════════════════════════════════════════════════
   BIOMETRIC AUTH (WebAuthn / Face ID / Touch ID)
   ═══════════════════════════════════════════════════ */
const BIOMETRIC_CRED_KEY = "dsg-biometric-cred";
const BIOMETRIC_USER_KEY = "dsg-biometric-user";

const biometric = {
  // Check if WebAuthn platform authenticator is available (Face ID, Touch ID, fingerprint)
  // Returns { available: bool, reason: string } for diagnostics.
  async isAvailable() {
    try {
      if (!window.PublicKeyCredential) {
        return { available: false, reason: "WebAuthn API not present (PublicKeyCredential is undefined). Likely a non-Safari browser or an in-app webview." };
      }
      if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== "function") {
        return { available: false, reason: "isUserVerifyingPlatformAuthenticatorAvailable is not a function on this browser." };
      }
      const result = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      if (result) {
        return { available: true, reason: "Platform authenticator detected." };
      }
      return { available: false, reason: "API returned false: no platform authenticator (Face ID / Touch ID) reported as available. On fresh PWA installs this sometimes resolves after a device restart, or by enrolling directly via the Try Anyway button below." };
    } catch(e) {
      return { available: false, reason: `API threw: ${e.name || "Error"} — ${e.message || "(no message)"}` };
    }
  },

  // Check if biometric is already enrolled
  isEnrolled() {
    try { return !!localStorage.getItem(BIOMETRIC_CRED_KEY); } catch(e) { return false; }
  },

  // Get stored user email for biometric
  getStoredUser() {
    try { return localStorage.getItem(BIOMETRIC_USER_KEY) || null; } catch(e) { return null; }
  },

  // Register biometric credential (call after successful email/password login)
  async enroll(userId, userEmail) {
    try {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userIdBytes = new TextEncoder().encode(userId.slice(0, 32));

      const credential = await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: "DSG Call Schedule", id: window.location.hostname },
          user: { id: userIdBytes, name: userEmail, displayName: userEmail.split("@")[0] },
          pubKeyCredParams: [
            { alg: -7, type: "public-key" },   // ES256
            { alg: -257, type: "public-key" },  // RS256
          ],
          authenticatorSelection: {
            authenticatorAttachment: "platform",  // built-in biometric only
            userVerification: "required",         // require Face ID / Touch ID
            residentKey: "preferred",
          },
          timeout: 60000,
        }
      });

      if (credential) {
        // Store credential ID for future authentication
        const credIdArray = Array.from(new Uint8Array(credential.rawId));
        localStorage.setItem(BIOMETRIC_CRED_KEY, JSON.stringify(credIdArray));
        localStorage.setItem(BIOMETRIC_USER_KEY, userEmail);
        return { success: true };
      }
      return { success: false, error: "No credential created" };
    } catch(e) {
      return { success: false, error: e.name === "NotAllowedError" ? "Biometric enrollment was cancelled" : e.message };
    }
  },

  // Authenticate with biometric (call on app open)
  async authenticate() {
    try {
      const credIdJson = localStorage.getItem(BIOMETRIC_CRED_KEY);
      if (!credIdJson) return { success: false, error: "No biometric enrolled" };

      const credIdArray = JSON.parse(credIdJson);
      const credId = new Uint8Array(credIdArray).buffer;
      const challenge = crypto.getRandomValues(new Uint8Array(32));

      const assertion = await navigator.credentials.get({
        publicKey: {
          challenge,
          allowCredentials: [{ id: credId, type: "public-key", transports: ["internal"] }],
          userVerification: "required",
          timeout: 60000,
        }
      });

      return assertion ? { success: true } : { success: false, error: "Authentication failed" };
    } catch(e) {
      return { success: false, error: e.name === "NotAllowedError" ? "Biometric authentication was cancelled" : e.message };
    }
  },

  // Remove biometric enrollment
  unenroll() {
    try {
      localStorage.removeItem(BIOMETRIC_CRED_KEY);
      localStorage.removeItem(BIOMETRIC_USER_KEY);
    } catch(e) { console.warn("Couldn't remove biometric enrollment keys:", e); }
  },
};
