# Considerations — SayAgain MVP
**Updated:** 2026-07-25 | **Status:** Approved

---

## Purpose

This file records the **deliberate trade-offs** we accept for the MVP stage: where we chose a simpler path than the full product vision (`docs/target/`), what we gave up, and what to revisit in a later stage. It exists so later stages remember *what was cut and why* — not to re-derive it from scratch.

Scope: trade-offs and stage-specific risks only, one `### T-NN` section per trade-off, in numeric order. The full deferred feature list lives in `docs/mvp/srs.md` §1; technical risks live in `docs/mvp/dd.md` §9; **known defects** live in `docs/mvp/known-issues.md` (KI-xx); **deferred debt items** live in `_bmad-output/implementation-artifacts/deferred-work.md` (DW-xx). Trade-offs whose limitation has since been fixed are listed briefly under **Resolved** at the end.

---

## Accepted trade-offs

### T-1 — One Node service as the backend boundary

- **MVP choice:** All backend logic through one Node service; the extension never calls Supabase directly (DD-04).
- **What we give up:** More of our own code and one Node service to operate, vs near-zero-ops direct-to-Supabase / Edge Functions.
- **Full / target approach:** Same boundary keeps; may add more API surface for mobile/web clients.
- **Revisit when:** A second client (mobile/web) is built, or we consider replacing Supabase.

### T-2 — Auth via Supabase Auth behind Node

- **MVP choice:** Auth via Supabase Auth behind Node (Option 1), not our own (DD-05).
- **What we give up:** Supabase Auth stays a hidden dependency — the one place Supabase is still "felt".
- **Full / target approach:** Could move to own/other identity provider behind the same Node boundary.
- **Revisit when:** We decide to drop Supabase entirely.

### T-3 — Per-user isolation in Node app code, not RLS

- **MVP choice:** Per-user isolation enforced in Node app code, not database RLS (DD-05).
- **What we give up:** Database no longer enforces "you only see your cards" for free; our code must get every query right.
- **Full / target approach:** Keep Node checks; optionally re-enable RLS as defense-in-depth.
- **Revisit when:** Security hardening pass, or audit before wider release.

### T-4 — Upload-only sync, no multi-device merge

- **MVP choice:** Sync is upload-only on first sign-in, dedup by `(user_id, platform, video_id, timestamp_seconds, phrase_text)`; raw `phrase_text` is indexed directly. No multi-device merge or conflict resolution (SRS 4.7).
- **What we give up:** Two devices editing offline can diverge; no last-write-wins. A free-text column sits in a unique index (btree entry limit ~2704 bytes — fine for short subtitle selections).
- **Full / target approach:** Full merge component: dedup + SRS-state merge + conflict resolution. Replace raw `phrase_text` in the key with a generated `phrase_hash` column (sha256 via `pgcrypto`) so the index stays fixed-size; logically equivalent (same text → same hash), so the migration is add-column + swap-index with no data loss or new conflicts.
- **Revisit when:** SRS / review state exists and multi-device offline becomes real; **or** phrase captures grow long enough (e.g. transcript chunks) to risk the index size limit → switch to `phrase_hash`.

### T-5 — No archival or grace period on cancel

- **MVP choice:** Subscription has no archival or 30-day grace (SRS 4.8). On cancel: revert to free, cards above 100 stay viewable, new saves blocked.
- **What we give up:** No "resubscribe and get your cards back" recovery window.
- **Full / target approach:** Archive cards above 100 on cancel; restore within 30 days; else delete.
- **Revisit when:** Billing/retention work in a later stage.

### T-6 — Translation language always chosen by the user

- **MVP choice:** Translation language always chosen by the user; no browser/video language detection (SRS 4.10, DD §9).
- **What we give up:** No auto-suggestion; user does one extra pick. Avoids English→English.
- **Full / target approach:** Detect the active subtitle language and suggest a sensible default.
- **Revisit when:** Subtitle-language detection from the content script is investigated.

### T-7 — `chrome.storage.local` for everyone

- **MVP choice:** Storage is `chrome.storage.local` for everyone; no IndexedDB (DD 4.5, `storage-strategy.md`).
- **What we give up:** Fine within the 100-card cap; not built for large unlimited collections.
- **Full / target approach:** Migrate registered users to IndexedDB; define schema + migration.
- **Revisit when:** Subscribed users accumulate large collections, or SRS state is added.

### T-8 — No review statistics, export, library page, transcript

- **MVP choice:** No review statistics, export, library page, or transcript in MVP (SRS §1). *(Spaced repetition **review** left this row on 2026-07-24 — it is in MVP scope as SRS §4.17 / Epic 12. The rest stays deferred.)*
- **What we give up:** The user reviews but cannot see how they are doing over time, cannot take their collection elsewhere, and manages cards only through the panel.
- **Full / target approach:** All of these, per `docs/target/` and the `temp/` notes (library page, cram mode).
- **Revisit when:** After the review loop has run with real users for a few weeks.

### T-9 — Overlays inline, Reka UI for behavior only

- **MVP choice:** Overlays rendered inline, no portal to `document.body`; Reka UI for behavior only (DD-02, DD-03).
- **What we give up:** Slightly more manual positioning; constrained component choices.
- **Full / target approach:** Same approach holds; revisit only if a richer overlay library is justified.
- **Revisit when:** A UI need can't be met inline.

### T-10 — Cross-video replay = full page reload

- **MVP choice:** Cross-video replay = full page reload (may show a pre-roll ad) (`cross-video-navigation.md`, `replay-ad-interruption.md`).
- **What we give up:** A reload pause and possible ad on cross-video replay.
- **Full / target approach:** No clean fix from a content script (isTrusted gate); accepted.
- **Revisit when:** YouTube exposes a usable client-side navigation API (unlikely).
- **RESOLVED for the watch page — 2026-07-25 (Story 11.3, DD-23).** The "no clean fix" premise was **wrong**, and why it looked right for so long is worth recording: the earlier spike tested synthetic `popstate`/`pushState`, which YouTube's router genuinely does ignore. But the router does not listen to history at all — it listens for a **`yt-navigate` event carrying a navigation endpoint**, the same object its own thumbnails use. Verified live 2026-07-25, including **from an extension's isolated world**: the URL, the player and the page all change with no reload, and YouTube fires its usual `yt-navigate-start`/`finish` pair. No `isTrusted` gate is involved. Deck replay from a watch page is now in-page. The reload survives only where there is no player to navigate within (the dashboard deck) — there the timestamp rides on `?t=`, which only a real page load makes YouTube apply.

### T-11 — Sign out clears the local card cache

- **MVP choice:** Sign out clears the local card cache (DD-09).
- **What we give up:** Signed-out user sees an empty list until next sign-in.
- **Full / target approach:** Same; acceptable for privacy on shared browsers.
- **Revisit when:** Multi-account / fast-switch UX is wanted.

### T-12 — Timestamp per caption line, not per word

- **MVP choice:** Phrase timestamp indexed per caption line, not per word (DD 4.3).
- **What we give up:** Less precise when selecting a word deep inside a long auto-generated rolling line.
- **Full / target approach:** Per-word indexing, ideally from the subtitle track's true cue timing.
- **Revisit when:** More precision is needed for auto-generated captions.

### T-13 — YouTube only, but a platform-neutral data model

- **MVP choice:** Only YouTube is supported; the data model is already platform-neutral — `videos` keyed by `(platform, video_id)`, `platform` defaults to `youtube` (DD §6).
- **What we give up:** No actual second-platform support: no `BilibiliPlayerAdapter`, no platform-specific capture/replay handling.
- **Full / target approach:** Build the second adapter and its platform-specific handling; the schema and dedup key already accommodate it with no migration.
- **Revisit when:** A non-YouTube platform (e.g. Bilibili) is actually added via `VideoPlayerAdapter`.

### T-14 — Sync split into SyncEngine + MergeService, single-device only

- **MVP choice:** Sync and merge are split into two background-worker modules (DD 4.7): a continuous **SyncEngine** (durable outbox — local-first writes, coalescing by client id, flush-before-hydrate ordering) and a one-shot **MergeService** (first-sign-in upload + dedup + settings push). Single-device durability only.
- **What we give up:** More structure than one "sync" blob; still no multi-device conflict resolution, and the outbox is per-device (cleared on sign-out, T-11).
- **Full / target approach:** MergeService grows into full merge + conflict resolution; SyncEngine outbox feeds it.
- **Revisit when:** Multi-device offline editing becomes real (ties to T-4).

### T-15 — Settings sync is last-write-wins of one record

- **MVP choice:** Profile/settings sync is a last-write-wins of one record (DD 4.7), not the card outbox: `GET /profile` down, `PATCH /profile` up. Merged **non-destructively** at first sign-in (existing cloud value wins; unset fields filled from local). For a registered user, settings editing is **online-only** — read-only offline.
- **What we give up:** No offline durability for settings: a signed-in user can't change settings while offline. Last-write-wins can drop a concurrent change on another device.
- **Full / target approach:** Buffered/dirty-flag offline settings sync, or field-level conflict resolution.
- **Revisit when:** Offline settings editing becomes a real need (ties to T-4).

### T-16 — Static supported-language list in `shared/`

- **MVP choice:** Supported language list is a static set in the `shared/` package, imported by both the extension (the autocomplete picker) and the backend (validates `targetLang`); not fetched from the translation API (DD §4.4, §5).
- **What we give up:** The list can drift from the translation vendor's actual capabilities; adding or removing a language needs an extension release. Avoids a `GET /languages` endpoint, runtime caching, a load state, and an offline failure mode at first-run language pick.
- **Full / target approach:** Backend fetches and caches the language list from the translation API and serves it to the extension (e.g. `GET /languages`), with a bundled offline fallback.
- **Revisit when:** Google Cloud Translation's (DD-13) supported-language set changes often enough that shipping a release to update the list becomes a real cost.

### T-17 — `/translate` is public with bounded abuse protection

- **MVP choice:** `/translate` is public — translation is offered to anonymous users, so the endpoint needs no account. Protection: a capped input length, the `translations` cache, a vendor-side monthly spend cap + alert (DD §5, §6, §9), and — since the Epic 3 security audit (2026-07-02) — an app-level **per-IP fixed-window rate limit** (30/min, `rate_limited` 429) shared with all public routes.
- **What we give up:** A determined attacker can still slowly burn translation-API budget within those bounds (and a distributed attack across many IPs is only weakly bounded); no per-account quota.
- **Full / target approach:** Per-account quotas, edge/gateway-level throttling (see DW-7), or requiring an account for translation.
- **Revisit when:** Abuse or translation spend becomes a real problem.

### T-18 — No external error-reporting service

- **MVP choice:** No external error-reporting service — the content-script and background global error nets log locally only (DD §4.9).
- **What we give up:** We won't automatically learn when a YouTube DOM change breaks capture in the field; we rely on manual testing (DD-11) and user reports.
- **Full / target approach:** Wire a reporting service (e.g. Sentry) into the global error handlers, with breadcrumbs for adapter failures.
- **Revisit when:** Field breakage from YouTube changes becomes hard to catch by manual testing alone.

### T-19 — Involuntary sign-out clears the cache like an explicit one

- **MVP choice:** Involuntary sign-out (refresh token rejected) clears the local cache, exactly like an explicit Sign out (DD §4.9, DD-09).
- **What we give up:** If an unsynced outbox operation exists at that moment — a card saved offline that never reached the cloud before the refresh token was revoked — it is lost. The window is tiny (the outbox flushes whenever online). Chosen over keeping the cache because clearing protects privacy on shared browsers (T-11) and keeps the flow simple.
- **Full / target approach:** Distinguish involuntary loss from explicit Sign out: keep the cache read-only and reconcile on re-sign-in, while still protecting shared-browser privacy.
- **Revisit when:** Involuntary sign-outs with unsynced data become a real complaint, or multi-device/offline durability is built (ties to T-4 / T-14).

### T-20 — Billing management delegated to the Stripe Customer Portal

- **MVP choice:** Subscription management / cancellation is delegated to the Stripe Customer Portal (DD-06, SRS 4.8) — a "Manage subscription" control opens a portal session (`POST /billing/portal`); we build no billing UI and add no cancel logic (the existing webhook handles the resulting event).
- **What we give up:** No in-extension view of plan, invoices, or cancel state; the user leaves to Stripe's page. Cancellation feedback in-extension is only as fast as the webhook.
- **Full / target approach:** A native billing/management surface in the extension or a future web app.
- **Revisit when:** Users want to see/manage billing without leaving, or a web app exists to host it.

### T-21 — Two auth methods: email+password (OTP-confirmed) and Google OAuth

- **MVP choice:** Auth offers email/password (with required email confirmation) and Google OAuth, both via Supabase Auth (DD-05, SRS 4.7). OAuth runs through `identity.launchWebAuthFlow` — the one browser-level redirect that touches Supabase directly; tokens still land with the background worker.
- **What we give up:** A second auth method to test (and its redirect allowlist) across Chrome/Firefox; email confirmation adds a step before first-sign-in upload. No other providers (Apple, GitHub, magic-link-only).
- **Full / target approach:** More providers behind the same Supabase boundary; passwordless/magic-link.
- **Revisit when:** Users ask for more providers, or confirmation friction hurts conversion.

### T-22 — Email confirmation & password reset via OTP codes, not links

- **MVP choice:** Email confirmation & password reset use Supabase email OTP codes entered in the auth page, not clickable links (DD-05, §5.3, §9). Chosen because a link can't open a `chrome-extension://` page and Supabase has no hosted "set new password" UI — codes keep the whole flow in-extension with **no hosted web page**.
- **What we give up:** Codes are a step less slick than a one-click link; the Supabase "Confirm signup" / "Reset password" email templates must be customized to emit `{{ .Token }}`.
- **Full / target approach:** One-click branded links handled by a hosted landing page / web app that returns the recovery session to the extension.
- **Revisit when:** A web app exists to host the landing page, or one-click UX is wanted.

### T-23 — Fixed head-start offset, no dynamic calibration

- **MVP choice:** A fixed head-start offset, no dynamic calibration — replay subtracts a constant head-start from the captured time: 0.3 s on the json3 spoken-time source (`transcript-source-mainworld-body.ts`) and 0.75 s on the no-answer fallback in `use-subtitle-capture.ts`. No per-video or audio-onset measurement.
- **What we give up:** Replay can land slightly early or late — a constant can't fit every video. Most felt on the crude no-answer fallback and on very long auto-caption lines.
- **Full / target approach:** Measure the real gap between caption time and audio onset (Web Audio API or heuristic) and adjust the offset dynamically, or let the user calibrate.
- **Revisit when:** Timing feel is consistently off in user testing; ties to per-word timestamps (T-12 revisit).

### T-24 — Single capture-timing source (json3), no fallback source

- **MVP choice:** Capture timing comes from a single source — the json3 timedtext body sniffed from the player (`transcript-source-mainworld-body.ts`); no fallback source.
- **What we give up:** If the sniffer misses the player's timedtext request (it fires before the main-world script installs, the track is served from cache, or it arrives as XML rather than json3), capture silently yields no timestamp and replay does nothing — there is no second source to cover the gap.
- **Full / target approach:** Add the **DOM word-index source** (caption words stamped with their on-screen appearance time) as a fallback chained after json3 (json3 primary → DOM fallback), per the target architecture in `docs/mvp/dd/architecture-capturing.drawio`. The same gap also affects the rolling strip (T-55).
- **Revisit when:** The silent no-timestamp case shows up in testing or user reports; ties to per-word precision (T-12).

### T-25 — Storage migration via WXT's lazy `defineItem`

- **MVP choice:** Card schema versioning/migration is delegated to WXT's `storage.defineItem({ version, migrations })` (Story 1.4), which runs migrations lazily on first `getValue()` — there is no explicit background-worker startup migration pass.
- **What we give up:** Migration is driven by first access, not by an eager startup step. The migrate-before-read / ordered / idempotent guarantee still holds because the store reads cards only through the repository's `getValue()`.
- **Full / target approach:** Restore an explicit background-worker startup migration pass if eager migration is ever needed (e.g. multiple readers, or migration work that must complete before any access regardless of reader).
- **Revisit when:** A second storage reader outside the repository appears, or migrations need to run independently of first access.

### T-26 — Local card reads/writes go direct, no worker broker

- **MVP choice:** Local card reads/writes go direct from the content-script store via the repository (Story 1.4) — the background worker brokers only tokens and networked operations, not local `chrome.storage` card access.
- **What we give up:** No single broker for all storage. This is safe because the broker idea was motivated by token/secret ownership (NFR13); cards are not secret and the content script's `chrome.*` APIs are isolated-world, so direct local access doesn't violate NFR13/NFR15. No `chrome.runtime` round-trip for local cards.
- **Full / target approach:** **Networked** writes and auth tokens live in the background worker (done since Epic 3's SyncEngine/MergeService); local card reads/writes can stay direct.
- **Revisit when:** A future requirement makes cards sensitive.

### T-27 — Hover-to-pause via document-level event delegation

- **MVP choice:** Hover-to-pause tracks the cursor via document-level `mouseover`/`mouseout` event delegation (Story 1.6, `use-hover-to-pause.ts`) with `insideSubtitle`/`pausedByHover` flags — no listeners on the caption container itself (chosen so it survives YouTube recreating that container per line).
- **What we give up:** The flags only update on pointer events. If YouTube replaces the caption line while the cursor is stationary and the new (shorter) line no longer sits under the cursor, no `mouseout` fires for the removed node, so the video can stay hover-paused until the user moves onto and back off a caption again. Rare and self-correcting on the next hover.
- **Full / target approach:** Re-check pointer-vs-caption when the caption DOM changes — e.g. a `MutationObserver` on the caption container that resumes (and clears `pausedByHover`) when the cursor is no longer within the subtitle area.
- **Revisit when:** The stuck-pause is observed in testing or user reports; ties to caption-DOM robustness (T-24).

### T-28 — Capture composables unit-tested via a synthetic harness

- **MVP choice:** The capture composables `use-subtitle-capture.ts` and `use-hover-to-pause.ts` are unit-tested (mvp-code-qa branch) via a stub-`window`/`document` + mocked-adapter harness (`src/test-utils/mount-composable.ts`), a deliberate relaxation of DD-11's original "DOM-coupled composables are manual-only" stance (Story 1.2 §Testing, Story 1.6 §Testing). The relaxation is narrow: these composables touch the page **only** through the `VideoPlayerAdapter` seam plus `window`/`document` listener registration, so their guard/delegation/timing logic is exercised by capturing the registered handlers and mocking the adapter — **without** simulating YouTube's live DOM (which DD-11 rightly says is infeasible).
- **What we give up:** The harness mounts via a no-op Vue renderer and stubs `window`/`document`, so it does not assert real browser event dispatch, `relatedTarget` bubbling, or `Selection`/`Range` geometry — those remain covered by the per-story manual check on YouTube. A YouTube DOM change is still caught manually (T-18), not by these tests.
- **Full / target approach:** If the synthetic harness drifts from real behavior, lean harder on manual passes, or graduate to a real-DOM runner (happy-dom/jsdom) for these files. The truly DOM-bound code (adapter implementations, Vue components) stays manual/skip per DD-11 — though the Playwright e2e harness (DD-11) now exercises the built extension against page snapshots.
- **Revisit when:** The harness gives false confidence (a bug it can't see ships), or a real-DOM test runner is adopted package-wide.

### T-29 — Per-navigation store; safety via a serialized write-queue

- **MVP choice:** The Phrases store re-creates and re-hydrates per `/watch` navigation; cross-operation safety lives in a serialized write-queue in `cards-repository.ts` (mvp-code-qa, fixing the Story 1.7 review's deferred `hydrate`-vs-save race), not in a single long-lived store. `getAll()` awaits the queue so a fresh `hydrate()` reads the disk only after any in-flight `add`/`remove` lands; `add`/`remove` serialize so concurrent read-modify-writes can't clobber each other. The queue works because the repository module outlives the per-navigation Vue/Pinia re-mount.
- **What we give up:** The store still reads the full card list from disk on every video navigation (small, bounded by the 100-card cap) and there is no live in-memory store shared across mounts — the queue makes that safe but neither cheap nor reactive across tabs (the cross-tab staleness stays an accepted trade-off; real enforcement is the server-side 403, T-48).
- **Full / target approach:** Hoist a single `createPinia()`/store into the persistent content-script module so `hydrate()` runs **once** per page session (not per navigation), and/or add a `storage.watch` listener for live cross-context reconciliation.
- **Revisit when:** A live, long-lived store is needed anyway (ties to T-14, T-26, T-33) — fold the persistent-store refactor in then.

### T-30 — `translations` cache is best-effort on `POST /translate`

- **MVP choice:** The `translations` cache is best-effort on `POST /translate` (Story 2.1, DD §5.4). A cache **read** error falls through to the vendor (still translates) and a cache **write** error is logged but does not fail the request (the translation is already computed and returned) — so a public, paid endpoint keeps working when only the cache DB hiccups.
- **What we give up:** A cache outage silently costs vendor calls (no cache hits) and may translate the same text repeatedly until the cache recovers — extra spend, bounded by the same input cap + vendor spend cap as T-17. A genuine store outage is not surfaced to the client on this endpoint.
- **Full / target approach:** Strict cache-failure → 503 if abuse/spend during a cache outage becomes a concern; `service_unavailable` stays reserved for the auth/cards paths where the store *is* the source of truth.
- **Revisit when:** Translation spend during a cache outage becomes a real problem, or the cache is promoted to a hard dependency.

### T-31 — Cross-origin access via `host_permissions`, not CORS

- **MVP choice:** Backend cross-origin access via `host_permissions`, not CORS on `POST /translate` (Story 2.2). The background service-worker fetch to an origin listed in `host_permissions` is granted host access and bypasses CORS entirely — the backend ships no `Access-Control-Allow-Origin` header on this route. Chosen over adding `cors()` to the backend because it keeps the manifest scoped to one exact origin (NFR16) and requires no backend change.
- **What we give up:** No CORS header on `POST /translate`; a future browser-based client (web app, mobile) that needs to call `/translate` directly would need `cors()` added to the backend route, since `host_permissions` only helps the extension's service worker.
- **Full / target approach:** Add `cors()` to `/translate` when a non-extension browser client needs to call it directly.
- **Revisit when:** A web or mobile client needs to call `POST /translate` from a browser context.

### T-32 — Backend URL via WXT build env; `host_permissions` hardcoded

- **MVP choice:** Backend base URL injected at extension build time via WXT env (`WXT_BACKEND_URL`) (Story 2.2, DD §5.5). `import.meta.env.WXT_BACKEND_URL` is read in `src/lib/config.ts` with a localhost fallback. The manifest `host_permissions` pattern (`http://localhost:3000/*`) is hardcoded rather than derived from the env var — using the `manifest: () => ({...})` function form to read `process.env.WXT_BACKEND_URL` at config time was judged unnecessary overhead for the MVP dev/prod split.
- **What we give up:** The `host_permissions` origin and the runtime `BACKEND_URL` must stay in sync manually when the production URL is set; a mismatch silently blocks background fetches (no CORS error, just a network failure).
- **Full / target approach:** Use the WXT `manifest: () => ({...})` function form to derive `host_permissions` from `process.env.WXT_BACKEND_URL` at build time — eliminates the manual sync.
- **Revisit when:** A production backend URL is known and per-environment `host_permissions` scoping is needed.

### T-33 — Narrow cross-context `local:cards` write race accepted

- **MVP choice:** Cross-context `local:cards` write race between the background worker and the content script is accepted with a narrow window (Story 2.3, AC 8). `cards-repository.ts` serializes writes within one JS context; background worker and content script are *separate* contexts with *separate* `writeChain` instances. Mitigation: the worker calls `update(id, patch)` *after* the network round-trip, not a stale full-array overwrite — the fresh read-modify-write inside `update` shrinks the lost-update window from "the whole network call" to "a few ms." A residual window still exists (no `chrome.storage` compare-and-swap primitive).
- **What we give up:** If the content script saves or deletes a card during those few ms, the worker's write could clobber it; probability is very low in practice (the window is ~1 CPU round-trip vs a 1 s+ network call). No lost cards observed in manual testing.
- **Full / target approach:** A single long-lived store shared across both contexts eliminates the per-context `writeChain` split (ties to T-29, T-14).
- **Revisit when:** The narrow window causes an observable data-loss bug, or the shared-store refactor is scoped.

### T-37 — Profiles auto-provisioned by a DB trigger

- **MVP choice:** Profiles auto-provision via a database trigger, not via an insert in the `confirm-email` handler (Story 3.1, Task 2). `public.handle_new_user()` fires `after insert on auth.users` and inserts a `profiles` row with `subscription_status = 'free'`.
- **Why this way:** The row is always created — even if a future handler misses the insert — and it works automatically for Google OAuth (Story 3.2) with no extra code. Inserting from the `confirm-email` handler would have forced Story 3.2 to duplicate the same logic. This is the canonical Supabase pattern; the DD says "the row is created when the account is provisioned" without prescribing the mechanism — a trigger is the best way to do it.
- **Revisit when:** A different provisioning mechanism is needed, e.g. on a database-provider change.

### T-38 — JWT verification via JWKS (asymmetric keys)

- **MVP choice:** JWT verification via JWKS (asymmetric keys), not via the legacy HS256 shared secret (Story 3.1, Task 0 / Task 5). The project was created recently and uses Supabase's new asymmetric keys (ES256/RS256); `SUPABASE_JWKS_URL` was already in `.env`. `jose` calls `createRemoteJWKSet` once at server start — the key cache refreshes automatically, and no per-request round-trip to Supabase Auth is made.
- **Consequences:** `SUPABASE_JWT_SECRET` is not needed and not stored. On a Supabase key rotation, either restart the server or wait for the jose cache TTL. `jose` covers both verification paths with one library.
- **Revisit when:** If Supabase ever reverts the project to legacy HS256, add `SUPABASE_JWT_SECRET` and switch to `jwtVerify(token, secret)`.

### T-39 — Sign-out revokes only the refresh token

- **MVP choice:** Sign-out revokes only the refresh token; the access token lives until `exp` (Story 3.1, Task 4). `auth.admin.signOut(accessToken)` revokes the session server-side (the refresh token becomes invalid). But the access token stays valid for JWKS verification until it expires — a JWT limitation: no per-request revocation without a round-trip to Supabase Auth. Clearing cards from the cache on sign-out is Story 3.6's concern.
- **What we give up:** After sign-out the access token still lives until `exp` (typically 1 hour). If someone intercepted the token before sign-out, they have up to an hour of access. For MVP: a short `exp` plus trust in HTTPS reduce the risk to an acceptable level. (DD-09 / T-11 cover cache clearing; this row is only about the session.)
- **Full / target approach / revisit when:** If instant invalidation is required (e.g. token compromise) — a token denylist or a shorter `exp`.

### T-40 — `verifyOtp` uses `type: 'email'`, not `'signup'`

- **MVP choice:** `verifyOtp` is called with `type: 'email'`, not `type: 'signup'` (Story 3.1, Task 4). The story spec mentioned `type: 'signup'`, but the Supabase JS SDK docs (checked via MCP) show `type: 'email'` for confirming an email at OTP sign-up. We use `'email'`.
- **What we give up:** A possible incompatibility if Supabase ever introduces a real `type: 'signup'` with different semantics — unlikely.
- **Why it happened:** The story spec was written from outdated or wrong examples; the MCP-first rule caught it.
- **Revisit when:** Re-check the signature via MCP when upgrading `@supabase/supabase-js`.

### T-41 — OAuth uses the implicit flow (PKCE structurally impossible)

- **MVP choice:** OAuth through Supabase works only via the implicit flow (not PKCE), because the backend cannot store a `code_verifier` (Story 3.2, AC6). supabase-js defaults to PKCE: `signInWithOAuth` creates a `code_challenge`, puts the `code_verifier` into the client's storage, and the redirect returns `?code=`, whose exchange requires the same client with the saved verifier. Our backend is created with `persistSession: false` and has no storage between requests — it can never complete the code exchange. The extension does not receive the verifier either. PKCE is structurally impossible. The implicit flow (client created with `auth.flowType: 'implicit'`) is the only option: the redirect returns the tokens directly in the URL fragment (`#access_token=...&refresh_token=...`), and the auth page parses them without a second round-trip. Additionally, the redirect URL is obtained via `browser.identity.getRedirectURL()` — never hardcoded — because Chrome returns `https://<id>.chromiumapp.org/` while Firefox returns `https://<uuid>.extensions.allizom.org/` (different shapes, T-21). Both URLs must be added manually to Supabase's redirect allowlist (a manual step for Lev). If the Firefox redirect cannot be reliably allowlisted due to an unstable UUID — that is a documented limitation.
- **What we give up:** PKCE would require server-side state (storing the `code_verifier` between requests) or delegating the code exchange to a client with persistent storage. There is also no Google-level refresh token (we don't request `access_type: offline`) — we only need the Supabase session.
- **Full / target approach:** Add server-side session storage and move to PKCE; or add a hosted landing page that exchanges the code and returns the session to the extension.
- **Revisit when:** The stateless backend gains persistent session storage, or a landing page appears (ties to T-2).

### T-42 — Password reset returns to sign-in, no auto-sign-in

- **MVP choice:** Password reset returns the user to the sign-in screen instead of signing them in automatically (Story 3.3, AC6). `verifyOtp(type: 'recovery')` returns a recovery session that the backend uses *only* to authorize the immediately following `updateUser({ password })` call on the same client instance (the session is held in-memory even with `persistSession: false`) — after which it is discarded. The HTTP response is `{ ok: true }` and the auth page transitions back to `signin`. The recovery session never leaves the backend and is never forwarded to the worker (no `forwardSession`). The "Reset password" email template (Auth → Email Templates in the Supabase Dashboard) must be switched from `{{ .ConfirmationURL }}` to `{{ .Token }}` — a separate manual step, analogous to T-22 for the signup-confirmation template. For an unknown email, `resetPasswordForEmail` returns success (anti-enumeration, Supabase default) — the route always answers `{ ok: true }`. Supabase returns 422 `same_password` if the new password equals the old one — the backend maps it to `validation_failed` (400) and the front shows "Enter a password different from the current one." (a specific message right in the `handlePasswordUpdate` handler, not via the generic `mapApiError` — rationale: `canUpdatePassword` already filters out Zod format/length errors before the backend call, so `validation_failed` in this handler can only mean `same_password`).
- **What we give up:** The recovery session does not become the user's long-lived session; token ownership stays strictly with the worker, and the only way in remains a normal sign-in.
- **Why this way:** Forwarding the recovery session to the worker would create a second token-transfer path — a violation of the single-point-of-control principle (T-39, T-21). Refs: T-22 (email template with `{{ .Token }}`), T-40 (`verifyOtp` type), T-41 (stateless backend without `persistSession`).
- **Revisit when:** A need appears to auto-sign-in the user after a reset, or the recovery session gains another use.

### T-43 — Card outbox in `local:cards-outbox`; flush-before-hydrate

- **MVP choice:** The outgoing card queue (outbox) lives in `local:cards-outbox`; enqueueing happens directly from the content-script store; the worker flushes it to the cloud **before** refreshing the local cache (Story 3.4, AC4–7, 12). Three key decisions. **(1) Storage:** a `local:cards-outbox` item in `chrome.storage.local` (rather than messaging the worker via `runtime.sendMessage`) — survives forced MV3 worker termination and is recovered at the next `chrome.alarms` wake-up. **(2) Enqueueing:** `outboxRepo.enqueue()` is called directly from `phrases.ts` (the content-script store) on card save or delete — with write-time coalescing: adding "delete id X" while "create id X" is pending cancels both (AC4); no waiting for a worker reply. Accepted limitation: concurrent writes to `local:cards-outbox` from two contexts have a narrow (~a few ms) race window — the accepted T-33 risk, not worth heavy locking for MVP. **(3) Flush order:** the worker performs all accumulated operations (write-up) *before* refreshing the local cache from the cloud (read-down, AC5); if any queued operation failed to send, the cache refresh is skipped so a card deleted offline does not come back via the cloud. Idempotency: `POST /cards` uses `upsert({}, { onConflict: 'id', ignoreDuplicates: true })` — a repeat request with the same id does not overwrite the original `created_at` or translation; `DELETE /cards/:id` on a missing row returns success (AC3). A 401 during flush leaves the operation queued without refreshing the token — that is Story 3.6. RLS is enabled on `videos` and `cards` as an extra defense line, though real per-user isolation is implemented in Node: `user_id` always comes from the `requireAuth` middleware, never from the request body (AC9, T-3). Sync is single-device — no cross-device conflict resolution (T-4, T-14).
- **What we give up:** If the worker dies mid-flush, unfinished queue operations are not lost (they're in `chrome.storage.local`), but the cloud cache refresh is skipped until the next wake-up — cards may briefly display from the local cache only. The narrow enqueue race window (T-33) could theoretically double-send a create/delete under parallel calls from different tabs — unlikely with the current single-content-script architecture.
- **Full / target approach:** A single long-lived store (T-29, T-14) shared between contexts removes the race: all queue operations go through the worker. Stories 3.5 (initial card load) and 3.6 (token refresh, session management) complete the picture.
- **Revisit when:** The enqueue race becomes a real data-loss problem, multiple tabs save concurrently, or cross-device sync is needed (T-4).

### T-44 — First-sign-in upload via a dedicated MergeService

- **MVP choice:** Local cards and settings are uploaded into a new account once, at first sign-in — by a dedicated `MergeService` component, not through regular sync (Story 3.5, AC1–6). `MergeService` is the one-shot companion of the continuous `SyncEngine` (T-43): at sign-in it bulk-uploads all local cards once and softly carries chosen settings into the cloud profile. Key decisions. **(1) Bulk card upload (`POST /cards/bulk`):** one request doing `upsert(rows, { onConflict: 'user_id,platform,video_id,timestamp_seconds,phrase_text', ignoreDuplicates: true })` — cards not yet in the cloud by natural key are inserted as-is (preserving original `id` and `created_at` — reverse-chronological order and identity survive, AC3), and already-existing ones are silently skipped (AC2). For a new account the cloud is empty, so it's a plain insert; a re-run or a second device is a clean no-op (a duplicate matches both the natural key and the primary key `id`). **(2) Soft settings merge (`POST /profile/merge`):** a separate route with a server-side `COALESCE(current, incoming)` per field — only empty (null) profile fields are filled; a value already set in the cloud is kept (AC5). Made a separate route, NOT `PATCH /profile`: fill-empty merging (this story) and normal in-account settings overwrite (Story 3.7) are two different operations, and combining them on one method+path is dangerous (an overwrite would be silently lost whenever a cloud value is already set). One route — one meaning; `PATCH /profile` and `GET /profile` belong entirely to Story 3.7. This is a documented deviation from the story AC5's literal "`PATCH /profile`" wording; the fill-empty behavior itself is fully implemented. `subscription_status` and `stripe_customer_id` are never touched by this route (owned by the webhook, Epic 4). **(3) Once-per-account guarantee (AC6):** a durable list of already-merged `user.id`s in `local:merged-user-ids`; an id is added only after a successful merge, so a failed merge (network/503) is not marked and repeats at the next sign-in or wake-up (AC12). The key is `user.id`, not a single flag: sign out and back into the same account → skip (AC6); a different account on the same device → a correct merge. **(4) Overlap with the outbox:** anonymous saves already put `create` operations into `local:cards-outbox` (T-43), so at first sign-in the same cards are uploaded both in bulk (`MergeService`) and one-by-one on flush (`SyncEngine`). Both paths are idempotent; no duplicates result (AC4). Decision: do NOT clear the queue — repeated `POST /cards` are cheap no-op upserts (≤100). `MergeService` runs only in the worker (the token owner, NFR13), triggered on the `auth/session-established` message before steady-state sync; it reads local cards and settings directly (they are not secret, T-26).
- **What we give up:** A failed merge leaves cards local-only until the next sign-in/wake-up (no data loss — they're in the local cache and the queue). The soft settings merge only matters in the multi-device case: for a new account the cloud settings are empty, so "fill empty" and "overwrite" give the same result — it's collision insurance, not the normal path.
- **Why this way:** A combined `PATCH /profile` with `COALESCE` semantics would have become a hidden bug in Story 3.7 (a real settings change silently ignored). Transparent token refresh on 401 is Story 3.6 — intentionally absent here. Refs: T-14 (SyncEngine/MergeService split), T-43 (queue), T-37 (profile auto-created by trigger → always an UPDATE), T-3 (per-user isolation in Node; RLS as an extra line). No table migration: the `profiles` columns and the `cards` unique key already exist; the only DDL is the `merge_profile_settings` SQL function (migration `004`).
- **Revisit when:** Cross-device conflict resolution is needed (T-4), a server-side card limit lands (Epic 4 — since done, T-48/T-57), or the settings overwrite is folded into a shared route with Story 3.7.

### T-45 — Transparent session refresh; panel-only auth entry

- **MVP choice:** Transparent session refresh, and sign-in/out through the panel (Story 3.6). Two parts. **(A) A single path for all tokened requests in the worker** (`authed-request.ts`): the token is attached and 401s are handled in ONE place, not per client. On a 401 the worker calls `POST /auth/refresh` (refreshing the access token through Node — the extension never refreshes against Supabase itself), then retries the original request EXACTLY once. Three outcomes — and distinguishing them is the entire sign-out logic: **(1) refresh succeeds** → the user notices nothing; **(2) the refresh server is unreachable (no network / 503)** → NO sign-out; keep working on the local cache and try again later; **(3) the refresh token is definitively rejected (revoked/expired), or the retry 401s again** → sign out, as with an explicit "Sign out": clear the local card cache, the panel empties, show an unobtrusive sign-in prompt. Rejection vs unavailability is distinguished server-side by the error's *type*, not its text: a network/retryable failure or a 5xx from Auth → 503 (`service_unavailable`, keep working on cache); any other auth error (4xx — token invalid/revoked/expired) → 401 (`unauthenticated`, sign out). The default for an unrecognized auth error is "rejection" (401), not "unavailability": mistaking a rejection for unavailability means looping forever refreshing a dead session, whereas a genuine transient failure is still caught by the network/5xx check. **Concurrent 401s** are served by one refresh: the first request starts it, the rest await the same result (the promise is held in a worker module variable) — parallel refreshes never happen. Supabase rotates the refresh token on every refresh by default, so the whole new session is stored (both the access token and the new refresh token). One worker sign-out route serves both explicit and involuntary sign-out; the merged-account list (`merged-user-ids`) and the outbox are NOT touched at sign-out. **(B) The panel is the single entry point into the account** (the popup was deleted, DD-09). The panel learns session state not from storage but by asking the worker `auth/get-session`, which returns only a sanitized view `{ signedIn, email, isPro }` — tokens never leave the worker (NFR13). Normally pull-only (on open, after sign-out, after sign-in); the single exception is one `auth/session-changed` message from worker to page, because involuntary sign-out happens asynchronously inside the worker and the panel must not read session storage directly. **Two sequencing decisions vs Story 3.7:** (1) the pro badge is structurally built, but a signed-in user always saw the free state until Story 3.7 wired the real `subscription_status` from `GET /profile` (done — T-46); (2) a minimal account Pinia store (`signedIn/email/isPro/prompt`) was introduced here and extended by 3.7 — the same "build the seam, the next story fills it" move as `profiles-repository` in Story 3.5.
- **What we give up:** Refresh is reactive — only on an actual 401, not proactively near expiry (deliberate; no extra complexity reconciling concurrent proactive refreshes). On involuntary sign-out, operations left in the queue belong to the signed-out session — they go out at the next sign-in; operations bind to the user via the new token, so an accidental send is harmless. The browser-toolbar icon now does nothing (it has no popup).
- **Full / target approach:** Reactive + proactive refresh near expiry; a separate long-lived content-script store if needed; optionally `GET /auth/session` as an HTTP route — deliberately NOT built: the worker owns the session locally, so an HTTP route would be dead code.
- **Revisit when:** Refs: T-44 (`MergeService` — the worker as token owner), T-26 (local reads direct; network and tokens in the worker), T-3, T-38.

### T-46 — Settings/subscription sync via `GET`/`PATCH /profile`; data-driven pro

- **MVP choice:** Settings and subscription sync with the cloud via `GET`/`PATCH /profile`; offline is read-only; the card limit and "pro" flag became data-driven (Story 3.7). Five decisions. **(1) `GET`/`PATCH /profile` is a plain overwrite, separate from the fill-empty `POST /profile/merge` (T-44).** `GET` reads settings + subscription in one query scoped by `user_id`; `PATCH` overwrites ONLY the two settings (`native_language`, `hover_to_pause`). One route — one meaning: first-sign-in merging (fill empty) and in-account editing (overwrite) are deliberately not combined. No migration — the `profiles` table already has all columns (T-37); this is a plain `select`/`update`, not an RPC (the RPC was needed only for the merge's `COALESCE`-onto-itself). **(2) The worker's profile cache is the offline read source (AC2).** The last successful `GET /profile` is stored by the worker in `local:profile-cache` (sanitized — no tokens, NFR13); when the backend is unreachable the panel shows settings and subscription from the cache, not an empty/unknown state. The cache is cleared at sign-out alongside the card cache — otherwise another account on the same device would see the previous user's subscription/settings (AC8). **(3) The "offline" signal for the read-only rule (AC4) comes from request outcomes, not `navigator.onLine`.** The worker sets `editable=false` only when `GET`/`PATCH /profile` itself failed with a network error/503. `navigator.onLine` reports the network adapter, not backend availability, and lies (captive portals; backend down on a live LAN). The network/5xx-vs-auth-rejection classification from T-45 is reused. An anonymous user is always editable (settings are local). **(4) The card limit is computed once server-side in `GET /profile`** (`active` → unlimited/`null`, else `100`, DD §6) and held in the account store (`cardLimit`) — at 3.7 time, enforcement still ran on `FREE_CARD_LIMIT` because becoming `active` was impossible before Epic 4 (no payment path); wiring unlimited then would have been dead code. (Story 4.2 later wired the effective limit and the server-side 403 backstop — T-48.) The store just HELD `cardLimit` for AC1. **(5) The "pro" flag (`isPro`) became data-driven from the cached `subscription_status`** (`active` → pro) — replacing 3.6's hardcoded `false`. For a registered user, cloud settings are the source of truth; their edits are NOT written to `local:settings` (which keeps the anonymous/last-local values for a future merge and for signed-out mode). The settings store branches on signed-in state (from `profile/get`) so it works identically with and without a session, and the effective values (for translation §4.6 and hover-to-pause §4.1) are always populated. Implementation detail: the account store and the settings store each pull `profile/get` independently (one request each) — one extra `GET /profile` per panel load, but each store is self-sufficient and correct regardless of call order.
- **What we give up:** After signing out the user sees their last LOCAL settings, not the cloud ones (signed out = anonymous mode) — acceptable. A panel load fetches the profile twice — a cheap extra `GET`. The pro badge became observable only once Epic 4 provided a payment path.
- **Alternatives rejected:** Extending `SessionView` with subscription fields to pull the profile once — would couple the two stores' call order; self-sufficiency was chosen at the cost of one request. Wiring `phrasesStore` straight to `authStore.cardLimit` — inert without the server backstop and a pro path (both landed in 4.2, T-48). Refs: T-45, T-44, T-26, T-3, T-38.
- **Revisit when:** Cross-device settings sync with conflict resolution appears (currently last-write-wins, T-4).

### T-47 — Stripe webhook is the ONLY write path for `subscription_status`

- **MVP choice:** The subscription is updated by one inbound webhook, `POST /webhooks/stripe` — the ONLY write path for `subscription_status`; the client never writes it (Story 4.1, backend-only). Five decisions. **(1) One write path, authenticated by the Stripe signature.** The route is public (no session token) and identifies the sender not via `requireAuth` but via the Stripe signature over the RAW request body. The new repository methods (`setSubscriptionByUserId`, `setSubscriptionByStripeCustomerId`) are reachable only from `SubscriptionService`, and that only from this verified webhook; `PATCH /profile` and the merge still write only `native_language`/`hover_to_pause` — the 3.7 rule (the client cannot write the subscription, T-46) stands. Writes use the shared service-role client (bypassing RLS — exactly what a trusted webhook needs), not the per-operation auth factory. **(2) Which user.** On the first payment (`checkout.session.completed`) the user comes from `client_reference_id` (Story 4.2 puts the `user_id` there when opening the payment link), and `stripe_customer_id` from `session.customer` is saved on the profile then — the key for all later events. Later events (`customer.subscription.updated`/`.deleted`) find the user by the stored `stripe_customer_id` (DD-06, §5.3). A payment counts only for a "subscription"-mode session in a paid state (or "nothing to pay" — a trial): the event fires at session completion, not at charge time, so a delayed payment activates the subscription later via a separate `checkout.session.async_payment_succeeded` event (review fix 2026-07-07). `client_reference_id` is additionally validated as a UUID, and whether a profile was found is checked by the affected-row count: an unknown or malformed identifier is a data mismatch (log + 200), not a failure. A repeat purchase by the same user overwrites `stripe_customer_id` with the new Stripe customer — the old, still-billing subscription would be left an "orphan", so such a replacement is logged as a distinct warning for manual reconciliation in the Stripe dashboard. **(3) Stripe status → ours.** `active`/`trialing` → `active`; `past_due`/`unpaid` → also `active` — access is NOT cut while Stripe retries the charge (dunning); `canceled`/`incomplete_expired` → `canceled`; `paused` (trial ended, no payment method added) → also `canceled` — otherwise an ex-trial user would keep full access forever (review fix 2026-07-07); `incomplete` (first charge not yet through) → write nothing, so the real status isn't clobbered; any unknown status → write nothing, but log it. The mapping is a pure function with a tagged result, so a write on `incomplete` physically cannot happen. **(4) Redelivery is safe (idempotent, AC4) without an event journal.** The profile row always exists (trigger T-37), so every write is a deterministic `UPDATE` overwrite: replaying the same event yields the same row state. No "processed events" table for MVP. **(5) Three failure classes are not confused (AC5/AC12).** Bad/missing signature → 400, no retry (`validationFailed` from the verifier). Transient store failure → 503, Stripe redelivers (`serviceUnavailable`). But "user not found" (unknown `client_reference_id`/`stripe_customer_id`) is a data mismatch a retry cannot fix → log + 200. The same class covers NON-RECOVERABLE database errors (unique violation, bad value format — Postgres class 22/23 codes): redelivery would reproduce the same error, so log + 200 rather than a 503 loop lasting days (review fix 2026-07-07). Two more subtleties: the body is read strictly via `c.req.text()` (never `c.req.json()` — re-serialization breaks the signature), and the global 16 KB body limit is exempted for EXACTLY the `/webhooks/stripe` path (not the whole prefix — a future webhook must not silently lose the cap), with its own 1 MB limit, because real Stripe events are often larger than 16 KB and would otherwise be rejected before the handler and redelivered forever. The Stripe SDK is confined to one boundary file, `providers/stripe-webhook-verifier.ts`; the route and service don't import it and are tested on mocks without a real secret or network. No Zod schema for the webhook body: validation here is the signature check plus the SDK's typed `Stripe.Event`; a hand-rolled Zod model of Stripe's huge event object is brittle and impractical — only the extracted `client_reference_id`/`customer` fields are checked.
- **What we give up / deferred:** Only `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` env vars were added (deploy fails fast without them, AC11 verified live); `STRIPE_PORTAL_RETURN_URL` was deliberately deferred to Story 4.3 (adding it then would have broken the current deploy for an unused variable — since added, T-49). **Deferred: protection against out-of-order / replayed-from-the-past events.** Stripe can deliver events late or out of order; without an event-time comparison an old `active` can theoretically overwrite a newer `canceled`. A special case of the same race: on a first purchase, `customer.subscription.deleted` (buy then cancel immediately) can outrun `checkout.session.completed` — the cancellation lands in "unknown customer → 200" and is lost; the user stays `active`. Both cases are accepted as-is for MVP (review decision 2026-07-07) — the window is narrow, and a future `event.created` / processed-event-id check closes both at once (see DW-44). The unique partial index `profiles_stripe_customer_id_key` on `stripe_customer_id` (migration `005`) was chosen for lookup speed and the "one profile per Stripe customer" guarantee — the DDL was applied to the live database 2026-07-03 via MCP with Lev's approval and verified via `pg_indexes`; the code is correct even without the index.
- **Alternatives rejected:** Writing the subscription via the same `PATCH /profile` — would open a client write path, directly violating 3.7 AC5. A processed-events table for strict idempotency and ordering — overkill for a deterministic overwrite on an always-existing row; deferred. Refs: T-46 (3.7 made `subscription_status` readable and drive `isPro`/`card_limit`; THIS webhook makes that data-driven state finally reachable: as soon as it writes `active`, the same `GET /profile` returns `card_limit: null` + `isPro: true` with no extension change), T-5 (no archive/grace on cancel), T-3, T-38, T-37.
- **Revisit when:** Out-of-order event protection (`event.created` comparison, DW-44) and, if needed, cross-device subscription sync. (Story 4.2 added the payment path + card-limit backstop — T-48; Story 4.3 added the Customer Portal — T-49; cancellation events from the portal are handled by THIS webhook.)

### T-48 — Payment path, server-side limit backstop, limit wired to subscription

- **MVP choice:** The payment path + a server-side limit backstop + wiring the limit to the subscription (Story 4.2) — the client and server pieces that lead the user to the 4.1 webhook and hold the limit until they pay. Five decisions. **(1) "Go Pro" opens a prebuilt Stripe Payment Link; ONLY the worker assembles the URL.** The panel has an "Upgrade" button (for anonymous and free users — under the counter and next to the limit notice) and a live "Go Pro" row in the account menu; both send the worker an `upgrade/start` message. The user's id lives only in the worker-held session (NFR13) — the sanitized `SessionView` the panel sees contains no id — so the worker builds `${STRIPE_PAYMENT_LINK}?client_reference_id=${user.id}` and opens the tab itself (`browser.tabs.create`, an external URL, no new manifest permission). On the first payment the 4.1 webhook picks up this `client_reference_id` (T-47). **(2) Continuation for a signed-out user — a one-shot in-memory intent per tab (Lev's decision, 2026-07-07).** If "Upgrade" is clicked without a session, the worker opens the sign-in page (no session yet, so the link cannot be built), and the initiating panel sets a "wanted to pay" flag in memory (`pending-upgrade.ts` module). When the already-existing `auth/session-changed` broadcast arrives after sign-in, the panel repeats `upgrade/start` EXACTLY once and clears the flag. The flag lives in one tab's content-script context: it survives Vue re-mounts across YouTube-internal navigation and is lost on a full reload or tab close. A worker-held intent with a TTL was rejected deliberately — no point building state that then needs cleaning. **Accepted residual case (code review 2026-07-07, Lev's decision):** because the flag survives YouTube-internal navigation, if a signed-out user clicked "Upgrade", abandoned the sign-in WITHOUT logging in, and later signed in in the same tab for another reason — the abandoned intent will open the payment tab once. Deliberately NOT defended against: what opens is Stripe's payment page, not a charge (nobody pays without entering a card and confirming); the worst case is one extra closable tab; any guard (an intent lifetime, reset-on-return) adds a heuristic with its own failure mode or races a legitimate continuation — disproportionate for a rare, harmless case. (The earlier wording "a stale intent will never open checkout" was wrong for YouTube-internal navigation — corrected.) **(3) The payment-link URL is a public build variable; its absence fails the action loudly, not silently.** `STRIPE_PAYMENT_LINK` is read from `import.meta.env.WXT_STRIPE_PAYMENT_LINK` in `lib/config.ts` (the `WXT_` prefix, single access point — like `WXT_BACKEND_URL`, T-32). Payment links are safe to hand to the client (all trusted work is done by the webhook + signature). Unlike `BACKEND_URL` (which has a localhost default), a payment link has NO meaningful default: if empty, the worker does NOT open a broken tab — it answers `unavailable` and the panel shows an unobtrusive error. The repo has no `.env` file — the deploy sets the variable (like `WXT_BACKEND_URL`). **(4) The effective limit is finally wired to the subscription — but anonymous users stay capped (the hook deferred from T-46).** `phrasesStore` no longer hardcodes `100` into `count`/`remaining`/`atLimit`/the `save()` precheck: the effective limit = `authStore.isPro ? Infinity : FREE_CARD_LIMIT`. The key is `isPro` (`signedIn && subscription_status === 'active'`), NOT `cardLimit ?? Infinity`: an anonymous user has `cardLimit = null` (the signed-out default) but must stay under the 100 limit. Unlimited is pro-only; anonymous, free, and canceled stay at 100. One value in one place feeds both display and precheck. The counter, the limit notice, and the "Upgrade" button are shown only when `!isPro` — a pro has none of them (AC7 "they disappear" = this gate flips after `refresh()`). **(5) A server-side `POST /cards` backstop (403 `limit_reached`) that doesn't break idempotency.** The check lives in `cards-service.create`, independent of the client precheck. The derived `card_limit` comes from `ProfilesService.getProfile` (`active → null`/unlimited from the single source — no second hardcoded 100); the card count via the new `CardsRepository.countByUser`; ownership of a specific card via the new `existsForUser`. A 403 is returned ONLY when not-pro AND `count >= limit` AND the user doesn't already have this card: re-saving an already-stored card is an idempotent `UPDATE` no-op (Story 3.4), not a new row, so even exactly at 100 such a re-save is NOT 403'd (AC13). `limitReached` is thrown OUTSIDE the count's try/catch so this intended domain error becomes a 403 rather than drowning in the 503 storage wrapper; a failure of the precheck itself (a transient profile/count read) is a 503, not a limit refusal. **Bulk `POST /cards/bulk` NOW enforces the limit too (closed 2026-07-22, see T-57).** Previously bulk checked only the request-array length (`MAX_BULK_CARDS` → `validation_failed`/400) and did not look at the cloud total — a consciously accepted gap (the epic required the backstop only on `POST /cards`). Now `bulkCreate` also holds `card_limit`: it keeps already-existing cloud cards and fills the free slots with the newest incoming ones. **Reconciling a locally-saved card on a 403 — align with the server (Lev's decision, 2026-07-07, replacing the earlier "keep it locally" plan).** Originally the rejected card was to stay local plus a separate "cloud save blocked" notice. The code review found an architectural leak: suppressing the cache refresh saved the card only for THAT sync pass — on the next tick (queue empty) the authoritative cloud list silently wiped it anyway, and the same operation would not re-upload by itself after going Pro. So the simple, correct decision: **the server is the single source of truth for the card list.** On a 403 `limit_reached` the operation is removed from the queue (a 403 is not transient; retrying is pointless), but the pass is NOT treated as failed and the cache refresh is NOT suppressed — on the contrary, the pass pulls the cloud list: the local list converges to the server's, the rejected card naturally disappears, and the local count becomes equal to the true server count → `atLimit` engages → the STANDARD limit notice and "Upgrade" button appear (AC2/AC6). No orphaned local-only state remains, so there's nothing to wipe later. As a consequence a redundant parallel path was removed entirely: the `cloudLimitReached` flag, the `cards/limit-reached` message/broadcast and its handler — the separate "cloud" notice existed precisely for the unaligned state that no longer exists. The client still recognizes `limit_reached` end-to-end (`CardApiErrorCode` + `parseErrorCode`, else it would fall to `internal`) — enough to remove the operation and let the pass align. **There is NO instant "paid → Pro" push:** activation is out-of-band (the user pays in another tab; the webhook writes the row seconds-to-minutes later), so pro shows up on the next `GET /profile` re-read. That fires on the natural "came back to the extension" moments: on the re-mount when navigating to another YouTube video AND (AC16 decision, 2026-07-07) when the tab returns to the foreground — a single seam, `lib/profile/use-foreground-refresh.ts`, listens to `visibilitychange` + `window focus` (the latter covers the two-windows-side-by-side case that `visibilitychange` misses) and coalesces double fires into one request. That is exactly the "paid in the adjacent tab → came back to YouTube" flow. The trigger deliberately lives in ONE file: a webhook→extension channel and bounded post-click polling are NOT built (consciously deferred, 4.3 candidates) — when the "when to re-read" mechanics change, only this seam is edited, not listeners scattered across components. Collapsing/expanding the panel does NOT re-read the profile (it's just a CSS change).
- **What we give up:** After a successful payment the panel shows Pro not instantly but at the next profile re-read (tab returning to the foreground via `visibilitychange`/`focus`, or navigating to another video) — acceptable for MVP; if the user returns immediately, the webhook may not have written `active` yet, and pro appears on the following return. The rare 403-after-local-save case (a signed-in free user exactly at the server's 100, with fewer locally — a cross-device desync) aligns to the server: the rejected card is removed when the cloud list is pulled, the local count becomes the server's 100, and the standard limit notice + "Upgrade" appear (server = single source of truth for the card list). The Pro badge and the lifted limit are observable only after a real payment.
- **Alternatives rejected:** Assembling `client_reference_id` in the panel — the id never leaves the worker per NFR13, so the worker builds the URL. Storing the payment intent in the worker with a TTL — rejected for self-limiting simplicity (no stale state to clean). Keying unlimited off `cardLimit` — an anonymous user has `null`; `isPro` was used. The server backstop reuses `ProfilesService` (the single source of the derived limit) rather than hardcoding 100 a second time. Refs: T-46 (where `cardLimit`/`isPro` became data-driven and wiring `phrasesStore` + the server backstop were EXPLICITLY deferred to here), T-47 (the 4.1 webhook this story feeds `client_reference_id=<user_id>`), T-5 (no archive/grace on downgrade — cards above 100 stay viewable, new saves above 100 are blocked, which is exactly the free-tier behavior once the effective limit is wired), T-32 (the `WXT_` build-variable pattern), T-20 (Customer Portal → Story 4.3).
- **Revisit when:** Later — webhook out-of-order protection (T-47, DW-44) and cross-device subscription/limit sync. (Story 4.3 added the Customer Portal and turned "Go Pro" into "Manage subscription" for pro users — T-49; the bulk-limit gap was closed 2026-07-22 — T-57.)

### T-49 — Customer Portal: `POST /billing/portal` mints a link, writes nothing

- **MVP choice:** Self-service subscription management and cancellation via the Customer Portal — `POST /billing/portal` only creates a link and writes NOTHING; the downgrade to free is an already-built chain that we only VERIFY (Story 4.3, closes Epic 4). This is the last and deliberately tiny story of the epic: Stripe owns the billing UI (DD-06, T-20), so we merely hand out a link to its page. Decisions. **(1) The new `POST /billing/portal` route — tokened, strictly for its caller, and it writes nothing.** The route mirrors `/profile` and `/cards`: `requireAuth` on the whole group, `userId` taken from `c.get('userId')` (from the verified JWT), NEVER from the body — the body is an empty `{}` and is not parsed (you cannot open someone else's portal). The service resolves `stripe_customer_id` only by that `userId`, creates a Customer Portal session, and returns its one-time `url`; the extension opens it in a new tab. Cancellation itself requires NO new server code: the user cancels inside Stripe's portal, Stripe sends `customer.subscription.deleted`/`.updated`, and the existing 4.1 webhook (T-47) catches it, setting the status to `canceled`. **(2) `stripe_customer_id` remains webhook-owned and server-internal — it is never returned to the client (NFR13).** The new repository method `getStripeCustomerId(userId)` (a plain `select('stripe_customer_id').eq('user_id', …).single()` on the shared service-role client) is consumed ONLY by `BillingService`. `GET /profile`/`GetProfileResponse` are NOT extended — the client needs the ready portal `url`, not the raw Stripe customer id. The profile row always exists (trigger T-37), so a `null` column = "never subscribed" → 404, not "no row". No migration — the column and the unique partial index have existed since 4.1 (T-47, migration `005`, verified via MCP). **(3) The Stripe SDK is locked in one provider boundary (AC9), as in 4.1.** The `stripe.billingPortal.sessions.create({ customer, return_url })` call lives ONLY in the new `providers/stripe-billing-portal.ts` — exactly like `constructEvent` in `stripe-webhook-verifier.ts`. The route and service depend on interfaces (`BillingService` → `BillingPortalProvider` + `ProfilesRepository`) and are tested on mocks with no real SDK, secret, or network. The SINGLE `stripe` instance from `index.ts` is reused — no second client. **(4) Three failure classes are not confused (the same discipline as 4.1/T-47).** No `stripe_customer_id` → `notFound` (404), thrown BEFORE any Stripe call and OUTSIDE the storage-read try/catch so it can't drown in a 503. A transient profile-read failure → `serviceUnavailable` (503, retryable). A failure of Stripe itself creating the session (network, or — importantly — the portal not activated in the dashboard) → also 503 (transient/external, the client can retry), not 404. **(5) `STRIPE_PORTAL_RETURN_URL` finally added to the fail-fast config** (the variable deliberately deferred from 4.1, T-47). Without it the deploy fails at startup (verified live), like the other two Stripe variables. Its VALUE is a deploy decision: a public `https://` address is mandatory (Stripe rejects non-http, and a `chrome-extension://` page can't be used); the extension has no hosted page of its own, so **`https://www.youtube.com` was chosen** (Lev's decision, 2026-07-08) — the user returns to YouTube, where the extension lives. The repo has no `.env` file — the deploy sets the real value (like `WXT_BACKEND_URL` and the Stripe secrets). **Deploy precondition (Lev's manual step):** the Customer Portal must be activated and configured in the Stripe dashboard (test sandbox), otherwise `sessions.create` fails — the analogue of 4.2's "live payment in test mode". **(6) The client "Manage subscription" item is pro-only, and therefore minimal (AC13/AC14).** The account-menu item in the panel shows ONLY when `authStore.isPro` (replacing the "Go Pro" row activated in 4.2; when a cancellation flips `isPro` to false, the same gate brings "Upgrade"/"Go Pro" back without a reload). Since the item is visible only to a signed-in pro, no signed-out continuation (as in 4.2) is needed, and no new client variable either (the URL is minted by the server — no `STRIPE_PAYMENT_LINK` analogue). The worker sends `POST /billing/portal` through the same refresh-aware `runAuthorized` path, so a mid-flight 401 transparently refreshes the token and retries once. A 404 response (a rare edge for a pro — a data desync or a cancellation racing the click) becomes an unobtrusive notice, not a broken tab. New client files: `billing-message.ts` and `billing-api.ts` (mirrors of `upgrade-message.ts`/`profile-api.ts`); `not_found` was already whitelisted in `parseErrorCode` (4.2) and passes through. **(7) The downgrade to free is VERIFIED, not rebuilt (AC4–AC7).** No new code makes cancellation effective: the chain already exists — the 4.1 webhook sets `canceled` → 3.7's `GET /profile` returns `card_limit: 100` + `isPro: false` → 4.2's effective limit and the server-side 403 backstop re-cap at 100 → the panel swaps "Manage subscription" for "Upgrade" → the `use-foreground-refresh` seam (4.2) surfaces it at the next return to the YouTube tab. Cards above 100 stay viewable and replayable; nothing is archived or deleted (T-5).
- **What we give up:** `STRIPE_PORTAL_RETURN_URL` is now mandatory — forgetting it on deploy = a startup failure (which IS the fail-fast contract). A portal not activated in the Stripe dashboard yields a 503 on the "Manage subscription" click — the precondition is Lev's manual step (Task 7). Cancellation is reflected not instantly but at the next profile re-read (the same `use-foreground-refresh` seam as 4.2's "paid → pro") — acceptable for MVP. The downgrade relies on the existing 4.1+3.7+4.2 chain — if that chain has a hidden defect, this story neither adds nor fixes it; hence Task 7 (a real cancellation in Stripe test mode) is the true acceptance gate (passed live 2026-07-08).
- **Alternatives rejected:** Building an in-extension cancel/invoices UI — rejected: Stripe owns it (DD-06, T-20); we only open its page. Passing `stripe_customer_id` to the client and building the link there — forbidden (NFR13): the id never leaves the server; the server creates the link. Adding a shared `{ url }` response type to the `shared` package for symmetry — deliberately NOT added, to avoid a `shared` rebuild (the client reads `.url` locally). A deep link straight to cancellation (`flow_data`) — out of scope; we open the portal home page. Refs: T-20, T-47, T-48, T-5, T-32.
- **Revisit when:** **Closes Epic 4.** Later, if needed: a deep link straight to cancellation (`flow_data`), bounded polling/push for instant cancellation reflection instead of the single foreground-return seam, webhook out-of-order protection (T-47, DW-44), and cross-device subscription/limit sync.

---

## Redesign-scope trade-offs (decided 2026-07-13)

Deliberate cuts to the **UI/UX redesign** scope — the minimalist design captured in `docs/mvp/ux.md` + the `dd/minimal-design-*.html` mockups. Decided with Lev on 2026-07-13 while planning the redesign as an extension of the MVP stage (docs go into `docs/mvp/`, not a new `release/` stage). These items appear in the mockups (or are known future ideas) but are **out of this redesign pass**. T-52–T-53 are mirrored in `srs.md` §1 "Out of scope" (DOC_RULES rule 10); T-50/T-51 were closed by Epic 9 on 2026-07-23 and left that list.

### T-50 — Dashboard is out of this pass *(closed 2026-07-23 — built by Epic 9, Story 9.2)*

- **Redesign choice:** The dashboard — an entry into the cards when no video is open (a tab at the edge of the YouTube home feed, `minimal-design-dashboard.html`) — is not built. The cards panel stays bound to the video watch page.
- **What we give up:** The user cannot open their collection from the YouTube home feed — only while on a video page.
- **Full / mockup approach:** A separate dashboard surface over the home feed + the "short counter" for large numbers (1.2k/15k), as in the mockup.
- **Revisit when:** ~~As a separate pass after the base redesign, or in the points-of-parity layer.~~ **Closed:** shipped as SRS §4.14 / UX-DR-18 / DD-19 (Epic 9, Story 9.2) — with one refinement over the original row: the tab lives on **all** no-video `www.youtube.com` pages (home, search, channels, feeds), not the home feed alone.

### T-51 — Light/dark theme is out of this pass *(closed 2026-07-23 — built by Epic 9, Story 9.1)*

- **Redesign choice:** The theme toggle for page-level surfaces (cards panel, dashboard, info, recommendations) from the mockups is not built. Everything over the dark video (player, subtitles, popup) is always dark anyway — that does not change.
- **What we give up:** The plugin's page-level surfaces do not adapt to YouTube's light/dark theme — one fixed look.
- **Full / mockup approach:** A full pass over all page-level screens with theme switching + a "theme" button, as marked in the mockup map (`docs/mvp/ux.md` §3).
- **Revisit when:** ~~The same later pass as the dashboard (T-50).~~ **Closed:** shipped as SRS §4.15 / UX-DR-17 / DD-18 (Epic 9, Story 9.1) — with one refinement over the mockups: no "theme" button of our own; the theme **follows YouTube's** automatically (Lev's decision, 2026-07-23). The over-video always-dark rule is unchanged; the settings window over the player stays dark, and switches theme only on the dashboard.

### T-52 — Microphone deferred

- **Redesign choice:** Any pronunciation/speak-aloud features using the microphone are out of this pass (confirmed in the 2026-07-13 discussion). The karaoke word highlight is unrelated to the microphone — it follows the video's audio, not the user's voice.
- **What we give up:** No checking of the user's own pronunciation by voice.
- **Full / mockup approach:** The microphone feature per a future design — the current mockups don't contain it yet.
- **Revisit when:** As a separate pass after the base redesign.

### T-53 — No auto-starting repeat or timing calibration; Loop/replay are user-triggered buttons

- **Redesign choice:** Replay and Loop are plain user-triggered buttons, with no automatic start and no start-moment/timing calibration. The buttons themselves are full-featured: **Play again** plays the phrase/line once and pauses; **Loop** honestly repeats it hands-free until the user stops it (AC-65, shipped with a silent gap between iterations). *(Reworded 2026-07-23: the original row over-cut — "plays once more, no hands-free loop" contradicted AC-65 and the shipped Loop; only the auto-start and calibration were actually given up.)*
- **What we give up:** Nothing repeats without the user pressing a button first, and there is no tuning of where the repeat starts — the segment bounds come straight from the subtitle timing.
- **Full / mockup approach:** Auto-repeat that starts itself, with start-moment calibration, per the full vision.
- **Revisit when:** When auto-repeat becomes a priority (tied to precise subtitle timing — redesign track B).

### T-54 — Subtitle-strip virtualization deferred

- **Redesign choice:** Strip virtualization deferred (decided with Lev 2026-07-15) — the strip keeps all of the video's transcript lines in memory at once and renders them as plain DOM nodes; no "visible window + buffer" slicing with unloading of the invisible part. On normal videos this is unnoticeable and works.
- **What we give up:** On multi-hour videos (long lectures, stream recordings) memory and the number of DOM nodes for the strip grow linearly with the line count — a theoretically noticeable load; no effect on typical videos.
- **Full / mockup approach:** Virtualization: keep the whole transcript as data but render only the visible lines plus a small buffer above/below in the DOM; reuse nodes on scroll (feasibility §6, memory note). A defensive history cap (40k words / 5k cues) was added in Story 7.2.
- **Revisit when:** Complaints about memory/lag on long videos appear, or in the subtitle-polish pass after the base redesign.

### T-55 — Middle floor layer (DOM caption-time source) deferred

- **Redesign choice:** The middle floor layer (the DOM source of subtitle appearance times) is deferred (Epic 7, Story 7.3). Of the three-layer floor `json3 (per-word karaoke) → DOM source (line-level strip) → native captions`, layers 1 and 3 are built. The middle layer — building a line-level strip from the TEXT of the native caption line when json3 is unavailable (no json3 track, a track served from cache without a fresh request, an XML track) — is NOT built (the feasibility study itself marked it "PROPOSED, NOT built"). The "never worse than native" guarantee is fully intact: without json3 the floor immediately yields the native line (layer 3); the strip simply doesn't draw — the user sees YouTube's normal captions, as before. So the middle layer is an ENHANCEMENT (our strip on non-json3 tracks too), not a safety layer. Deferred deliberately: technically coherent (the native line can be read even at `opacity: 0` — the DOM stays alive), but it requires changing the semantics of `captured` (words→cues, touching the banner/hint/floor), coordinating two sources (json3 priority, incremental appends from the DOM), and e2e coverage for "live-appearing" captions that the harness cannot fully reproduce — a sizeable chunk of new code with risk at the tail of a big redesign, while the safety guarantee is already in place.
- **What we give up:** On tracks without json3 (some manual/old subtitles, cache-served tracks) the plugin shows YouTube's ordinary native line instead of its own strip — no karaoke, scroll-back history, or capture-from-strip on those videos. On the vast majority of videos YouTube serves json3 (auto-subs), where everything works.
- **Full / target approach:** Build the DOM source: a `MutationObserver` on `.ytp-caption-window-container`, stamping `{text, appearance time}` into line-level cues, feeding the store only when json3 didn't arrive; switch `captured` to `cues > 0`; e2e via mutating the caption-window text + stepping the clock.
- **Revisit when:** A need appears for the strip/karaoke on non-json3 tracks, or in the subtitle-polish pass after the base redesign.

---

## QA-pass & polish trade-offs (2026-07-21 – 2026-07-22)

Trade-offs and decisions from the post-Epic-4 QA pass over the redesign and the pre-release polish.

### T-57 — Bulk-upload limit enforcement: "keep the newest"

- **Choice:** Limit enforcement on the first-sign-in bulk upload — "keep the newest" (closes the T-48 gap). At first sign-in `cards-service.bulkCreate` no longer uploads everything: it takes `card_limit` (the same derived source as the single `POST /cards`), leaves cards already in the cloud untouched, and fills the free slots with the newest incoming cards by `created_at` (`selectBulkCardsWithinLimit`); the rest are not inserted. The client sends the newest `MAX_BULK_CARDS`. The `FREE_CARD_LIMIT`/`MAX_BULK_CARDS` constants were hoisted into `shared` — one source, so the schema's `maxLength` can't silently truncate the merge (code review 2026-07-22).
- **What we give up:** Local cards exceeding the free cloud slots don't reach the cloud and, after hydration, disappear locally too — an unavoidable consequence of the free limit. "Keep the newest" was chosen (Lev's decision, 2026-07-22) because fresh captures are more relevant. Cloud cards already above the limit are NOT deleted — the backstop only prevents further growth.
- **Full / target approach:** An archive/grace period for over-limit cards (see T-5), a paid unlimited tier instead of truncation, or a different overflow policy (e.g. "keep the oldest").
- **Revisit when:** A card archive on cancellation appears (T-5), or a different overflow policy is needed.

### T-58 — "Offline" / "Server problem" signals + "session ended" notice

- **Choice:** "Offline" / "Server problem" signals + a "session ended" notice (polish 2026-07-21…22). The player banner and the panel footer are driven by the TRANSLATION result (the request that actually goes out while the user is capturing phrases), distinguishing TWO codes: `network_error` (the fetch didn't get through — no internet) → **"Offline"** (the same for signed-in and anonymous); `service_unavailable`/503 (the backend was REACHED but answered "temporarily unavailable" — e.g. the translator is down) → **"Server problem"** (signed-in only; you are online, and cards sync via a different endpoint). Clarification 2026-07-22 (Lev's remark): previously a 503 was wrongly shown as "Offline". The profile read-only state (Story 3.7) is decoupled from the banner — it affects ONLY the settings window (which has its own "Not synced") so the network-vs-503 distinction stays accurate. An involuntary sign-out (dead refresh token) raises a dismissible **"Your session ended — sign in again"** notice (Sign in opens the auth page in a new tab). An exhausted translation shows **"Translation failed" + Retry** (see T-34 under Resolved).
- **What we give up:** The banner is a capture-time signal: until the user translates-and-fails there is no signal (just watching a video offline → no banner; settings are read-only in their own window meanwhile). An anonymous user never sees "Server problem" (a 503 for an anonymous user → no banner, only "Translation unavailable" on the card). The "session ended" notice fires on LIVE detection only: if the session dies with no open tabs, the next open shows the quiet sign-in prompt without the notice (`sessionLostPrompt` is not persisted). The flags reset on a session change and on the first successful translation.
- **Full / target approach:** Persist `sessionLostPrompt`; optionally a single "offline" source derived from the real card-sync status instead of translation-as-proxy.
- **Revisit when:** The quiet sign-in becomes a complaint, or a precise sync signal is needed.

---

## Epic 8 trade-offs (2026-07-23)

### T-59 — Deck replay shows the stored translation even after a language change

- **Choice:** Reopening a saved card from the deck (FR29, AC-76/AC-77) always shows the **stored** translation and never issues a translate request — even when the card's `translation_lang` differs from the user's *current* native language. Lev's explicit constraint: deck replay must not call the translate API; the translation the user saved is the translation they see.
- **What we give up:** After switching the native language, replayed older cards show their translation in the previous language, with no mismatch indicator. Recovery is natural: re-capturing the phrase from the strip produces a fresh translation in the current language.
- **Full / target approach:** Detect the mismatch and offer an explicit, user-triggered "retranslate" affordance on the reopened card (still no automatic call), served from the backend translation cache where possible.
- **Revisit when:** Users report confusion after changing their native language, or a retranslate affordance is planned for the deck.

---

## Epic 10 trade-offs (2026-07-24)

### T-60 — "YouTube settled" is a heuristic, not a guaranteed event

- **Choice:** The mount-readiness boundary (DD-20) waits on **specific DOM signals** — the video player root on `/watch`, YouTube's rendered masthead on no-video pages — with `document.readyState = 'complete'` as a fallback and a hard 5-second timeout as the absolute backstop. There is no official "this surface's DOM is usable" event to key on, so we approximate it with the same markers our already-safe surfaces use.
- **Narrowed by DD-22 (Epic 11):** YouTube *does* announce **navigation** (`yt-navigate-finish`), and the routing trigger now uses it — so the "no event to key on" limitation no longer applies to *when a navigation happened*. It still applies to **readiness**: the event fires before the new player DOM is necessarily usable, so the DOM-signal heuristic below stays exactly where it is. See T-61 for the new trade-off the event itself brings.
- **What we give up:** On an unrecognized YouTube layout (an A/B experiment that renames or restructures these elements) the signal never fires, so the surface mounts only at the `readyState` fallback or the 5 s ceiling — i.e. it can appear later than ideal, or briefly over a page that has not visually settled. The extension still always appears (the timeout guarantees it), but the "no flicker" promise degrades to "no worse than mounting at page load" for that variant.
- **Full / target approach:** Broaden the signal set as new layouts are observed (canary tests, DD-11), and/or add a short `requestAnimationFrame` "two frames painted" confirmation on top of the DOM signal. A `MutationObserver`-based settle detector was considered and rejected for now — harder to unit-test with fake timers, for no perceptible gain once a concrete DOM signal exists.
- **Revisit when:** Canary/manual testing shows the tab or a surface flashing on a YouTube layout the signals don't recognize, or the 5 s backstop is ever actually hit on a normal connection.

## Epic 12 trade-offs (2026-07-24)

### T-62 — SM-2 with learning steps instead of FSRS

- **Choice:** The MVP schedules with SM-2 plus Anki-style learning steps (1 min / 8 min / 1 day / 4 days on a new card), behind the swappable `Scheduler` interface (DD-25).
- **What we give up:** SM-2 does not model per-user memory; its intervals are less accurate than FSRS, especially for a user whose retention differs from the average, and it cannot use review history it never stored.
- **Full / target approach:** FSRS (stability / difficulty / retrievability) added as a second `Scheduler` implementation. The card fields are additive — SM-2 state is kept and extended, never dropped — so the migration is not destructive.
- **Revisit when:** The review loop is validated and enough rating history exists to be worth fitting, or users report schedules that feel wrong.

### T-63 — Session size only; no daily review limit, no per-day cap, no statistics

- **Choice:** The start screen's stepper is pre-filled from a constant default (20 cards) rather than from a user setting. There is **no** "Daily review limit" settings row, no `profiles` column for it, and no per-day cap that ends a session early (target AC-42 is not implemented).
- **What we give up:** A user who wants a standing daily dose has to set it every session, and a user who reviews in several sittings can exceed what a daily limit would have allowed.
- **Full / target approach:** The target settings row "Daily review limit — 5–100 / Unlimited, default 20" (`target/srs.md` §4.10), a `profiles.daily_review_limit` column, and a per-day reviewed counter that closes the session at the cap (target AC-42), alongside the statistics surface (target AC-44…AC-47).
- **Revisit when:** Statistics ship — the per-day counter is the same data, so building the cap before the counter would mean building it twice.

### T-64 — First-sign-in bulk upload does not carry SRS state onto a pre-existing cloud card

- **Choice:** `POST /cards/bulk` keeps its skip-on-conflict semantics. A card reviewed while anonymous, whose phrase/video/moment already exists in the cloud from another device, is skipped — its local schedule does not overwrite the cloud row's, and the local id it was rated under does not exist server-side, so its queued `review` op resolves to "zero rows, success" and is dropped.
- **What we give up:** In that one crossing (reviewed offline while signed out **and** the same card already in the account from another device) the local schedule silently loses to the cloud one. Steady-state rating sync for signed-in users is unaffected — that path is exact last-write-wins (AC-94).
- **Full / target approach:** `target/srs.md` §4.7's real merge — resolve the incoming card to the cloud row by natural key and apply the same last-write-wins comparison per field during the bulk upload.
- **Revisit when:** Multi-device use becomes common, or a user reports a schedule reset after signing in.

### T-65 — Review audio depends on a backend-served relay page

- **Choice:** The review card's player is framed through a small relay page served from the backend's own https origin (DD-27). YouTube refuses to play its embed when the parent document is `youtube.com` itself or a `chrome-extension://` page — measured, with controls, in `docs/temp/review-embedded-player-feasibility.md` — so there is no configuration the extension can reach on its own.
- **What we give up:** Playback in review now has a dependency the rest of the local-first design does not: if the backend is unreachable, every review card degrades to text-only (the same path as offline). It also adds one `postMessage` hop and a static asset the backend must keep serving and keep `frame-ancestors`-correct.
- **Full / target approach:** The target-stage library page is itself an ordinary https page, so it hosts the player directly and the relay disappears there. If YouTube ever stops refusing the direct embed, the relay becomes removable — the re-check triggers are listed in the feasibility note.
- **Revisit when:** The library page ships, or a canary test shows the direct embed working (or the relay failing).

---

### T-66 — Cards saved before the phrase end existed replay the whole caption line

- **Choice:** The phrase's spoken end is now captured and stored on the card (`phrase_end_seconds`), so review plays the **saved phrase**. Cards saved *before* that field — and cards from line-level captions, where per-word timing does not exist — have no end and fall back to the shared captionless span, which plays the whole caption line the phrase sat in.
- **What we give up:** For those cards the moment is longer than what the learner selected. It always plays and always stops; only the extent is wrong.
- **Full / target approach:** Backfilling is impossible from stored data alone — the extent was only ever knowable while the source video's transcript was loaded. A future pass could re-derive it opportunistically when the learner happens to open that video again, or simply let the collection age out.
- **Revisit when:** Enough of the collection predates the field that review feels loose, or a transcript-backed backfill becomes cheap for another reason.

*(Recorded first as "the end is a fallback span" on 2026-07-24 and narrowed on 2026-07-25 after Lev reported in live review that the card replayed the entire line — the stored end is that row's "full approach", now shipped.)*

## Epic 11 trade-offs (2026-07-24)

### T-61 — Routing depends on an undocumented YouTube internal

- **Choice:** The navigation trigger (DD-22) keys on `yt-navigate-finish`, an event YouTube's own router fires. It is not a documented or contractual API — it is an internal of a page we do not own, and YouTube may rename, restructure, or stop firing it at any time without notice. We accept that dependency because it is the only precise, once-per-real-navigation signal available, and because the failure is designed to be survivable rather than fatal: the URL poll stays permanently armed as a watchdog.
- **What we give up:** If the event disappears, every navigation degrades to the watchdog path — up to ~3 seconds (1 s poll + 2 s grace) before the surface mounts, and the Epic 10 flicker class returns, because the poll again sees YouTube's same-video URL churn. The user still gets a working extension, just a slower and slightly jumpier one. Nothing tells *us* it happened except a single `console.warn` in the user's own browser console — which almost no user will ever look at (the same detection hole as T-18).
- **Full / target approach:** A daily canary test against live YouTube (DD-11) that fails loudly when a real navigation stops firing the event, so we learn before users do. Deferred as `DW` rather than built with Epic 11 precisely because the watchdog makes the failure non-breaking; the canary buys earlier warning, not correctness.
- **Revisit when:** The watchdog warning is ever actually reported from the field, or the canary infrastructure (DD-11) gets built for any other reason — at which point this test is the cheapest one to add.

---

## Resolved

Former trade-off rows whose recorded limitation has since been fixed. Kept as one-line records; the ids stay reserved.

- **T-34** — exhausted translation retries left a card showing "Translating…" forever with no distinct failed state. **Resolved in the redesign polish (2026-07-21):** the deck derives a `failed` state from the retry bookkeeping (`attempts >= MAX_ATTEMPTS`) and `CardsPanel.vue` shows **"Translation failed" + Retry** (Retry → `translate/retry` → `clearRetryEntry` + a fresh pass). The underlying design stands and needed no schema change: retry bookkeeping (`attempts`, `nextAttemptAt`) lives in a separate `local:translation-retry` item, not on `StoredCard` (which mirrors the cloud `cards` schema) — exactly the "add a flag to the bookkeeping item" path the row anticipated.
- **T-35** — keyboard events in the combobox picker passed through to YouTube's player shortcuts. **Resolved in Story 2.5** by a single target-filtered bubble-phase `keydown`/`keyup` guard on the overlay root (`isEditableTarget` predicate + `stopPropagation()`): stops keystrokes originating from any SayAgain text input before they reach YouTube's `document` listeners, while preserving Reka's internal navigation and YouTube shortcuts when no SayAgain input is focused.
- **T-36** — hover-to-pause did not hold the pause while the cursor was over our own open UI. **Resolved in Story 2.6** by a third `interactionOpen: () => boolean` parameter to `use-hover-to-pause.ts` and a single `reconcile()` predicate (`enabled && (insideSubtitle || interactionOpen())`); the first-run prompt is the pause trigger, the settings picker deliberately is not. Single enforcement boundary in the composable — no pause calls in components. T-27 stays open; T-36 ≠ T-27.
- **T-56** — the legacy MVP sidebar removal, deferred on 2026-07-18 because ~19 e2e specs still exercised it. **Resolved 2026-07-22:** `Sidebar.vue`/`SidebarAccount.vue`/`LanguagePicker.vue` deleted, the `showLegacySidebar` mount/gate removed from `App.vue`, the e2e specs rewritten onto the redesign surfaces (CardsPanel / settings window / AuthPage) or dropped as duplicates, the `openSidebar` helper deleted, the e2e mount anchor switched to "`say-again-ui` attached". Production and e2e no longer diverge.

---

## Notes

- The driving constraint behind most of these is the MVP time target (a few days, up to a week). Each trade-off exchanges completeness for speed while keeping a clean seam so the full approach can be added later without a rewrite.
- T-1 / T-2 / T-3 are a connected set: the Node-as-boundary decision is what moves authorization into our code and keeps Supabase swappable. Treat them together when revisiting the backend.
- **T-17 history:** `POST /translate` shipped public in Story 2.1 with no auth middleware and no per-IP rate limiting — bounded only by the Zod input cap (1000 chars), the `translations` cache (T-30), and the vendor-side spend cap (DD-13). The Epic 3 security audit (2026-07-02) added an app-level per-IP fixed-window rate limiter across all public routes (`/translate` 30/min, `rate_limited` 429). Per-account quotas and moving the coarse throttle to an edge/gateway layer remain deferred (DW-7).
