# Call-Schedule-App — Project Context for Claude Code

*Rewritten 2026-07-02. Supersedes the earlier CLAUDE.md (which had an identity-model
error, listed six edge functions instead of seven, and predated the backup/restore
system). The old architecture deep-dive (CALL-SCHEDULE-APP-REFERENCE) was retired
2026-08-08 after a fact-ownership census — its only unowned content, the generator
pipeline/rules narrative, now lives at the top of `generator.js`; the archived
file is in the private repo's docs/ git history. Task queue + state docs
(SESSION-HANDOFF-STATE, PROTECTIONS, FACT-OWNERSHIP): canonical in the PRIVATE
repo `Call-Schedule-App-server/docs/` since 2026-08-08 — edit there, commit, sync
out; OneDrive copies are working copies. Edge-function versions/state: the
private repo's README version table.*

On-call schedule generator (React PWA) for a 7-surgeon general surgery group (DSG).
Frontend on GitHub Pages, backend on Supabase (project ref `xqongyahdnkozqunpwmu`).
Repo (public): `github.com/fkhan628/Call-Schedule-App`. Live:
`https://fkhan628.github.io/Call-Schedule-App/`. Faraz (FAK) is the scheduler,
admin, sole developer, and the user you're working with. 7 live users.

## Identity model — get this right

Roster entries are `{ id, name }`: ids are `s1`–`s7` (surgeons) / `a1`–`a5` (APPs);
the 3-letter code (DJA, MCC, RPC, KJH, REH, FAK, ARW) is the **`name`**. The
**schedule stores ids**, not codes. FAK = `s6`. The calendar-sync `?surgeon=<CODE>`
param matches the code against `name` (or id). A surgeon's entry may also carry
`end` (P1, 2026-12): their last call day — see Data layer.

## Working locations — three, don't mix them up

1. **Git clone: `C:\Users\faraz\projects\Call-Schedule-App`** — the ONLY place to
   edit repo files. Git identity is configured repo-locally.
2. **OneDrive folder: `...\Life\Faraz\Genesis\Schedules\Call Schedule App`** —
   read-only mirror + non-repo material (Backups\, edge-functions\, xlsx/PDFs).
   After every push: `git pull` the clone (CI commits back), then run
   `sync-from-repo.ps1` (in the OneDrive folder) to refresh the mirror. Never
   edit app files there.
3. **Edge functions** — live in Supabase, NOT in the repo. Local backup copies +
   version table: OneDrive folder `edge-functions\` (see its README). A git push
   does NOT deploy functions.

## Deploy path 1 — repo (the PWA)

- Edit **only** `index-source.html` (one big `<script type="text/babel">` JSX
  block) and the plain-JS modules (`config.js`, `generator.js`, `helpers.js`,
  `app-styles.js`, `silvis-feed.js`).
- **NEVER hand-edit `index.html` or `APP_VERSION`** — CI transpiles and bumps on
  push to main, commits back with `[skip ci]`, Pages redeploys.
- Before ANY push: `node build.js` locally; all gates must pass (one babel block,
  classic React runtime, zero injected imports, no jsx-runtime artifacts, the
  CSP marker filled). It writes `index.html` locally as a byproduct — `git
  restore index.html` before committing (CI owns it).
- The page carries a Content-Security-Policy that `build.js` writes (inline
  scripts by sha256; hosts in its `CSP_HOSTS`). A new external script, style,
  font or connection host goes there first, then onto a local serve — the
  browser refuses anything not named. Scripts and workers come from the app's
  own folder (`https://fkhan628.github.io/Call-Schedule-App/`, not the whole
  origin) plus OneSignal's root worker, so a local serve needs
  `CSP_LOCAL=1 node build.js` (writes `'self'`; never commit that build).
  React is vendored in `vendor/` (pinned by SRI): a new version is a new file
  name and new hashes. So is SheetJS since 2026-12-06 (`vendor/xlsx-0.20.3.mjs`,
  the Excel import's `import()`; its sha384 is in `vendor/README.md` and pinned by
  sync-guards XG1): OneSignal is the only third-party script host left.
- Branch + PR for anything touching destructive paths, sync/state, or many call
  sites; trivial/cosmetic changes may go straight to main. **A push to main is a
  live deploy to 7 users.**
- CI on push to main runs `node test/ci.test.js`, `node test/generator-regression.js`,
  `node test/sync-guards.js` and `node test/cross-app.test.js`, bumps and transpiles,
  then the RENDER CHECK (`scripts/render-check.mjs`, C1 2026-12-06): the page it
  just built, at its real URL under its production CSP in headless Chromium,
  every request answered from the checkout and from fixtures (nothing reaches a
  live host). A page error, a CSP violation, the ErrorBoundary or no "On call now"
  line naming a fixture code fails the run, and nothing is pushed; its
  `--self-test` plants each of those and must see each caught. The write token
  lives only in build.yml's last step ("Push the build"); `test/ci.test.js` pins
  the steps. `.github/workflows/test.yml` runs the same suites, the build and the
  render check on every push and PR. Locally: `node build.js && node
  scripts/render-check.mjs` (it refuses a CSP_LOCAL build). It renders the public
  view only, so after any client merge still load the live app and confirm the
  root renders without the error boundary (the 2026.09.24a TDZ crash class — a
  hook deps array naming a const declared later; sync-guards §P pins declaration
  order). Before merging a client change, serve the local build and load it once
  (`?public=1` needs no sign-in).

## Deploy path 2 — edge functions (7 of them)

`calendar-sync`, `daily-reminder`, `send-notification`, `send-push`,
`office-notifications`, `vacation-deadline-reminder`, `silvis-feed`
(2026-09-24: mirrors FAK's Silvis trauma-call days into `silvis_feed`;
POST-only, user-JWT gated, 15-min freshness gate, `x-force-refresh: 1`
forces; fail-LOUD — any Silvis fetch failure leaves the cache untouched).
(`ai-scan` was decommissioned 2026-07-03 — unused schedule-scanner
proxy; function deleted, `ANTHROPIC_API_KEY` unset, client removed in PR #7.)

- Supabase CLI is installed (scoop) and logged in; its linked workdir is
  `C:\Users\faraz` (NOT the project). Deploy:
  copy the file to `C:\Users\faraz\supabase\functions\<slug>\index.ts`, then
  `supabase functions deploy <slug> --project-ref xqongyahdnkozqunpwmu --no-verify-jwt`.
- `--no-verify-jwt` preserves each function's gateway state (all are
  verify_jwt=false except `send-push`, which is true — keep it that way).
- **calendar-sync gotcha:** a DASHBOARD deploy re-enables "Verify JWT" and breaks
  calendar subscriptions (clients send no auth header) — re-toggle OFF and verify
  with an unauthenticated GET → expect 200 + `BEGIN:VCALENDAR`.
- Convention: before overwriting a deployed function, back up its current source
  to `edge-functions\deployed-backup-<date>\`; after deploying, re-download,
  byte-diff against the local file, and update `edge-functions\README.md`.
- Verification caution: invoking `daily-reminder` / `office-notifications` /
  `vacation-deadline-reminder` can send REAL pushes/emails. Check first whether
  an invoke is side-effect-free (e.g. daily-reminder sends nothing when nobody's
  reminder hour matches the current Central hour).

## Data layer — key facts

- **Schedule → `schedule_weeks`** (one row per week: `week_monday`, `data`,
  `version` with compare-and-swap). The blob's `data.schedule` is RETIRED (the
  blob no longer has the key). Since 2026-12-15 (Astra review A11, A10, A17, on
  Faraz's go) calendar-sync, office-notifications and vacation-deadline-reminder
  read `schedule_weeks` only and fail closed (calendar-sync answers 503, never
  an empty feed); daily-reminder still falls back to the blob. Change those
  reads only on a report-first step.
- **Trade acceptance → `rpc/accept_shift_trade`** (A1, 2026-12-15): both legs,
  every cascade and the request's status in ONE database transaction. The
  function re-derives the legs, cascades and `off` and refuses (PT409)
  unless the client's weeks match exactly; the SQL lives in the private
  repo's `sql/`. The client confirms the decision and every week before any
  success, Undo or notice, and never falls back to the old two-step path.
  Its cascade rules mirror `detectCascadeChanges`: change one, change both.
- **Roster/config → `call_schedule_data`** row `id="main"` (blob). Vacations/no-call
  → `time_off` table (normalized, the generator's source). APP shifts →
  `app_shifts_data`.
- **A roster end (P1, 2026-12):** a surgeon's entry in the blob's `surgeons` may
  carry `end`, "YYYY-MM-DD" — the LAST day they take call (the overnight that
  starts on it is theirs). Setup → Surgeons writes it (a real day only, audited).
  generator.js ("ROSTER END") makes every later day a no-call day — in `vac` only,
  never vacationsOnly — and, when an end falls before a period's last day,
  measures that period's evenness off each one's share (days on the roster ÷
  everyone's). Generic and dated: no code or name in it. No end before a period's
  last day = byte-identical to before (generator-regression `rosterEnd`, the old/new
  seeded comparison in the PR). Generate refuses an end that isn't a day, or a
  stale generator.js that can't read one (sync-guards LC). Warnings, the holiday
  planner and the swap suggestions honour it. Silvis's east-forecast gets it
  through `generate()` whenever the roster it passes carries the field (an
  additive field on the cross-app contract).
- **Silvis cache → `silvis_feed`** (day, primary_code, backup_code,
  cover_code, cover_start, cover_end, fetched_at — the three cover
  columns since 2026-12-05: Silvis's DAY COVER, which blocks FAK only
  for the Davenport hours it overlaps, owner's rule; never folded into
  the availability map, the generator gets `coverBlocked` pairs instead):
  a COPY of the Silvis project's public `schedule_days`,
  anon-readable BY POLICY (one SELECT policy, no write policy), written ONLY
  by the `silvis-feed` function (service role). The client (`silvis-feed.js`)
  reads it with the anon key and REFUSES to adopt a 200+[] read (the
  RLS-denied shape) — a zero-row read keeps the cache and flags the rule as
  blind. Rule flag `silvisRule {enabled, code}` lives in the blob (adopted on
  load, poll and restore); FAK is resolved by roster CODE, never id.
- Two client auth paths in `config.js`: `dbHeaders` (anon) vs `dbAuthHeaders()`
  (user JWT when logged in). Mutations must use `dbAuthHeaders()`.
- **RLS:** RLS-blocked reads return `[]` with HTTP 200 — **silent**. Reads
  must distinguish failure from empty; mutations must use `dbAuthHeaders()`.
  **The service-role key is server-side only — never in client code or a
  URL.** RLS changes apply to the live DB instantly (no deploy gate) —
  always report-first with blast radius. The per-table anon-readability map
  lives in the PRIVATE docs (`FACT-OWNERSHIP.md`).
- **Cross-app contract (2026-12-06):** the Silvis app reads this app's
  `schedule_weeks`, the blob's `surgeons` (`{id, name}`, name = the code),
  `backupMondays` and `fierceBackup`, and `time_off` vacation rows; its
  hand-run `east-forecast` script reads more of the blob and loads `helpers.js`,
  `config.js` and `generator.js` to call `generate()`.
  `node test/cross-app.test.js` pins what this app gives it: run it before
  changing any of those shapes or names, and agree a change with the Silvis side
  first. This client never calls Silvis (the server's `silvis-feed` is the one
  reader).
- Data-loss safeguards (two historical wipe incidents): `payloadLooksWiped`,
  `intentionalScheduleWipeRef` (one-shot wipe authorization), snapshots to
  `call_schedule_snapshots` (before destructive actions + once per session if
  newest >6h, capture-failure BLOCKS the destructive action), scheduler/admin
  restore UI in Settings. Preserve all of it.

## Known quirks (documented, don't "discover" them again)

- Three DIFFERENT weighting schemes exist on purpose: generator fairness tiebreak
  (SW×6 / wknd×2 / night×1), historical burden (dc*7 + nights + wknd*3), billing
  (Stats → Billing, `weekBillingUnits` in helpers.js, owner rule 2026-12-04):
  12-hour units BY SHIFT, each shift whole in the month of the date it starts —
  service Mon–Fri 1 a day + the service Saturday 2 (SW=7), night=1, weekend =
  its Friday night 1 + its Sunday 2 (wknd=3); a covered date, holiday or
  "swap", = 2 to the coverer in place of the shifts that start that date; an
  override holds the service shift that starts its date (both Saturday units),
  in a week with no service surgeon too; a Sunday handoff splits the Sunday by
  hours; backup weeks are excluded; what the rule leaves out, every handoff and
  any week that is not 14 are listed under their month (`weekBillingNotes`; a
  member sees only the notes naming them, and a note names another surgeon's
  units only where the calendar shows that surgeon — an entry naming nobody
  tells each holder alone).
  They are not meant to match. The personal totals card (`callTotalsFor`)
  counts its DSG lines with `weekBillingUnits` too (owner, 2026-12-04: "same
  rule as Billing"). (`weekBillingCredits`, the by-DATE rule both used before —
  a day and a night per calendar date, Sat and Sun included — is kept,
  unchanged, only for an old cached index.html, whose Billing block calls it.
  The Silvis app's card carries the by-shift counter VERBATIM, ported from
  686ffe9 on 2026-12-05 (weekBillingUnits, weekBillingDetail, callTotalPeriods,
  callTotalsFor, handoffOn, weekHolders; XA11 in `test/cross-app.test.js` pins
  them, so a change to one is a re-port agreed with Silvis first). Never route
  Billing or the card back through `weekBillingCredits`: it credits a
  month-end weekend, a Saturday holiday, a Saturday override and a Sunday
  handoff to the wrong surgeon.)
- Failures surface to the user since N2 (2026-07, PR #4). The catches still
  without a toast are commented on purpose (focus, storage, logging). Every
  error toast is also kept, in memory only, in Recent errors (2a, 2026-12-06 —
  the Silvis app's): the header's "N errors" opens the last 10, newest first,
  each with Copy; the account leaving the tab (a sign-out, another account)
  empties it (sync-guards RE). A crash (the ErrorBoundary, or an uncaught
  error from the app's own folder) also sends its first line — secrets,
  e-mails, phone numbers and digits cut, at most 200 characters
  (`crashLine`) — to the person's own `client_versions` row (2b), once per
  load, never as a toast; the scheduler's Client versions card shows it, as
  text (sync-guards EL).
- The app keeps an offline copy (2026-12-06, item 1 of the improvement round):
  the last good read of what the calendar shows sits in localStorage
  (`dsg-offline:public` / `dsg-offline:u:<auth id>`, dropped when that account
  leaves). When the app opens and the database gives no answer (none within
  12 s, or only 5xx, or the schedule's own read got none — the engine's
  `load()` says `thrown`; never a 4xx or the RLS `200 + []`), the page shows the
  copy in the public view with "Offline — showing the schedule as of …",
  refuses every request to the database (`DSG_NET.snapshot`), and its probe
  (every 30 s, backing off to 60 / 120 s per reload) reloads only for an answer
  inside 5 s (`DSG_WATCH.FAST_MS`, half the engine's 10-s `T.read`: a slower
  link can't read the schedule anyway). In page, two silent poll windows (or
  one and a failed probe) show the same line and pause new edits; it clears
  with no reload. The copy is only ever shown — never feed it to the sync
  engine or write from it (sync-guards OF, sync-engine-se SE-OF1).
- The app refuses to run inside a frame (2026-12-06, the clickjacking guard):
  the head's version script sets `DSG_FRAMED` and hides the page, the mount is
  skipped, and at DOMContentLoaded the body becomes one notice with an "Open it
  in its own tab" link (text nodes only; the Silvis app shows the same one) —
  sync-guards FG. An embed (a Teams tab, an intranet iframe) shows only that
  notice, by design — open the app directly.

## Session ground rules (non-negotiable)

- ONE task at a time; stop and wait for go-ahead between tasks. For tasks marked
  **report-first**, report findings and WAIT for approval before editing.
- Show every edit and every command before running it. No auto-accept.
- Verify by OBSERVING behavior (a passing test, a real email, a green CI run,
  a byte-diff), never by assuming success — silent failures are this app's
  signature bug class.
- Don't redo completed work — see REMAINING-WORK.md "✅ Done".
- CLAUDE.md is TRACKED in this (public) repo since 2026-08-08 — it stays at
  the path Claude Code reads it from, and stays limited to conventions and
  build rules. Anything security-posture or operational belongs in the
  PRIVATE repo's `docs\` (SESSION-HANDOFF-STATE, PROTECTIONS,
  FACT-OWNERSHIP, the tracker) — their single canonical home — with CLAUDE.md
  pointing at it, never carrying it.
