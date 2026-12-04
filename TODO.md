# SongStack — TODO

## Native app (iPad-first companion — React Native + Expo)

**Full detail, decisions and gotchas live in `claude/native-vs-app-shell.md` — read that first.**
This is just the high-level tracker.

Decision log (supersedes the old Capacitor plan):
- Route: **React Native + Expo companion app** — NOT Capacitor, NOT a web-app rewrite. The
  Capacitor/WebView shell was rejected (would feel "webby"; reliable offline + native PDF/Pencil
  annotation are the whole point). Reuses the existing backend/API/auth/data model (Clerk bearer
  token + `x-church-id` header); no backend changes needed.
- Scope: a focused **set viewer + annotation tool** for iPad, reading the live DB. Management stays
  in the web app. NOT a replica of the web app.
- Why native over PWA: App Store install + dependable offline for no-signal rooms.
- Repo: **github.com/ninefootone/song-stack-app** (private). Local folder: `~/songstack-spike`.

Done:
- [x] Apple Developer Program — enrolled as ORG (ninefootone creative limited).
- [x] EAS development build running on a registered iPad (Expo SDK 57).
- [x] Data layer — sign-in, browse churches/plans, drill to song files, live from the DB.
- [x] ChordPro viewer (transpose / capo / paginated).
- [x] In-app PDF viewer (react-native-pdf; single-page + tap-zone paging — rough, see doc).
- [x] Native Google sign-in (Clerk `useSSO`).
- [x] Plan lists show date + time + title, sorted and deduped.

Next:
- [x] **PDF annotation** — DONE: rasterised page image + one Skia canvas (`PdfView.tsx`), personal ink
      saved locally, plus a church-wide **shared** layer (admins / `can_annotate_plans`) synced via
      `/api/annotations` and polled every 15s while a PDF is open. See project doc `shared-annotations.md`.
- [ ] Offline caching — download PDF/ChordPro bytes + plan/song metadata locally (1h signed URLs
      are useless offline).
- [x] Annotation persistence — DONE (local personal markings + server-stored shared markings; no PDF round-trip).
- [ ] Bluetooth foot-controller page turns.
- [ ] **iPad 1.2.0 — metronome ("Click") + arrow keys / pedal modes + Mac** — TestFlight build 9 live 2026-11-24 (tag
      `ipad-1.2-tf3`). **2026-11-25 (on `main`): tester feedback round** — Quavers → Subdivisions, gear → Click settings,
      subdivisions per song, "Dotted ♩ per minute" label + "Music says ♪ =" helper, help text; plus NATIVE fixes (dots line
      up with the accent after a time-signature change; dots squeeze to fit). **TestFlight BUILD 10 live 2026-11-25 (tag
      `ipad-1.2-tf4`), tested iPad + Mac. 1.2.0 SUBMITTED for review 2026-11-25 (build 11, tag `ipad-1.2.0`, manual
      release — Jon presses Release after tester feedback).** 1.2 fixes: branch off `ipad-1.2.0` (`main` is 1.3.0 now). Full detail: project doc `metronome.md`. Updates for 1.1 users come from tag `ipad-1.1`.
- [ ] **iPad 1.3 (`main` = 1.3.0 since 2026-11-25) — plan agreed, start from project doc `ipad-1-3-plan.md`:** click
      sounds + "Same as the beat" ✅; remote click (iPad → Mac) ✅ built; personal markings sync ✅ 2026-11-27; Mac polish ✅ 2026-11-27 (max width, text size, type the tempo on a keyboard) → TestFlight tf2 = build 13 (Team; Musicians once tf1 passes beta review); Mac availability ON at submission;
      iPhone — plan AGREED 2026-11-27 (project doc `iphone-plan.md`), builds as 1.4 after 1.3 is submitted.
- [x] **Personal markings stored per account on the device** (`annotations/u_<userId>/`) — DONE 2026-11-23 on `main`,
      staging OTA to TestFlight build 8 (tested: existing markings moved, account switch keeps them separate). Fixes a
      shared-iPad leak (the next account saw the previous person's ink). Reaches App Store users with 1.2 (NOT ported to
      1.1). Project doc `personal-markings-2026-11.md`.
- [x] **Personal markings sync to the account** (iPad + Mac) — DONE 2026-11-27 (iPad 1.3 step 3): table
      `personal_annotations` + `/api/personal-annotations` (live), app `personalSync.ts` (JS, staging OTA to TestFlight;
      reaches App Store users with 1.3). Guests not synced. Privacy policy + help updated. Project doc
      `personal-markings-2026-11.md`.
- [ ] **Later: remote click** (iPad controls the click on a Mac near the desk). Spike PASSED 2026-11-23 (branch
      `spike-remote-click`, not merged). Results + checklist: project doc `remote-click-spike.md`. ~3 sessions.
- [x] **DONE 2026-11-27 (iPad 1.3, see `ipad-1-3-plan.md` — built as a module flag + event, not a view prop): type the metronome tempo with a hardware keyboard**
      (Mac / iPad keyboard). Plan: `SongstackKeys` `ArrowKeysView` gets a `digits` prop — while the Click sheet's keypad
      is open it also handles 0–9, Delete, Return (= Done), Esc (= Cancel) and emits `onKey`; SetPlayer passes "typing"
      down to the viewers. Arrows/pedal keep working. Native → needs a build (not an OTA). ~½ hour.
- [ ] **Before April 2027: build the iPad app with Xcode 27** (Apple warning ITMS-90725 on build 8 — EAS's default image
      for SDK 57 is Xcode 26). Plan: upgrade to Expo SDK 58 early 2027 (Xcode 27 default; remove the
      `expo-build-properties` `enableSceneSupport` key then), Preview test, new build.
- [ ] Android build (same codebase) — later.
- [ ] Store assets, TestFlight, submit & review.
- [x] **iPad app: plans don't refresh after web edits (found 2026-10-01).** DONE 2026-11-04: pull to refresh (list + inside a plan) and "Changed · Update" for downloaded plans — see project doc `ipad-multichurch-and-changed-download-2026-11.md`. Original notes: (1) The Plans list (`HomeScreen.tsx`, effect keyed on `reloadKey` only) is fetched ONCE at mount — a title/date change or new plan made on the website only shows after quitting and relaunching the app. Fix: pull-to-refresh (`RefreshControl`) + re-run the load on `AppState` → active and when returning to the Plans tab. (2) A downloaded plan (✓ Offline) opens from the manifest snapshot with no network check (`openPlan`, by design) so web changes to its SONGS/ORDER never appear until remove + re-download, and — unlike custom sets — nothing says it's stale. Risk: leader swaps a song Saturday night, band plays Friday's download. Fix: when online, compare the server plan (`/plans/:id` item ids/order/key overrides) to the snapshot and show "Changed since download · Update" on the row and in plan detail. JS-only → ship by OTA AFTER App Store approval (reviewers' devices pull the production channel). Test on Dev first.

## Next up after plan templates — fixes + codebase review (agreed 2026-10-02)

**Phase 1 (known fixes) ALL DONE 2026-10-02** — song_id check, musicians routes locked down, PATCH routes off `can_edit_any_plan`, DuplicatePlanModal restyle, unused state removed, live `plans.status` default verified ('published'), stale schema retired (`db/history/migrate.js`), Plans → Templates page for plan editors. Detail: project doc `codebase-review.md`.

**Phase 2 — codebase review: backend routes DONE 2026-10-03. Phase 3 (auth/index/utils/pool + all Low items) DONE 2026-10-03.** Every route file read; 3 Critical, 4 High and ~16 Medium fixed, all 8 product decisions made with Jon. Full list, decisions and the commit for each: project doc `codebase-review.md`. New Railway env vars set: `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_ANNUAL`, `BREVO_DOI_TEMPLATE_ID` (see `backend/.env.example`).
- [x] Test superadmin church delete with a throwaway church (commit ba2dad3) — Jon tested 2026-10-03, worked.
- [x] Review `middleware/auth.js`, `index.js` (CORS/helmet/body limits), `utils/*`, `db/pool.js` — DONE 2026-10-03; findings in `codebase-review.md` (Phase 3).
  - [x] Fix: `await pool.connect()` outside `try` in 6 handlers (DB outage → hung request / crash) — DONE 2026-10-03 (the other 5 + accountDeletion were already inside a try).
  - [x] Fix: Brevo calls in `utils/email.js` have no timeout — DONE 2026-10-03 (15s), plus reCAPTCHA check in `feedback.js` (timeout; a non-JSON Google reply no longer crashes the process).
  - [x] Unknown `/api` paths → JSON 404; error handler checks `res.headersSent` — DONE 2026-10-03.
- [x] Sentry 2026-10-03 "AxiosError 404" on Delete plan: one delete fired two DELETEs (second → 404). `ConfirmModal` now runs its action once (button disabled while running and after success; re-enabled on error). Plan delete shows an error instead of failing silently — DONE 2026-10-04.
- [x] Frontend pass (2026-10-04) — DONE apart from the optional items below. Re-run `python3 frontend/scripts/css-audit.py` after CSS work.
  - [x] Undefined CSS classes + undefined colour tokens (error text wasn't red; legal-page links indigo) — DONE 2026-10-04.
  - [x] `.btn:disabled` style (faded + not-allowed cursor, no hover change) — Jon approved, DONE 2026-10-04.
  - [x] Inline styles reviewed 2026-10-04: 165 (123 static). Decision: NOT migrating wholesale (cosmetic risk, no user benefit). Fixed only hard-coded colours that bypassed tokens: new `.btn-danger` (ConfirmModal danger + Settings warning), song-file edit error uses `.text-danger`. Left on purpose: the two Set viewers (dark chrome) and `DeleteAccountSection` (matches Clerk's account page).
  - [x] Delete buttons standardised 2026-10-04: two deliberate tiers — the button that OPENS a delete is `btn btn-secondary btn-danger-text` (red text, quiet), the CONFIRM inside the box is `btn btn-danger` (solid red). Team "Remove member" and dashboard playlist "Delete" brought into line.
  - [x] Dashboard playlist delete uses `ConfirmModal` instead of the browser's `confirm()` popup — DONE 2026-10-04.
  - [x] Song "Revert to original" and Settings "Regenerate invite code" now use `ConfirmModal` — DONE 2026-10-04. No browser `confirm()` left outside superadmin `/admin`.
  - [ ] Later, only if touched: `SetViewer.tsx` and `PublicSetViewer.tsx` duplicate ~15 inline-styled chrome elements — share one component/CSS when either next changes.
  - [ ] Later, only if touched: `SetViewer.tsx` and `PublicSetViewer.tsx` still have their own ChordPro render pipeline — switch them to `renderChordPro` in `frontend/src/lib/chordproRender.ts` (ChordPro editor + viewer already use it; see project doc `chordpro-editor.md`).
  - [x] Silent load/save failures (2026-10-06): Songs, Discover (library, carousel, reorder, remove-from-Discover), Availability and Team now show an error (+ Try again where it's a load) instead of an empty/stale screen; Discover reorder puts the old order back if the save fails. Found with `grep -rnE "catch \{\}|\.catch\(\(\) => \{\}\)" frontend/src`.
  - [ ] Later, only if touched: Settings roles / categories / tags lists (`settings/page.tsx` ~L82–97) still `.catch(() => {})` — a failed load shows empty lists. Remaining silent catches are deliberate (dropdown fills, fullscreen, discover image URL, help admin list, plan unavailability markers).
  - [x] `tsc --noUnusedLocals` one-off (2026-10-04): 18 unused locals/imports removed → 0. Found: song EDIT page still re-saved every link it loaded on each save (no link editor there any more) — removed. File row now shows "Deleting…". Left: unused callback parameters, and `CcliAutocomplete`'s `ccliValue` prop (passed, never read — harmless).
  - [x] Pages that GET then PUT whole objects — DONE 2026-10-04. All 20 frontend PUT/PATCH calls checked against their backend handlers: every one now either sends every field the handler writes or hits a handler that only updates sent fields. Fixed this session: plan details (28f04b0), song edit links (e72d3e4); hardened church PATCH so a request without `ccli_number` no longer blanks it.
  - [x] Dead CSS removed 2026-10-04: 22 unused rules (old team/member + unavailability styles, btn-warning/btn-flex/btn-muted, text-secondary, youtube-icon, plan-share-btn, dash-feedback-*). Compiled CSS identical apart from one orphaned section comment. Kept on purpose: `cat-communion/lament/easter/christmas/all-age` (category palette, unused by design).
- [x] Low items in `codebase-review.md` — DONE 2026-10-03 (only the unused-column drops remain, below).
  - [x] Malformed IDs → 404 (URL) / 400 (`x-church-id`) via shared `utils/ids.js` (`requireIdParams` on every router) — DONE 2026-10-03.
  - [x] (High, found 2026-10-03) Plan details page (`/plans/[id]/settings`) wiped the plan's pre-service notes on save — `PUT /api/plans/:id` now only updates fields sent; date/start time validated (400 not 500) via `utils/dates.js`.
  - [x] Missing/invalid date on plan create, bad start time on plans/templates, malformed `template_id`/`plan_id` in bodies → 400/404 not 500 — DONE 2026-10-03.
  - [x] `retired` must be true/false (400); church create + admin membership in one transaction; dead `GET/PUT /:churchId/plan-item-types` routes removed (Service items replaced them) — DONE 2026-10-03.
  - [x] Song file delete also removes the edited ChordPro copy from R2 (DB row first, R2 best-effort); Discover-image upload 404s for an unknown song before uploading — DONE 2026-10-03.
  - [x] Dead `POST /api/templates/contribute` removed (no callers; its church-less pending songs had no review path) — DONE 2026-10-03. Read-only `backend/scripts/check-contributed-songs.js` run by Jon 2026-10-03: no leftover rows.
- [ ] Drop unused columns `plan_items.duration_mins`, `memberships.can_edit_any_plan` and unused table `church_plan_item_types` — with the migration runner below.

## Song rights + Discover-only /browse (built 2026-10-11 — see project doc `song-rights-and-discover-only.md`)

- [ ] Deploy (push), then run `backend/migrations/add-song-rights-and-favourites.js` on prod.
- [ ] `backend/scripts/import-rights.js --dry-run`, then for real (`--set-copyright` optional). Send `tagging-work/rights-dbcheck.json` to Claude for a cross-check against the copyright text MM's import stored.
- [ ] Work /library-tagging → Rights → "Files to check": open each file, tick "files cleared" only if no © arrangement/tune/words.
- [ ] Get Music Ministry's permission IN WRITING with a list of what they own (originals + arrangements). Verbal only so far.
- [ ] Check partner agreements (Awesome Cutlery, Ben Slee, Joyful Noise) allow free downloads to non-church users.
- [ ] Decide: restrict `GET /api/templates/:id/detail` lyrics to church members — today any signed-in user (now incl. /browse users) gets lyrics of every share_all_data library song.
- [ ] Give Music Ministry the link `https://<live domain>/browse` once some songs are cleared. /browse isn't linked from the app; onboarding only shows "Back to the song library" to people who've used it before (localStorage flag).
- [ ] Maybe later: MM's "service planner" is a list of songs — if MM users keep one list per service, /browse's single Favourites list is weaker; named lists would match it.
- Gotcha (2026-10-11): live `song_files` has NO `filename` column — `db/history/migrate.js` is stale. Check columns against the live code (e.g. the INSERT in `routes/uploads.js`), not that file.
- [ ] No in-app help needed for /browse while it stays low-key (browse users can't reach /help). Add a topic if it goes mainstream.

## Guest musicians (DONE 2026-11-19 — see project doc `guest-mode.md`)
- [x] Guest role, deny-by-default auth, guest-aware plan/file/markings routes, invite + claim links, web guest view,
      Team page Guests section, iPad guest tabs (OTA), ChurchSuite sync keeps guests, help (web + iPad).
- [ ] Optional: email the admins when a guest joins (like the member-join email in `routes/churches.js /join`).
- [ ] Optional: restrict `/api/templates/:id/detail` lyrics to church members (guests + /browse users get them today —
      same open item as in the Song rights section).

## ChurchSuite link-up (started 2026-11-16 — see project doc `churchsuite-integration.md`)
- [x] Trial + dry runs on Endcliffe. Stage 1 LIVE: Railway cron service runs `backend/scripts/churchsuite-shadow.js` at 9am/1pm/5pm UTC, READ-ONLY, emails beardybradley@gmail.com when what a sync would do changes.
- [x] Stage 2a minimal sync for Endcliffe built 2026-11-17 (`CS_SYNC_MODE=apply` on the cron service). Undo: `backend/migrations/2026-11-17-churchsuite-undo-last-run.sql`.
- [x] **Per-service items ("9:15 only")** — BUILT 2026-11-18 (web + backend; `plan_items.service_times`, migration `2026-11-18-plan-item-service-times.sql`). See project doc `per-service-items.md`.
  - [x] iPad: "9:15 am only" label — live (production OTA 2026-11-18; tested on the Dev app, not staging).
- [x] **Plans → Overview: faint divider between items** (done 2026-11-18) so it's obvious which × removes which item (Jon, 2026-11-18).
- [x] Stage 2 items 1, 1b, 2, 3, 4a, 4a part 2 — live 2026-11-18/19 (builder keeps item ids + conflict warning; per-service items; Settings → ChurchSuite questions; plans created from ChurchSuite; services that differ synced).
- [x] **Truth model** — live 2026-11-19: for synced plans ChurchSuite controls the running order (removals, order, services, music team); SongStack keeps keys, notes, arrangements, files. SongStack-only plans untouched. Notices in the builder + Overview ("From ChurchSuite"). Details in `churchsuite-integration.md`.
- [ ] **4b: Connect ChurchSuite for other churches** — encrypted per-church secrets, cron loops over connected churches, help copy (connect, what the sync controls, Settings → ChurchSuite, "setting up ChurchSuite plans so SongStack reads them well").
- [ ] Optional: musician roles from ChurchSuite's Rotas module (`rotas.read`).
- [x] **Moved service → no duplicate plan; all default roles** — live 2026-12-04 (13 Dec moved 9:15 → 10:00 made a second plan; Ben came in as Leader only). Also fixed the undo SQL (`custom_arrangement` → `custom_structure`). See `churchsuite-moved-service-2026-12.md`.
- [ ] **Ambiguous moved service → skip with a note, don't create.** When a ChurchSuite service has no SongStack plan and the date has 2+ previously-synced plans nobody claims, `adoptMovedPlans` falls back to CREATING a plan (= duplicate). Change: return the unsure group(s); sync skips them with a note ("…not sure which one it moved — change the right plan's time in SongStack to X"); report says the same instead of "would CREATE". ~15 lines, no SQL. Cost: a genuinely new service that same day waits for a manual fix. Rollout: preview → apply (expect no changes today).
- [ ] Copy the 2026-12-04 help line into `help-updates-pending.md` and update `churchsuite-integration.md` (Which plans / Matching + music-team roles) — drafted in `churchsuite-moved-service-2026-12.md`.
- [ ] Late March 2027 (BST): change that service's cron schedule to `0 8,12,16 * * *`.
- [ ] `sendBrevoEmail` (utils/email.js) resolves even when Brevo refuses (401 etc.) — every caller should check `status`; today a bad key fails silently everywhere except the ChurchSuite job.

## Backlog

- [ ] **Move backend + local dev to Node 24 before April 2027 (noted 2026-10-23).** Node 22 goes end-of-life April 2027. Backend is pinned via `engines` in `backend/package.json` (`>=22.23.4 <23`, set for the 21 Oct 2026 Node security release); Vercel frontend is already on 24.x (Vercel picks the patch — redeploy after Node security releases). To do: switch the Mac to Node 24, run the backend locally, then change the pin to `>=24.x.x <25` (latest patched 24) and check the startup log line `Server running on port … (Node vX)` in Railway Deploy Logs.
- [ ] **Tidy up after the Oct 2026 Node security release + start regular version checks (noted 2026-10-23).** Node is patched (Railway backend + backup cron on 22.23.4 via `RAILPACK_NODE_VERSION`; `backend/.npmrc` `engine-strict=true` fails the build on an unpatched Node — Railway then keeps the OLD deployment running, so always check the log line). Tidy-up:
  - [ ] `npm audit fix` (non-breaking only) in `backend/`, `frontend/` and the repo root; test locally, then deploy. Priority: `sanitize-html` → 2.18 (XSS fixes; used for rich text), frontend `axios` and `dompurify`. Backend `proxy-addr` (critical) is unreachable (no `trust proxy`) but comes with the same fix.
  - [ ] Breaking upgrades — decide individually, don't `--force`: `csv-parse` 7 (scripts only), `uuid` 11+ (only `v4()` used — not affected), `next` 16 (only for a build-time postcss advisory — not worth it on its own).
  - [ ] Confirm Vercel → Settings → Build and Deployment → Node.js Version is 24.x (not verified 2026-10-23) and redeploy without build cache after each Node security release.
  - [ ] Local scripts in `backend/scripts` + `backend/migrations` use `ssl: { rejectUnauthorized: false }` — over the temporary public TCP proxy that's unverified TLS. Keep the proxy window short; consider verifying against Railway's CA.
  - [ ] Bumping Node = change `RAILPACK_NODE_VERSION` (backend AND backup cron) and the `engines` pin together. Railpack resolves a range to an older patch (picked 22.23.3 for `>=22.23.4`), so the variable is required.
- [ ] **Regular version/security check — monthly, plus whenever a security release lands.** In `backend/`, `frontend/` and root: `npm outdated` + `npm audit --omit=dev`. Watch: Node security releases (nodejs.org/en/blog/vulnerability), Clerk (`@clerk/backend`, `@clerk/nextjs`, Expo app's Clerk), Next.js, Stripe SDK, Sentry, AWS SDK (R2), Express, and Expo SDK in the iPad app repo (`song-stack-app`). Log what was updated and when here.
- [ ] **Plan builder drops `phase` on save (found 2026-10-15).** `plans/[id]/edit/page.tsx` `handleSave` doesn't send `phase`, and `PUT /api/plans/:id/items` defaults missing → `'service'`, so template "pre-service" items become "service" on the first builder save. Harmless today (nothing displays phase); fix = carry `phase` through the builder's item state and the PUT body.
- [ ] **Plan email lists musicians in random order (found 2026-10-15).** `POST /api/plans/:id/email` (`routes/plans.js`) selects `plan_musicians … ORDER BY sm.id` — a random UUID. Change to `ORDER BY sm.created_at` like every other musician query.
- [ ] **Stale builder tab overwrites overview edits (known, 2026-10-15).** The builder's whole-list `PUT /items` re-saves whatever it loaded, undoing songs/items added, removed or reordered in the Plans overview meanwhile. Help tells people to save/close the builder first. Real fix if it bites: send a plan version (e.g. `plans.items_updated_at`) with the PUT and 409 on mismatch. See project doc `plans-overview.md`.

- [ ] **No way to test signed-in pages locally (noted 2026-10-14).** `frontend/.env.local` has the LIVE Clerk key, which only works on songstack.church, so `npm run dev` (run from `frontend/`) renders pages but can't sign in — every UI change gets its first real test on production (the 2026-10-14 nav change was tested that way, with a revert ready). Fix (~½ day): a Clerk **development** instance (pk_test/sk_test) for local frontend + a local backend using the dev secret, pointed at a separate non-production database (Railway can host a second Postgres). Do it before the next change that touches data rather than layout.

- [ ] **ChordPro font size isn't remembered (noted 2026-10-13).** iPad part DONE 2026-11-04 (`viewprefs.ts`, per file); WEB part still open. Cause: `ChordProViewer.tsx` (L20) and `SetViewer.tsx` (L53) hold size in plain `useState(15)` — never saved, so every open resets to 15px. Fix: save per song in `localStorage` (key e.g. `songstack.cpFont.<songId>`, or per file id if a song has several ChordPro files), and fall back to the last size used anywhere before 15. In `SetViewer` load each song's saved size when moving to it and re-run `remeasure` (pagination depends on size). Decide whether `PublicSetViewer` (fixed at 15, no controls) gets the same. iPad app: CONFIRMED same bug — `ChordProView.tsx` L110 `fontScale` (and L111 `columns`) are plain `useState`, and `SetPlayer.tsx` keys the viewer by `file.id` so it remounts (resets) on every song change. Fix: new `viewprefs.ts` modelled on `filechoice.ts` (JSON in DocumentDir — the app doesn't use AsyncStorage) storing `{ fontScale, columns }` per file id + last-used fallback; pass a `prefsKey` prop from SetPlayer; save in `bumpFont` / column toggle. Do NOT persist key/capo (plan key overrides own that). JS-only → OTA after App Store approval.

- [x] **Dashboard downloads the whole song library to show 4 songs (noted 2026-10-08).** DONE 2026-11-08: the card is now **Coming up in plans** — new `GET /api/songs/coming-up?limit=4` (next songs in upcoming plans, service order, draft rule as Plans list) returns `{ songs, has_sample }`; full-library fetch + shuffle removed. Same change: dashboard reordered — My upcoming (2fr) | Coming up (3fr), then All upcoming (3fr) | Playlists (2fr); phones: My upcoming → All upcoming → Coming up → Playlists; not on any plans → slim strip at top; My upcoming capped at 4.

- [ ] Database schema migrations — adopt a migration runner (e.g. node-pg-migrate) or at minimum a `schema_migrations` table, so "has this migration run?" is recorded in the database rather than remembered. The one-off scripts in `backend/db/` and `backend/scripts/` are currently applied by hand with no record of what's been run — this is the ambiguity that made syncing across machines uncertain. Keep the existing scripts as history; route new schema changes through the runner.

- [ ] Backend/frontend gate parity audit — the UI gates actions on flags (`free_access`, `subscription_status`, and role/permission flags like `can_manage_songs`) the backend must independently enforce. Divergences found & fixed: song limit, plan limit (tier gates), and the song-file routes in `uploads.js` (were `requireAdmin`, now `requirePermission('can_manage_songs')`). Still to audit: member/invite count, Stripe-gated features, and the plan/playlist permission routes. Backend is source of truth; frontend checks are UX only.

- [ ] Clerk v7 `createRouteMatcher` deprecation — v7 warns `createRouteMatcher` (in `frontend/src/middleware.ts`) will be removed next major; Clerk now recommends resource-based auth checks in each page/layout/route instead of path matching in middleware. Not urgent, still works. Guide: https://clerk.com/docs/guides/development/upgrading/upgrade-guides/migrate-from-create-route-matcher **Reviewed 2026-10-01 — deliberately deferred.** No deadline (removal only in the next major). Current middleware is `await auth()` with no `protect()`, so it isn't gating anything: real access control is the backend `requireAuth`. Migrating = code-style change, not a security gain; don't touch auth routing right before a launch/event. Also ~2 minor versions behind (nextjs 7.7.1 vs 7.9.9, backend 3.16.1 vs 3.21.1) — bump together with this. See project doc `clerk-auth-notes.md`.
- [ ] `requireAuth` hits Clerk's Backend API on EVERY request — `backend/middleware/auth.js` calls `clerkClient.users.getUser()` then upserts the `users` row each time. Clerk prod limit is 1000 BAPI requests/10s (429 + Retry-After); any failure currently becomes a 401, which the web client treats as an expired token and retries. Not a problem at today's volume; fix before any burst of real traffic: sync from Clerk only when the row is missing or not synced in the last few minutes (in-memory Map clerk_id → last sync). Costs: name/email changes show up on the Team page a few minutes late. Pairs with the existing 5xx-not-401 item. **Decided 2026-10-04: not needed for the conference** (150–200 delegates, light use on the day, most views afterwards). Revisit if usage grows.

- [ ] HTTP/2 stream-reset on early 403 for multipart routes — `requirePermission` now drains the body (`req.resume()`) before a 403, but `requireMembership`/`requireAdmin` don't, so a denied multipart upload they gate (e.g. master-library discover-image) could still surface `ERR_HTTP2_PROTOCOL_ERROR`. Low priority (admin-only); apply the same drain if it appears.

- [ ] Viewport metadata warning — Next 15 wants `viewport` in its own `export const viewport` rather than inside the `metadata` export (`layout.tsx`, sign-in, others). Cosmetic dev warning; move when convenient.

- [ ] Unsaved-changes "are you sure you want to leave?" warning — none exists today. Tier 1: `beforeunload` for tab-close/refresh (small; browser controls the wording). Tier 2: intercept in-app nav + back button, awkward on App Router (no `routeChangeStart`), needs a custom modal. Real cost is per-form dirty-tracking (~5 forms: new/edit song, new plan, plan settings, settings) — check whether the plan builder auto-saves first. Do Tier 1 first.


### Discover
- [ ] Dashboard Discover block — swipeable carousel showing in_discover songs with image, title, category and description; settings toggle (`hide_discover_dashboard` on `churches` table) to hide it
- [ ] Add events – Music Minsitry Conference etc.
- [ ] Add blogs – eg. Sovereign Grace

### Plans
- [ ] Plan-mode on songs page — select target plan first, then inline add buttons per song row, no modal
- [x] Plans overview page (Stage 1) — DONE 2026-10-06. Read-only `/plans/overview` (planners only, drafts included): 3–6 plans side by side, song repeat notes (window 2–12 weeks, measured per plan, same-day repeats ignored), neutral rota counts, unavailability flags, one line per musician. Backend `GET /api/plans/overview`. Detail: project doc `plans-overview.md`.
- [ ] Plans overview Stage 2 (only if Stage 1 gets used) — in-place quick edits: click an empty song slot → side-panel song picker showing "last sung / already planned", add/remove musicians. Reorder + service items stay in the builder. Watch: `PUT /plans/:id/items` replaces the whole list (last save wins) — Stage 2 must use targeted item endpoints, not whole-list PUTs.
- [ ] Plan item notes — fix Cmd+B/I shortcuts for annotator role (needs requestAnimationFrame fix in plans/[id]/page.tsx inline editor); fix italic rendering (item-notes class already italicises text, making <em> invisible — remove italic from .item-notes or use underline/colour for <em> within it)
- [ ] Soft-delete bin — add `deleted_at` column to plans; deleted plans move to a recoverable bin visible to admins; permanent delete requires a second confirmation; bin auto-purges after 30 days
- [ ] Audit log — `audit_log` table tracking plan created/edited/deleted events with user ID and timestamp; visible to admins only on the plan detail page or a dedicated admin view
- [ ] Reusable service-text snippets (aka liturgy library) — per-church library of named text blocks (creeds, prayers, welcome/call-to-worship scripts, communion words, benedictions, a monthly vision statement). New `church_liturgy_snippets` table (church_id, title, content, sort_order) following the existing per-church categories/tags/plan-item-types pattern; managed in Settings (add/edit/delete). In the plan builder an "Insert from library" action creates a plan_item with title + notes prefilled — reuses existing `plan_items.title/notes`, so no new set-viewer/print/share rendering path. PREREQ: verify the notes render path preserves line/stanza breaks across plan detail, set viewer AND public share (entangled with the item-notes `<em>`/Cmd+B/I bug above — creeds rely on deliberate line breaks). Keep content church-authored; do NOT ship a global seeded library (modern creed/service-book translations are copyrighted; ancient creeds are public domain). Frame as generic reusable snippets, not "liturgy" — contemporary churches reuse text too, so it's broader than it looks.

### Songs
- [ ] Hymnbook + hymn number fields (traditional-church request) — DECISION: add as two plain optional `TEXT` columns on `songs`, shown on the song form/detail and hidden-when-empty. First confirm existing added fields (`bible_references` etc.) already hide when blank; if so, NO settings toggle — a toggle carries real conditional-rendering cost across every song surface and sets the precedent that every niche field earns a switch (→ settings sprawl). Deliberately NOT building generic custom fields yet: right long-term abstraction (same global+per-church pattern as categories/tags) but premature for one church — revisit if denominational-field requests keep coming (tune name, meter, composer/author split). Known model limit: a single hymnbook/number pair breaks for churches using multiple hymnbooks — accepted for now.

### Features – Print/View
- [ ] Shared markings on the website (decided NOT now, 2026-10-01) — read-only overlay would only reach the set viewer (song-page files open as raw PDF tabs, so it needs the single-file viewer below first) and markings can only be drawn on the iPad. Revisit if web usage shows demand. Gotcha if built: iPad renders the PDF MediaBox, pdf.js the CropBox — verify strokes line up on real files.
- [ ] Single file viewer — route at /songs/[id]/view/[fileId] that opens a single PDF or ChordPro file in the full set viewer (same component, single file); accessible from the song page for rehearsal use; supports swipe/keyboard navigation and auto-hide controls

### Features – Admin
- [x] Multi-church — WEB done + tested on prod 2026-10-14; **iPad DONE 2026-11-04 (Settings → Your churches)**; original notes: full plan in project doc `clerk-auth-notes.md` → "iPad multi-church" (watch the shared-markings offline queue — it sends whatever church is current). Web: (switcher in the avatar/hamburger menu, `lib/activeChurch.ts` remembers the choice per browser, onboarding `?add=1`, one-church rule removed from `routes/churches.js`). Still to do: **iPad app** picks `list[0]` from `/churches/mine` (HomeScreen.tsx ~L196) with no switcher, so a multi-church user only ever sees their alphabetically-first church there. Needs: church picker (Settings or header), remembered choice, and a decision on what happens to downloaded plans / custom sets / church cache when switching (all device-wide today). OTA-able, but only after App Store approval. Also: unavailability is per church — someone in two churches has to enter holidays twice (decide later if that matters).
- [ ] Automated email reminders – email musicans 1 week before a plan
- [x] Full offboarding process – account deletion — DONE 2026-09-30 on BOTH the iPad app and the website (Account page → Delete account): `DELETE /api/account` + `GET /api/account/deletion-check` (see project doc `account-deletion.md`). Clerk's own web "Delete account" stays OFF. Privacy policy rewritten to match (`privacy-policy-and-app-links.md`).
- [x] Fix `/api/superadmin/churches/:id` delete ordering — DONE 2026-10-02 (ba2dad3): DB first in one transaction (plans, then church), R2 files after. Not yet tested on live.
- [x] `requireAuth` returns 503 (not 401) when the DB or Clerk is unreachable — DONE 2026-10-03. 401 only for a missing/expired/invalid token or a deleted Clerk user. Also stores the PRIMARY email and dropped a wasted query.
- [ ] `/health` pinging the DB — judgement call, not done: a DB-dependent health check can block Railway deploys during a DB outage. Keep `/health` as liveness unless we add a separate `/health/db`.
- [x] Backend → Railway private DB address — DONE 2026-10-22 (Railway breach restore: ${{Postgres.DATABASE_URL}}, TCP proxy removed; see project doc railway-breach-2026-10.md). Was: (`…railway.internal:5432`) instead of the public proxy host; do at a quiet time, confirm `Server running on port` in the deploy log (the boot-time migration that printed `Migration complete` was removed 2026-10-02) and that the app loads.
- [ ] iPad app: if the signed-in account is deleted elsewhere (e.g. on the web) the app shows "You're offline" — detect session-invalid vs offline and sign out.
- [ ] App Store listing + App Privacy answers (iPadOS 16.4+, no tracking); Privacy Policy URL = https://app.songstack.church/privacy.

## Done
- [x] Nav overhaul — 2026-10-14. Desktop avatar menu is account-only (page links were duplicated) and capped to the screen height with scrolling; long church names truncate so the top-bar links never overflow. Phones: hamburger removed → bottom tab bar (Home · Songs · Plans · Discover, `MobileTabBar.tsx`, hidden on song new/edit, plan edit and the set viewer); the avatar menu opens as a bottom sheet with Stats (everyone) + Team / Church settings (admins). "Song stats →" link on the dashboard Songs card. Help copy updated. Detail: project doc `navigation.md`.
- [x] Library tagging page `/library-tagging` — 2026-10-06. One grid to tag every master-library song (tag toggles + lyrics panel, filters for draft/live, no tags / <3 tags, library, lyrics). Owner (master admin) can also tick Draft / Public library / Share all. Helpers sign in normally and are allowed by email via Railway `LIBRARY_TAGGER_EMAILS` (tags only, global tags only). Backend `routes/libraryTagging.js`. Detail: project doc `library-tagging.md`.
- [x] Library tagging round 2 — 2026-10-06. Who-added tracking (`song_tags.added_by/added_at`; song edit now syncs tags by diff so attribution survives) + suggested tags (`song_tag_suggestions`, accept / dismiss / accept all on `/library-tagging`). Claude's first pass loaded: 1083 suggestions on 457 songs. Lyrics export lives in gitignored `tagging-work/` — never commit it. Tested by Jon on live 2026-10-06.
- [x] Welcome email for every NEW account (web or iPad, free or paid) — 2026-10-04. Brevo transactional template (copy edited in Brevo), id in Railway `BREVO_WELCOME_TEMPLATE_ID` (unset = off). Sent once when the `users` row is first created (`middleware/auth.js`, `RETURNING (xmax = 0) AS inserted`), fire-and-forget; failures logged + Sentry. Existing users don't get it. Param: `FIRSTNAME`.
- [x] Lyrics on plan detail — expanding a song in the plan running order shows a "Show lyrics" toggle when the song has lyrics (`songs.lyrics`), rendered via the shared `LyricsDisplay`. Added `s.lyrics AS song_lyrics` to the authenticated plan-detail query only (public-share query left untouched — lyrics stay off shared links).
- [x] Church-extensible categories — `categories` table (global + per-church); add/delete in Settings (usage counts, admin-only); data-driven dropdown on the song form and data-driven single-select filter chips on the songs page. Delete nulls `songs.category` (songs go uncategorised, not orphaned). See `categories.md`.
- [x] Church-extensible tags + theme filtering — hybrid global/church tag vocabulary; multi-select tag filter on the songs page (`?tags=` AND-logic) delivering "searchable by theme"; Settings tag-management block with per-tag usage counts and informed delete. See `tags.md`.
- [x] Clerk v5 → v7 upgrade (actually done — packages bumped, not just app code) — `@clerk/nextjs`→v7, `@clerk/backend`→v3. Fixed the production RSC render crash on `/team` and `/sign-in` (old ClerkProvider called `headers()` synchronously; Next 15.5 throws — vercel/next.js#71624) and cleared the critical `@clerk/shared` CVE. App code was already v6/v7-shaped, so mostly a package bump. Sign-in verified on production.
- [x] Non-admin song uploads — song-file routes required `requireAdmin`, blocking members with `can_manage_songs`; the 403 fired before multer drained the body, surfacing as `ERR_HTTP2_PROTOCOL_ERROR`. Switched the five song-file routes to `requirePermission('can_manage_songs')` (discover-image stays admin), guarded `/songs/new` behind `canManageSongs`, and made `requirePermission` drain the body + return a clean 403.
- [x] Free-access gate fix — `free_access` churches were still blocked by the backend song (5) and plan (1) limits because the gates in `backend/routes/songs.js` and `backend/routes/plans.js` only checked `subscription_status`, ignoring `free_access` (which the frontend already honoured). Backend gates now exempt `free_access` churches, matching the UI.
- [x] WordPress song import (139 songs, 502 files)
- [x] New song fields — notes, bible_references, suggested_arrangement, ccli_url, song_videos
- [x] Today badge on plans list and dashboard
- [x] Today section on plans page
- [x] Fix landing page mobile header duplication
- [x] Clean up globals.css — remove duplicates, fix structure
- [x] Move (or duplicate) "Find lyrics on SongSelect" link to a more prominent position when adding/editing a song
- [x] Add copyright notice when adding songs explaining restrictions — with a per-user "never show again" option
- [x] Drag & drop arrangement builder — (Intro, Verse, Chorus, Bridge, Tag, Ending) with auto-incrementing numbers
- [x] PWA setup (waiting on icon asset)
- [x] Edit file label after upload (show filename alongside label for reference)
- [x] Upload multiple files at once with ability to edit all labels before saving
- [x] Add musicians to plan — autocomplete from church members, plus ability to add non-signed-up guests
- [x] Custom arrangement per plan — when adding a song, allow a custom arrangement for that specific plan
- [x] ChordPro support — allow .cho/.chordpro file uploads alongside PDF
- [x] ChordPro set viewer pagination
- [x] ChordPro key override in set picker — allow per-file key selection in the set picker
- [x] Keyboard navigation on public share view
- [x] Admin role change confirmation modal — replace alert() with ConfirmModal
- [x] Tag autocomplete — show most-used tags as suggestions, plus ability to add your own
– [x] Show default key on song lists – enter for all songs in master library
- [x] Automated backups — periodic PostgreSQL dump stored in Cloudflare R2, just in case
- [x] Settings page
– [x] Add 'Band Leader' role – can add plans
- [x] 'Band Leaders' can delete only their own plans (permission scoping)
– [x] Remove ability to add plans from normal members
– [x] Paywall / Stripe
- [x] Print/download merged PDF — from the set picker, a "Download PDF" button that merges selected PDF files into a single downloadable PDF using pdf-lib (as previously built); useful for printing a full plan's worth of music
- [x] Plan email — send a HTML-formatted email with the full plan outline (song titles, arrangements, musicians) and links to any attached PDFs; triggered from the plan detail page; recipients could be the church members or a custom address list
- [x] Super-admin dashboard at `/admin` — route only accessible to a hardcoded Clerk user ID (Jon's account) 
- [x] Retire a song — soft-delete: add a `retired` boolean flag to songs, hide retired songs from the main library and plan song-picker by default, but keep them in the DB; include a "Show retired songs" toggle on the songs page and a "Retire / Restore" button on the song detail page
- [x] Show next planned date on individual song page
- [x] Song ordering on songs page — sort by most/least sung
- [x] 'Share all data' flag on songs — master library account only; marks a song as fully shareable so all fields and files are copied across to other churches via the shared library/template system
– [x] Add artwork to 'Discover' songs
- [x] Discover area — `/discover` route visible to all logged-in churches; searches/browses only songs from the master library account that have `share_all_data` enabled; completely separate from a church's own song list; results show title, tags, key, CCLI info, arrangement preview, and an "Add to my library" button that deep-copies the song (and optionally its shared files) into the church's own DB; paginated with full-text search and tag/theme filtering
- [x] Master library curation workflow — the master library account gets an extra "Discover visibility" toggle per song (wraps the `share_all_data` flag); curator(s) can add a short "curator note" (e.g. "Great contemporary anthem, works well acoustic") stored in a new `curator_note` column on `songs`; this note shows in Discover results but not in the church's own library after import
- [x] "New in Discover" dashboard highlight — once Discover exists, show a small "New songs added" card on the dashboard for churches that haven't seen the latest additions; track last-seen timestamp per church so the highlight clears after they visit `/discover`; lays groundwork for future community/social features
- [x] **"Next due to play" dashboard widget** — show each logged-in member their next upcoming plan on which they appear as a musician. Decisions needed before building:
  - Which plan statuses count? (draft vs published — needs a `status` field on plans if not already present)
  - Multi-plan display: show nearest only, or list all upcoming? Nearest is simpler; list is more useful
  - Empty state: "You're not scheduled" vs show nothing — former requires the musician feature to be actively used by admins
  - Depends entirely on admins populating plan musicians — will be empty/useless for churches that don't use that feature
  - Natural precursor to email reminders ("you're playing on Sunday — here's the plan"); don't design the widget in isolation from that future need
  - Consider `plan_availability` table (`plan_id`, `user_id`, `status: available|unavailable|unconfirmed`) for future unavailability/confirmation flow — design DB now even if UI comes later
platform-wide stats: number of churches, total songs, total plans, total users, storage used; no church-level data exposed
- [x] DB migration — new `church_playlists` table (`id`, `church_id`, `name`, `url`, `sort_order`, `created_at`) + new `can_manage_playlists` boolean on `memberships` table
- [x] Backend routes — `GET/POST/PUT/DELETE /api/playlists` on Express backend
- [x] Dashboard block — Playlists section between Plans and Feedback; admins and members with `can_manage_playlists` can add/edit/delete entries (name + URL only, no validation); read-only link list for all other members
- [x] Dashboard reorder — Songs & Plans (top), Playlists, Feedback/Questions, Team
- [x] Permission checkbox — add "Manage playlists" checkbox to member management modal in dashboard
- [x] ChordPro inline editing — "Edit" button in the viewer toolbar opens a textarea with raw ChordPro text; save writes updated content back to R2 via a new PUT endpoint; admin only
- [x] Consolidate tags — review remaining ~108 tags after initial cleanup; aim for a clean controlled vocabulary of ~20–25 tags
- [x] Library song detail/preview — clicking a song in the searchable library opens a panel or modal showing available details: lyrics preview (if share_all_data), author, copyright, tags, key, bible references, suggested arrangement; helps churches evaluate a song before adding it
- [x] Pre-service items — visual divider (injected, not stored) separates pre-service from service items; `phase` column on `plan_items` (default `'service'`); drag across divider updates phase; pre-service items show duration only, no calculated clock time

### Inline style refactor
- [x] `src/app/page.tsx`
- [x] `src/app/(app)/dashboard/page.tsx`
- [x] `src/app/(app)/songs/page.tsx`
- [x] `src/app/(app)/songs/[id]/page.tsx`
- [x] `src/app/(app)/songs/[id]/edit/page.tsx`
- [x] `src/app/(app)/songs/new/page.tsx`
- [x] `src/app/(app)/plans/page.tsx`
- [x] `src/app/(app)/plans/[id]/page.tsx`
- [x] `src/app/(app)/plans/[id]/edit/page.tsx`
- [x] `src/app/(app)/plans/[id]/set/page.tsx`
- [x] `src/app/(app)/plans/[id]/set/view/page.tsx`
- [x] `src/app/(app)/plans/[id]/settings/page.tsx`
- [x] `src/app/(app)/plans/new/page.tsx`
- [x] `src/app/(app)/layout.tsx`
- [x] `src/app/(app)/stats/page.tsx`
- [x] `src/app/(app)/settings/page.tsx`
- [x] `src/app/admin/page.tsx`
- [x] `src/app/(app)/help/page.tsx`
- [x] `src/app/(app)/team/page.tsx`
- [x] `src/app/(app)/plans/[id]/set/view/SetViewer.tsx`
- [x] `src/app/(app)/availability/page.tsx`
- [x] `src/app/(app)/discover/page.tsx`
- [x] `src/app/feedback/page.tsx`
- [x] `src/app/layout.tsx`
- [x] `src/app/legal/page.tsx`
- [x] `src/app/onboarding/page.tsx`
- [x] `src/app/privacy/page.tsx`
- [x] `src/app/s/[token]/set/view/page.tsx`
- [x] `src/app/sign-in/[[...sign-in]]/page.tsx`
- [x] `src/app/sign-up/[[...sign-up]]/page.tsx`
- [x] `src/app/s/[token]/set/view/PublicSetViewer.tsx`
- [x] `src/app/s/[token]/page.tsx`
- [x] `src/app/s/[token]/set/page.tsx`
- [x] `src/components/CcliAutocomplete.tsx`
- [x] `src/components/layout/AppNavClient.tsx`
- [x] `src/components/ui/AddLinkModal.tsx`
- [x] `src/components/ui/AddToPlanModal.tsx`
- [x] `src/components/ui/LegalNavActions.tsx` ← new
- [x] `src/components/ui/CookieSettingsLink.tsx` ← new
- [x] `src/components/ui/FeedbackForm.tsx` ← new
- [x] `src/components/ui/LyricsEditor.tsx` ← new
- [x] `src/components/ui/TagInput.tsx` ← new
- [x] `src/components/ui/ArrangementBuilder.tsx`
- [x] `src/components/ui/ChordProViewer.tsx`
- [x] `src/components/ui/ConfirmModal.tsx`
- [x] `src/components/ui/FileUploadModal.tsx`
- [x] `src/components/ui/InviteMemberModal.tsx`
- [x] `src/components/ui/PlanEmailModal.tsx`
- [x] `src/components/ui/PlanMusicianModal.tsx`
- [x] `src/components/ui/CookieConsent.tsx`
- [x] `src/components/ui/LyricsDisplay.tsx`
- [x] `src/components/ui/badges.tsx`
- [x] `src/components/ui/FileRow.tsx`