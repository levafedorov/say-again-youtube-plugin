# Considerations — SayAgain MVP
**Updated:** 2026-08-10 | **Status:** Approved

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

### T-4 — Upload-only sync of card *content*, no multi-device merge

- **MVP choice:** Sync of card content is upload-only on first sign-in, dedup by `(user_id, platform, video_id, timestamp_seconds, phrase_text)`; raw `phrase_text` is indexed directly. No multi-device merge or conflict resolution for the card's own fields (SRS 4.7). **Scope note (Epic 12):** this row is about card *content*. The card's **review schedule** does have conflict resolution since DD-26 — `srs_reviewed_at` is a single conflict key, `POST /cards/:id/review` applies a rating only when the incoming timestamp is newer, and hydration merges rather than overwrites (FR40, AC-94, implemented in `supabase/migrations/20260727075115_cards_apply_review_fn.sql`). The one crossing where that rule does not reach is recorded separately as T-64.
- **What we give up:** Two devices editing offline can diverge on card content, with no last-write-wins there (the schedule is not affected — see above). A free-text column sits in a unique index (btree entry limit ~2704 bytes — fine for short subtitle selections).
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

### T-12 — Per-word timing on ASR tracks only; block captions stay line-level

*(Narrowed. The original row said the timestamp was indexed per caption line, never per word. That was superseded: the json3 path indexes **per word** on auto-generated tracks and ships that way — DD §4.3, A-11. What survives is the manual/block-caption case.)*

- **MVP choice:** Per-word timing comes from the json3 body's per-word offsets, which only auto-generated (ASR) tracks carry. A manual or block caption puts a whole run of words in one segment at one start time, so every word in it shares that time. The two are told apart by a measurement rather than a guess: the share of words carrying a *distinct* start time must reach **0.8** for the track to count as per-word. The bar is 0.8 and not 0.5 because a manual track with two words per segment sits at exactly 0.5 and would otherwise be misread as per-word.
- **What we give up:** On such tracks the phrase timestamp is only as precise as the block it sits in — less precise when picking a word deep inside a long line. The visible consequence is the karaoke highlight: below the 0.8 bar the strip draws the block plainly with **no** karaoke pill, because a pill running on a shared time would be a highlight that is confidently wrong.
- **Full / target approach:** A second timing source for these tracks (the deferred DOM appearance-time layer, T-24/T-55), which would give line-level cues where json3 gives none — precision, not perfection.
- **Revisit when:** More precision is needed on manual-caption videos, or the DOM source is built for any other reason.

### T-13 — YouTube only, but a platform-neutral data model

- **MVP choice:** Only YouTube is supported; the data model is already platform-neutral — `videos` keyed by `(platform, video_id)`, `platform` defaults to `youtube` (DD §6).
- **What we give up:** No actual second-platform support: no `BilibiliPlayerAdapter`, no platform-specific capture/replay handling.
- **Full / target approach:** Build the second adapter and its platform-specific handling; the schema and dedup key already accommodate it with no migration.
- **Revisit when:** A non-YouTube platform (e.g. Bilibili) is actually added via `VideoPlayerAdapter`.

### T-14 — Sync split into SyncEngine + MergeService, single-device only

- **MVP choice:** Sync and merge are split into two background-worker modules (DD 4.7): a continuous **SyncEngine** (durable outbox — local-first writes, coalescing by client id, flush-before-hydrate ordering) and a one-shot **MergeService** (first-sign-in upload + dedup + settings push). Single-device durability only.
- **What we give up:** More structure than one "sync" blob; still no multi-device conflict resolution **for card content**, and the outbox is per-device (cleared on sign-out, T-11). Ratings are the exception and go through their own conditional write path with a real last-write-wins rule (DD-26, T-4's scope note); one crossing it does not cover is T-64.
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

### T-17 — `/translate` is public, and the cap is on the bill rather than on the caller *(narrowed 2026-08-09 by DD-36 — the spend is bounded, the caller is not)*

- **MVP choice:** `/translate` is public — translation is offered to anonymous users, so the endpoint needs no account. Protection: a capped input length, the `translations` cache, an app-level **per-IP fixed-window rate limit** (30/min, `rate_limited` 429) shared with all public routes since the Epic 3 security audit (2026-07-02), and — since DD-36 — **our own daily character budget**, reserved in Postgres between the cache miss and the vendor call, which answers `translation_unavailable` for the rest of the UTC day once it is spent.
- **The half that is now closed.** The original entry named "a vendor-side monthly spend cap + alert" as the outer bound. There is no such cap: Google's per-project quota cannot be set below 3 000 000 characters per minute — six times the entire monthly free allowance, per minute — and a Cloud Budget only sends email (verified 2026-08-03, DW-99). So the bill was bounded by nothing at all until DD-36, and the alert remains a notification rather than a bound.
- **What we still give up:** the budget bounds **our bill, not each caller**. A single determined caller — or a distributed one, which the per-IP limiter barely touches — can spend the day's characters and leave real users on the pending path until 00:00 UTC. That is a denial of *timeliness*: cards still save, translations still fill in on a later retry (FR15, AC-59). There is still no per-account quota, and translation still needs no account.
- **Full / target approach:** Per-account and per-caller quotas underneath the global cap, edge/gateway-level throttling (see DW-7), or requiring an account for translation.
- **Revisit when:** the day budget is actually hit by something other than growth — i.e. the log line of DD-36 appears on a day the usage table says the traffic was concentrated — or when honest usage approaches the cap and raising it stops being free.

### T-18 — No external error-reporting service *(narrowed 2026-08-02 by DD-32 — counting exists, diagnosis does not)*

- **MVP choice:** No external error-reporting service. Since DD-32 the global error nets do more than log locally: the failures that matter also raise an `error_occurred` analytics event carrying a **code from a closed, enumerated list** (`ui_mount_failed`, `navigation_watchdog_fired`, `save_failed`, `sync_pass_failed`, `merge_failed`, `review_player_unavailable`, `backend_contract_mismatch` and the rest — SRS §4.19, `error-codes.ts`). What still does not exist is a reporting service: no stack trace, no breadcrumbs, no `Error.message`, and no per-incident record to open and read.
- **Why this is a narrowing and not a resolution.** The two halves of the original row have come apart, and only one of them is closed:
  - **Counting is closed.** A YouTube change that breaks capture in the field now shows up as a **rate change** — the UI failing to mount, the navigation watchdog firing, the settled "no subtitles" verdict — instead of waiting for somebody to run the manual pass or for a user to write in. That was the whole complaint of the original entry.
  - **Diagnosis is not, and by construction.** A code says **what** broke, never **why**. `Error.message` is forbidden on the wire deliberately, because today's error text carries card ids (`retry-pending.ts`) and URLs (`fetch` failures) — free text is the single most likely route by which user content would reach a vendor (DD-32, AC-102). So the count tells us that saves started failing this week and nothing whatever about the cause.
- **What we still give up:** an **unanticipated** failure mode cannot even be counted until somebody anticipates it: it needs a new member of the closed list, a code change and a release before the first data point exists. So the mechanism is good at watching known failures and blind to new ones — precisely the opposite of what a reporting service is good at. Nothing correlates a spike to a version, a locale or a YouTube experiment, and there is still no stack to read.
- **Full / target approach:** Wire a reporting service (e.g. Sentry) into the global error handlers, with breadcrumbs for adapter failures — and, because of the reason above, with a scrubbing boundary of its own rather than raw messages. The analytics counts stay: they answer "how often", which a reporting service answers badly.
- **Revisit when:** an `error_occurred` rate change is ever actually observed and cannot be explained from the code alone — that is the moment the missing half costs something real, and it is a better trigger than any date.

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
- **What we give up:** If the sniffer misses the player's timedtext request (it fires before the main-world script installs, the track is served from cache, or it arrives as XML rather than json3), there is no second **timing source** to consult. Replay still works — capture falls back to the player's current position minus a fixed 0.75 s head-start (`use-subtitle-capture.ts`, T-23, DD §4.3) — but it lands imprecisely rather than on the spoken word, and the longer the caption line the further off it can be. What is genuinely absent on such tracks is everything built *on* the transcript: the rolling strip, the karaoke highlight and capture-from-strip do not appear at all (T-55), and the phrase's spoken end cannot be placed (T-66).
- **Full / target approach:** Add the **DOM word-index source** (caption words stamped with their on-screen appearance time) as a fallback chained after json3 (json3 primary → DOM fallback), per the target architecture in `docs/mvp/dd/architecture-capturing.drawio`. The same gap also affects the rolling strip (T-55).
- **Revisit when:** Imprecise landings on missed tracks show up in testing or user reports, or the missing strip on those videos becomes the louder complaint (T-55); ties to per-word precision (T-12).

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
- **What we give up:** A cache outage silently costs vendor calls (no cache hits) and may translate the same text repeatedly until the cache recovers — extra spend, now bounded by the daily character budget of DD-36 rather than by the vendor-side cap this line used to claim (T-17). A genuine store outage is not surfaced to the client on this endpoint.
- **The budget takes the opposite rule on purpose (DD-36).** `POST /translate` now touches the same Postgres twice — the cache, and the day's character ledger — and a store error means *fall through* on the first and *refuse* on the second. That is not an inconsistency: the cache is an optimization, so ignoring it preserves correctness, while the budget is the policy, and ignoring it discards the only thing it delivers. Worth stating here because the two lines sit four statements apart in one function and will read as a contradiction to whoever meets them next.
- **Full / target approach:** Strict cache-failure → 503 if abuse/spend during a cache outage becomes a concern; `service_unavailable` stays reserved for the auth/cards paths where the store *is* the source of truth.
- **Revisit when:** Translation spend during a cache outage becomes a real problem, or the cache is promoted to a hard dependency.

### T-31 — Cross-origin access via `host_permissions`, not CORS

- **REVERSED — 2026-08-06 (batch `firefox-support`).** The backend now carries CORS middleware
  (`packages/backend/src/http/middleware/cors.ts`), and this trade-off no longer describes the
  product. **This entry's own "Revisit when" got the trigger wrong, and that is the useful part:**
  it expected a *web or mobile client*, and named `host_permissions` as sufficient for the
  extension. What actually broke it was the extension itself, on a second browser. The exemption
  it relied on is not "extensions bypass CORS" but specifically **"a Chrome MV3 *service worker*
  bypasses CORS and sends no preflight"**. Firefox MV3's background is an **event page** — an
  ordinary DOM context with a `moz-extension://<uuid>` origin — so it preflights like any page,
  and the preflight hit a router with no `OPTIONS` handler and got a 404. On Firefox that killed
  translation, sync, sign-in and billing at once, while the strip and phrase capture kept working
  — which is exactly why it survived every automated suite and was found by a human in five
  minutes. **The lesson is the shape of the mistake, not the header:** a property of one browser's
  implementation was recorded as a property of the extension, the same error `DD-01` and `DD-33`
  were written to correct. The middleware reflects only `moz-extension:`/`chrome-extension:`
  origins, sets no `Allow-Credentials` (the backend authenticates by bearer token, never cookies),
  and leaves Chrome untouched — it sends no `Origin` on these calls at all.
- **MVP choice *(historical — see above)*:** Backend cross-origin access via `host_permissions`, not CORS on `POST /translate` (Story 2.2). The background service-worker fetch to an origin listed in `host_permissions` is granted host access and bypasses CORS entirely — the backend ships no `Access-Control-Allow-Origin` header on this route. Chosen over adding `cors()` to the backend because it keeps the manifest scoped to one exact origin (NFR16) and requires no backend change.
- **What we give up:** No CORS header on `POST /translate`; a future browser-based client (web app, mobile) that needs to call `/translate` directly would need `cors()` added to the backend route, since `host_permissions` only helps the extension's service worker.
- **Full / target approach:** Add `cors()` to `/translate` when a non-extension browser client needs to call it directly.
- **Revisit when:** A web or mobile client needs to call `POST /translate` from a browser context.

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

- **MVP choice:** OAuth through Supabase works only via the implicit flow (not PKCE), because the backend cannot store a `code_verifier` (Story 3.2, AC6). supabase-js defaults to PKCE: `signInWithOAuth` creates a `code_challenge`, puts the `code_verifier` into the client's storage, and the redirect returns `?code=`, whose exchange requires the same client with the saved verifier. Our backend is created with `persistSession: false` and has no storage between requests — it can never complete the code exchange. The extension does not receive the verifier either. PKCE is structurally impossible. The implicit flow (client created with `auth.flowType: 'implicit'`) is the only option: the redirect returns the tokens directly in the URL fragment (`#access_token=...&refresh_token=...`), and the auth page parses them without a second round-trip. Additionally, the redirect URL is obtained via `browser.identity.getRedirectURL()` — never hardcoded — because Chrome returns `https://<id>.chromiumapp.org/` while Firefox returns `https://<uuid>.extensions.allizom.org/` (different shapes, T-21). Both URLs must be added manually to Supabase's redirect allowlist (a manual step for Lev). The Firefox redirect is **stable and derivable offline** — a lowercase-hex SHA-1 of the add-on id under `extensions.allizom.org`, read from Gecko's own source (DD-33). It is allowlisted once. *(Until 2026-08-07 this row ended with "if the Firefox redirect cannot be reliably allowlisted due to an unstable UUID — that is a documented limitation"; DD-33 measured that claim false, and the concrete value is in `DELIVERY.md`.)*
- **What we give up:** PKCE would require server-side state (storing the `code_verifier` between requests) or delegating the code exchange to a client with persistent storage. There is also no Google-level refresh token (we don't request `access_type: offline`) — we only need the Supabase session.
- **Full / target approach:** Add server-side session storage and move to PKCE; or add a hosted landing page that exchanges the code and returns the session to the extension.
- **Revisit when:** The stateless backend gains persistent session storage, or a landing page appears (ties to T-2).

### T-42 — Password reset returns to sign-in, no auto-sign-in

- **MVP choice:** Password reset returns the user to the sign-in screen instead of signing them in automatically (Story 3.3, AC6). `verifyOtp(type: 'recovery')` returns a recovery session that the backend uses *only* to authorize the immediately following `updateUser({ password })` call on the same client instance (the session is held in-memory even with `persistSession: false`) — after which it is discarded. The HTTP response is `{ ok: true }` and the auth page transitions back to `signin`. The recovery session never leaves the backend and is never forwarded to the worker (no `forwardSession`). The "Reset password" email template (Auth → Email Templates in the Supabase Dashboard) must be switched from `{{ .ConfirmationURL }}` to `{{ .Token }}` — a separate manual step, analogous to T-22 for the signup-confirmation template. For an unknown email, `resetPasswordForEmail` returns success (anti-enumeration, Supabase default) — the route always answers `{ ok: true }`. Supabase returns 422 `same_password` if the new password equals the old one — the backend maps it to `validation_failed` (400) and the front shows "Enter a password different from the current one." (a specific message right in the `handlePasswordUpdate` handler, not via the generic `mapApiError` — rationale: `canUpdatePassword` already filters out Zod format/length errors before the backend call, so `validation_failed` in this handler can only mean `same_password`).
- **What we give up:** The recovery session does not become the user's long-lived session; token ownership stays strictly with the worker, and the only way in remains a normal sign-in.
- **Why this way:** Forwarding the recovery session to the worker would create a second token-transfer path — a violation of the single-point-of-control principle (T-39, T-21). Refs: T-22 (email template with `{{ .Token }}`), T-40 (`verifyOtp` type), T-41 (stateless backend without `persistSession`).
- **Revisit when:** A need appears to auto-sign-in the user after a reset, or the recovery session gains another use.

### T-43 — Card outbox in `local:cards-outbox`; flush-before-hydrate

- **MVP choice:** The outgoing card queue lives in a durable `local:cards-outbox` storage item rather than being messaged to the worker, is enqueued straight from the content-script store with coalescing on append (a delete cancels a still-pending create for the same id), and is flushed to the cloud **before** the local cache is refreshed from it (Story 3.4). Durable storage was chosen so the queue survives a forced MV3 worker termination; flush-before-hydrate is what stops a card deleted offline from reappearing via the cloud.
- **What we give up:** Enqueueing from two contexts has a narrow race window (the accepted T-33 risk, not worth heavy locking here), and if the worker dies mid-flush the cache refresh waits for the next wake-up — nothing is lost, but the panel may run on the local cache for a while. Sync stays single-device: no cross-device conflict resolution for card content (T-4, T-14).
- **Full / target approach:** A single long-lived store shared across contexts (T-29, T-14) removes the race by routing every queue operation through the worker.
- **Revisit when:** The enqueue race becomes a real data-loss problem, multiple tabs save concurrently, or cross-device sync is needed (T-4).
- **Detail:** the full reasoning — the storage-vs-message comparison, the idempotency mechanism, the RLS-as-backstop decision — is in `_bmad-output/implementation-artifacts/3-4-cloud-card-storage-and-cards-api.md`.

### T-44 — First-sign-in upload via a dedicated MergeService

- **MVP choice:** Local cards and settings are carried into a new account once, at first sign-in, by a one-shot `MergeService` rather than through the continuous sync path (Story 3.5). Cards go up in a single bulk request that skips anything already in the cloud by natural key and preserves each card's original id and save date, so identity and reverse-chronological order survive. Settings are filled **non-destructively** on their own route (`POST /profile/merge`): only fields still empty in the cloud are filled, and a value already there is kept. Keeping that on a separate route from the ordinary `PATCH /profile` overwrite is the load-bearing part — one route, one meaning; sharing a path would have made a real settings change silently vanish whenever a cloud value already existed. The merge runs at most once per account, tracked by a durable list of merged user ids, and only after it succeeds, so a failed merge retries later.
- **What we give up:** A failed merge leaves cards local-only until the next sign-in or wake-up (no data loss — they are in the local cache and the queue). The non-destructive settings merge only matters on a second device: for a brand-new account the cloud is empty, so "fill empty" and "overwrite" would give the same answer — it is collision insurance, not the normal path.
- **Full / target approach:** Real cross-device conflict resolution for card content (T-4), of which this one-shot merge is the degenerate case.
- **Revisit when:** Cross-device conflict resolution is needed (T-4), or the settings overwrite is folded into a shared route.
- **Detail:** the endpoint-shape decision, the once-per-account guard and the merge-vs-outbox overlap are argued in full in `_bmad-output/implementation-artifacts/3-5-first-sign-in-local-cloud-upload.md`. No table migration was needed; the only DDL is the `merge_profile_settings` SQL function in `supabase/migrations/20260701094750_merge_profile_settings.sql`.

### T-45 — Transparent session refresh; panel-only auth entry

- **MVP choice:** Transparent session refresh, and sign-in/out through the panel (Story 3.6). Two parts. **(A) A single path for all tokened requests in the worker** (`authed-request.ts`): the token is attached and 401s are handled in ONE place, not per client. On a 401 the worker calls `POST /auth/refresh` (refreshing the access token through Node — the extension never refreshes against Supabase itself), then retries the original request EXACTLY once. Three outcomes — and distinguishing them is the entire sign-out logic: **(1) refresh succeeds** → the user notices nothing; **(2) the refresh server is unreachable (no network / 503)** → NO sign-out; keep working on the local cache and try again later; **(3) the refresh token is definitively rejected (revoked/expired), or the retry 401s again** → sign out, as with an explicit "Sign out": clear the local card cache, the panel empties, show an unobtrusive sign-in prompt. Rejection vs unavailability is distinguished server-side by the error's *type*, not its text: a network/retryable failure or a 5xx from Auth → 503 (`service_unavailable`, keep working on cache); any other auth error (4xx — token invalid/revoked/expired) → 401 (`unauthenticated`, sign out). The default for an unrecognized auth error is "rejection" (401), not "unavailability": mistaking a rejection for unavailability means looping forever refreshing a dead session, whereas a genuine transient failure is still caught by the network/5xx check. **Concurrent 401s** are served by one refresh: the first request starts it, the rest await the same result (the promise is held in a worker module variable) — parallel refreshes never happen. Supabase rotates the refresh token on every refresh by default, so the whole new session is stored (both the access token and the new refresh token). One worker sign-out route serves both explicit and involuntary sign-out; the merged-account list (`merged-user-ids`) and the outbox are NOT touched at sign-out. **(B) The panel is the single entry point into the account** (the popup was deleted, DD-09). The panel learns session state not from storage but by asking the worker `auth/get-session`, which returns only a sanitized view `{ signedIn, email, isPro }` — tokens never leave the worker (NFR13). Normally pull-only (on open, after sign-out, after sign-in); the single exception is one `auth/session-changed` message from worker to page, because involuntary sign-out happens asynchronously inside the worker and the panel must not read session storage directly. **Two sequencing decisions vs Story 3.7:** (1) the pro badge is structurally built, but a signed-in user always saw the free state until Story 3.7 wired the real `subscription_status` from `GET /profile` (done — T-46); (2) a minimal account Pinia store (`signedIn/email/isPro/prompt`) was introduced here and extended by 3.7 — the same "build the seam, the next story fills it" move as `profiles-repository` in Story 3.5.
- **What we give up:** Refresh is reactive — only on an actual 401, not proactively near expiry (deliberate; no extra complexity reconciling concurrent proactive refreshes). On involuntary sign-out, operations left in the queue belong to the signed-out session — they go out at the next sign-in; operations bind to the user via the new token, so an accidental send is harmless. The browser-toolbar icon carried nothing at all until DD-31 gave it the on/off switch; it is still not an account hub.
- **Full / target approach:** Reactive + proactive refresh near expiry; a separate long-lived content-script store if needed; optionally `GET /auth/session` as an HTTP route — deliberately NOT built: the worker owns the session locally, so an HTTP route would be dead code.
- **Revisit when:** Refs: T-44 (`MergeService` — the worker as token owner), T-26 (local reads direct; network and tokens in the worker), T-3, T-38.

### T-46 — Settings/subscription sync via `GET`/`PATCH /profile`; data-driven pro

- **MVP choice:** Settings and subscription sync with the cloud via `GET`/`PATCH /profile`; offline is read-only; the card limit and "pro" flag became data-driven (Story 3.7). Five decisions. **(1) `GET`/`PATCH /profile` is a plain overwrite, separate from the fill-empty `POST /profile/merge` (T-44).** `GET` reads settings + subscription in one query scoped by `user_id`; `PATCH` overwrites ONLY the two settings (`native_language`, `hover_to_pause`). One route — one meaning: first-sign-in merging (fill empty) and in-account editing (overwrite) are deliberately not combined. No migration — the `profiles` table already has all columns (T-37); this is a plain `select`/`update`, not an RPC (the RPC was needed only for the merge's `COALESCE`-onto-itself). **(2) The worker's profile cache is the offline read source (AC2).** The last successful `GET /profile` is stored by the worker in `local:profile-cache` (sanitized — no tokens, NFR13); when the backend is unreachable the panel shows settings and subscription from the cache, not an empty/unknown state. The cache is cleared at sign-out alongside the card cache — otherwise another account on the same device would see the previous user's subscription/settings (AC8). **(3) The "offline" signal for the read-only rule (AC4) comes from request outcomes, not `navigator.onLine`.** The worker sets `editable=false` only when `GET`/`PATCH /profile` itself failed with a network error/503. `navigator.onLine` reports the network adapter, not backend availability, and lies (captive portals; backend down on a live LAN). The network/5xx-vs-auth-rejection classification from T-45 is reused. An anonymous user is always editable (settings are local). **(4) The card limit is computed once server-side in `GET /profile`** (`active` → unlimited/`null`, else `100`, DD §6) and held in the account store (`cardLimit`) — at 3.7 time, enforcement still ran on `FREE_CARD_LIMIT` because becoming `active` was impossible before Epic 4 (no payment path); wiring unlimited then would have been dead code. (Story 4.2 later wired the effective limit and the server-side 403 backstop — T-48.) The store just HELD `cardLimit` for AC1. **(5) The "pro" flag (`isPro`) became data-driven from the cached `subscription_status`** (`active` → pro) — replacing 3.6's hardcoded `false`. For a registered user, cloud settings are the source of truth; their edits are NOT written to `local:settings` (which keeps the anonymous/last-local values for a future merge and for signed-out mode). The settings store branches on signed-in state (from `profile/get`) so it works identically with and without a session, and the effective values (for translation §4.6 and hover-to-pause §4.1) are always populated. Implementation detail: the account store and the settings store each pull `profile/get` independently (one request each) — one extra `GET /profile` per panel load, but each store is self-sufficient and correct regardless of call order.
- **What we give up:** After signing out the user sees their last LOCAL settings, not the cloud ones (signed out = anonymous mode) — acceptable. A panel load fetches the profile twice — a cheap extra `GET`. The pro badge became observable only once Epic 4 provided a payment path.
- **Alternatives rejected:** Extending `SessionView` with subscription fields to pull the profile once — would couple the two stores' call order; self-sufficiency was chosen at the cost of one request. Wiring `phrasesStore` straight to `authStore.cardLimit` — inert without the server backstop and a pro path (both landed in 4.2, T-48). Refs: T-45, T-44, T-26, T-3, T-38.
- **Revisit when:** Cross-device settings sync with conflict resolution appears (currently last-write-wins, T-4).

### T-47 — Stripe webhook is the ONLY write path for `subscription_status`

- **MVP choice:** `POST /webhooks/stripe` is the **only** write path for `subscription_status`; the client can never write it (Story 4.1). The sender is authenticated by the Stripe signature over the raw request body rather than by a session token. The user is resolved from `client_reference_id` on the first payment — which is also when `stripe_customer_id` is stored — and by that stored customer id on every later event. Redelivery is safe without an event journal, because the profile row always exists and every write is a deterministic overwrite, so replaying an event yields the same row.
- **What we give up:** **No protection against events that arrive out of order or replayed from the past.** Without comparing event times, a stale `active` can in principle overwrite a newer `canceled`; the sharpest case is buying and cancelling straight away, where the cancellation can outrun the checkout event, land as "unknown customer", and be dropped — leaving the user `active`. Accepted for MVP: the window is narrow and a single `event.created` / processed-event-id check closes both cases at once (DW-44). A status Stripe adds later also writes nothing (it is logged instead), which is safe but silent.
- **Full / target approach:** A processed-events table plus an event-time comparison, making ordering and idempotency explicit instead of relying on the write happening to be deterministic.
- **Revisit when:** Out-of-order protection is built (DW-44), or cross-device subscription sync is needed.
- **Detail:** the Stripe-status mapping, the three failure classes, the raw-body and body-limit constraints and the one-file SDK boundary are argued in full in `_bmad-output/implementation-artifacts/4-1-stripe-webhook-and-subscription-status.md`. The unique partial index on `stripe_customer_id` — one profile per Stripe customer, plus a fast lookup — is `supabase/migrations/20260707075707_profiles_stripe_customer_idx.sql`; the code is correct even without it.

### T-48 — Payment path, server-side limit backstop, limit wired to subscription

- **MVP choice:** The client and server pieces that lead a user to the 4.1 webhook and hold the limit until they pay (Story 4.2). "Go Pro" opens a prebuilt Stripe Payment Link, assembled **only** in the background worker because the user id lives only there (NFR13). The enforced card limit stops being a hardcoded 100 and follows the subscription — but keyed on *is this a paying account*, not on the stored limit value, because an anonymous user has no limit stored yet must still be capped. Behind the client's own check sits a server-side `403 limit_reached` on `POST /cards`, written so that re-saving a card the user already has is never rejected. When that 403 does fire, the client **aligns with the server** rather than keeping an orphan: the rejected operation is dropped, the cloud list is pulled, the local list converges, and the ordinary limit notice appears.
- **What we give up:** Pro status is not pushed to the extension — it shows up at the next natural profile re-read (returning to the YouTube tab, or moving to another video), so a user who comes straight back may briefly still look free. And a signed-out user who clicks Upgrade, abandons the sign-in, then signs in later in the same tab for an unrelated reason will see one stray Payment Link tab open: deliberately not defended against, because what opens is a checkout page and not a charge, and every guard considered adds a heuristic that can race the legitimate continuation.
- **Full / target approach:** A push (or bounded polling) after payment so pro appears immediately instead of at the next re-read.
- **Revisit when:** The delay in reflecting a payment or a cancellation becomes a complaint, or cross-device subscription/limit sync is needed. (The bulk-upload limit gap this row once left open was closed 2026-07-22 — T-57.)
- **Detail:** the five design decisions, the align-on-403 reconciliation and its rejected alternatives are in `_bmad-output/implementation-artifacts/4-2-upgrade-flow.md`.

### T-49 — Customer Portal: `POST /billing/portal` mints a link, writes nothing

- **MVP choice:** Self-service management and cancellation are Stripe's Customer Portal (DD-06, T-20). `POST /billing/portal` resolves the caller's stored Stripe customer, mints a one-time portal URL and returns it — it **writes nothing**. Cancellation needed no new server code at all: the user cancels inside the portal, Stripe fires a subscription event, and the existing 4.1 webhook maps it to `canceled`, after which the already-built profile read and limit wiring re-cap the account. The Stripe customer id stays server-side and is never handed to the client; a caller who never subscribed gets `not_found`.
- **What we give up:** No in-extension view of plan, invoices or cancel state — the user leaves to Stripe's page (T-20). Cancellation, like activation, is reflected only at the next profile re-read (T-48). And the portal has to be switched on and configured in the Stripe dashboard: if it is not, the button answers with a temporary-failure notice, which makes a setup mistake look like an outage.
- **Full / target approach:** A native billing surface in the extension or a future web app, and a deep link straight to cancellation instead of the portal home page.
- **Revisit when:** Users want to see or manage billing without leaving, or a web app exists to host it.
- **Detail:** the route's error classes, the SDK-boundary rule and the `STRIPE_PORTAL_RETURN_URL` value decision (a public https URL is mandatory, so `https://www.youtube.com` was chosen — Lev, 2026-07-08) are in `_bmad-output/implementation-artifacts/4-3-subscription-management-and-cancellation.md`. No migration: the column and its index came with T-47's `supabase/migrations/20260707075707_profiles_stripe_customer_idx.sql`.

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

---

## Epic 11 trade-offs (2026-07-24)

### T-61 — Routing depends on an undocumented YouTube internal

- **Choice:** The navigation trigger (DD-22) keys on `yt-navigate-finish`, an event YouTube's own router fires. It is not a documented or contractual API — it is an internal of a page we do not own, and YouTube may rename, restructure, or stop firing it at any time without notice. We accept that dependency because it is the only precise, once-per-real-navigation signal available, and because the failure is designed to be survivable rather than fatal: the URL poll stays permanently armed as a watchdog.
- **What we give up:** If the event disappears, every navigation degrades to the watchdog path — up to ~3 seconds (1 s poll + 2 s grace) before the surface mounts, and the Epic 10 flicker class returns, because the poll again sees YouTube's same-video URL churn. The user still gets a working extension, just a slower and slightly jumpier one. Nothing tells *us* it happened except a single `console.warn` in the user's own browser console — which almost no user will ever look at (the same detection hole as T-18).
- **Full / target approach:** A daily canary test against live YouTube (DD-11) that fails loudly when a real navigation stops firing the event, so we learn before users do. Deferred as `DW` rather than built with Epic 11 precisely because the watchdog makes the failure non-breaking; the canary buys earlier warning, not correctness.
- **Revisit when:** The watchdog warning is ever actually reported from the field, or the canary infrastructure (DD-11) gets built for any other reason — at which point this test is the cheapest one to add.

---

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

### T-65 — Review audio depends on a backend-served relay page *(narrowed 2026-07-29 — the cold-start half is mitigated)*

- **Choice:** The review card's player is framed through a small relay page served from the backend's own https origin (DD-27). YouTube refuses to play its embed when the parent document is `youtube.com` itself or a `chrome-extension://` page — measured, with controls, in `docs/temp/review-embedded-player-feasibility.md` — so there is no configuration the extension can reach on its own.
- **What we give up:** Playback in review has a dependency the rest of the local-first design does not: if the backend is genuinely unreachable, every review card degrades to text-only (the same path as offline), silently, since a fallback is not an error anywhere. It also adds one `postMessage` hop and a static asset the backend must keep serving and keep `frame-ancestors`-correct.
- **The cold-start half was measured, and then closed (2026-07-27 → 2026-07-29).** This row used to say the first review after a quiet period might fall back to text-only on a perfectly healthy system, and that it was deliberately left to be measured on prod rather than pre-solved (DW-62). It was measured: against the deployed production service after roughly an hour idle, `GET /review-player.html` cold took **3409 ms** and the same request warm took **85 ms**. That is more than half of the card's 6-second readiness budget, which must also cover YouTube's embed reporting ready (routinely 1–3 s), and the same delay lands ahead of the first translation, where NFR4 allows **2 s in total** — breached on the container boot alone. Both are now mitigated by warm-ups (DD-27, `lib/warm-backend.ts`): the relay is woken when the review session opens, and the backend when the subtitle strip first becomes active for a video. Fire-and-forget by contract, so they can never delay or break what they exist to speed up. **Closed for the common case, not for every case — the uncovered half is DW-74**, and DW-62 is retired, so follow that id rather than this one.
- **What is genuinely still given up:** (1) a **real** backend outage still degrades review to text-only — the warm-up hides a cold start, it does not remove the dependency; (2) the strip trigger means somebody who only ever *watches* — never captures, never translates — still wakes the backend once per captioned video, which is spend for nothing and the price of having no cheaper signal that a capture is coming; (3) the cold path itself is still there, and it is still **reachable** — the two warm-ups share one origin-keyed latch that never expires, and in production the relay and the backend are one origin, so a tab left sitting after the strip warmed the container gets no review warm-up at all and that card pays the full cold start in silence (**DW-74**). That shared latch is the right trade for the common case, where a review opens moments after the strip appeared and a second request would be waste; what was missing is that the residual was written down nowhere. Only a paid always-warm instance (`--min-instances=1`, `docs/DELIVERY.md` §5.4) removes the cold path rather than hiding it.
- **Full / target approach:** The target-stage library page is itself an ordinary https page, so it hosts the player directly and the relay disappears there. If YouTube ever stops refusing the direct embed, the relay becomes removable — the re-check triggers are listed in the feasibility note.
- **Revisit when:** The library page ships, a canary test shows the direct embed working (or the relay failing), or the warm-up's cost or the residual cold path justifies paying for a warm instance.

### T-66 — Cards saved before the phrase end existed replay the whole caption line

- **Choice:** The phrase's spoken end is now captured and stored on the card (`phrase_end_seconds`), so review plays the **saved phrase**. Cards saved *before* that field — and cards from line-level captions, where per-word timing does not exist — have no end and fall back to the shared captionless span, which plays the whole caption line the phrase sat in.
- **What we give up:** For those cards the moment is longer than what the learner selected. It always plays and always stops; only the extent is wrong.
- **Full / target approach:** Backfilling is impossible from stored data alone — the extent was only ever knowable while the source video's transcript was loaded. A future pass could re-derive it opportunistically when the learner happens to open that video again, or simply let the collection age out.
- **Revisit when:** Enough of the collection predates the field that review feels loose, or a transcript-backed backfill becomes cheap for another reason.

*(Recorded first as "the end is a fallback span" on 2026-07-24 and narrowed on 2026-07-25 after Lev reported in live review that the card replayed the entire line — the stored end is that row's "full approach", now shipped.)*

---

## Batch `posthog-analytics` trade-offs (2026-08-02)

### T-67 — `foreign_mutation` counts the subtitle stylesheet only; the strip-host half is not built

- **Choice:** `subtitle_conflict_detected` with `kind = foreign_mutation` (SRS §4.19, DD-32) watches **one** thing: our own subtitle stylesheet, `say-again-subtitle-styles`, an element we put in `document.head`. DD-31 made its presence a pure function of the on/off flag, so *"the flag reads on and the element is absent"* is a clean signal with an obvious answer to the "did we remove it ourselves?" objection, and it is sampled at a checkpoint that already exists — the routed navigation (DD-22) — rather than by a permanent `MutationObserver` or a poll. The **strip-host half is deliberately not built**: the original intent was to notice when something outside the extension tears out our caption-layer host, the fingerprint of a rival extension (which is what the cancelled `sniffer-spa-nav` batch turned out to be).
- **Why the second half is refused rather than merely postponed.** Our caption-layer host already re-attaches itself under its own `MutationObserver` (DD-16), and YouTube tears that subtree down on **every ad and every navigation**. So "our host went missing" is overwhelmingly YouTube being YouTube, and the metric would fire constantly and mean nothing. A metric that cries wolf is worse than a missing one, because somebody eventually acts on it — and the false-positive surface here is exactly the churn that DD-20, DD-21 and DD-22 each spent a live failure learning.
- **What we give up:** a rival extension that removes or overrides our strip host — as distinct from our stylesheet — is invisible. If the next `sniffer-spa-nav`-shaped report arrives, the counted signal will not contain it, and it will be diagnosed the same way that one was: by hand.
- **Full / target approach:** the discriminator that might work is written down rather than reasoned into existence — *the host vanished while `getPlayerRoot()` stayed the same object and no ad was showing*. Build it against evidence from the live-YouTube suite (`e2e/live/`), which is the only place the real ad-and-navigation churn can be observed, and only after measuring how often that predicate fires on a healthy session.
- **Revisit when:** the live suite is next run for another reason and can carry the measurement for free, or a second field report points at a rival extension mutating our host.

### T-68 — Analytics loss is silent, and a long outage shortens the record without saying so

*(Rewritten 2026-08-02 after the adversarial review of the transport item. The **loss** half
below is unchanged and still real. The half that called the transport **"at-most-once" was
simply wrong** and is struck: delivery is **lossy and at-least-once, de-duplicated at the
vendor** — see DD-32 and T-70. "At-most-once" was written meaning "the client never retries
into a hole", which is a statement about the success contract and not about the wire, and the
two are not the same claim.)*

- **Choice:** The event queue is bounded (200 events, ~50 KB) and **drops the oldest** when full; events older than seven days are discarded at drain time; the ingest route answers success even when the vendor rejects or times out, so the client never retries into a hole (DD-32, SRS §4.19, AC-106). Nothing reports the drop count anywhere. Telemetry must never grow into the user's storage quota in order to preserve itself — that is what makes the cap non-negotiable — and a wedged client queue is a worse outcome than a lost analytics window, which is what makes the swallow deliberate.
- **This is a real trade-off and not noise, for one reason:** the loss is **invisible in the data it damages**. A truncated queue does not look truncated; it looks like a quiet week. Someone reading a funnel has no way to tell "few people saved a phrase" from "our backend was down for nine hours and the oldest half of everyone's evening was discarded", and the sharp edge is that this is worst exactly during an incident — `error_occurred` for a backend failure is itself queued behind that backend, so the signal you would most want is the one least likely to arrive. Dropping the **newest** instead was considered and rejected: it preserves funnel prefixes but freezes the window at the moment the outage began, and a frozen window answers a question nobody asked while looking perfectly current.
- **What we give up:** any claim that an analytics number is a count rather than a floor. Every number this system produces is "at least this many", and no number anywhere says by how much it might be short. One further loss is named because it is small enough to be missed and real enough to be denied: a page destroyed in the milliseconds between raising an event and the worker receiving the message loses **that one event**. It is the price of the queue having a single writer (AC-110), and it is a different thing from surviving eviction, which does hold (AC-106).
- **Full / target approach:** the cheap half is a `dropped_count` on the next event that leaves after a truncation, plus the queue's age at drain — one allowlisted integer each, no new event, no new privacy surface, and enough to turn a silent shortfall into a visible one. The expensive half is **not** the delivery guarantee: delivery is already at-least-once with de-duplication at the vendor (T-70), and no acknowledgement scheme of our own is proposed. What remains expensive, and unproposed, is making the *discard* paths recoverable at all — a queue that outlives its cap has to live somewhere, and that somewhere is the user's storage quota.
- **Revisit when:** a number out of this system is first used to make a decision (a feature kept or cut on its funnel), or the first real backend outage lasts long enough to matter — whichever comes first. Until then the floor is honest enough, provided it is read as a floor, which is why it is written down here.

### T-69 — A repeating failure stops being counted after three, and that looks like it stopped

- **MVP choice:** `error_occurred` is capped at `ERROR_EVENTS_PER_CODE` (3) per error code **per JavaScript context**, and the budget resets only when the module is newly evaluated. Without a cap, one recurring failure — a YouTube layout change making the mount fail on every navigation, for every user — fills all 200 queue slots and evicts every other event, arriving exactly when the backend is already under strain. The cap is right; its *shape* is the compromise.
- **Where it bites, and it is not where you would guess.** In the background worker the budget resets constantly, because MV3 evicts the worker within seconds of idle — so a recurring worker-side failure keeps being counted, which is what we want. In a **content script the context is the document**: a tab left open for hours counts a repeating failure three times and then goes quiet for as long as that tab lives. In the data, "this failed two hundred times in one tab" and "this failed three times and stopped" are **the same three events**. The one place we most want to know the difference is the one place the cap hides it.
- **What we give up:** the ability to read `error_occurred` as a frequency. It answers *did this ever happen* and *to how many installs*, never *how often* — so a rare annoyance and a per-navigation catastrophe look alike on any chart that counts events rather than distinct installs. Reading it by distinct install id is the honest workaround and costs nothing, but nothing enforces that it be read that way.
- **Full / target approach:** count occurrences and send the count, rather than sending the first three and dropping the rest — a `repeat_count` on the third event, or a small rolling window. The reason it is not built now is specific rather than lazy: the counter would need a **storage write on every error**, i.e. an extra write on a path that is already failing, and possibly failing *because* storage is failing. Making the error path heavier than the success path is how instrumentation turns into the incident.
- **Revisit when:** `error_occurred` is first used to judge severity rather than existence, or the first time a field failure has to be sized from the data and cannot be. Related: [T-18] (counting exists, diagnosis does not), [T-68] (every number is a floor).

### T-70 — Double-counting is prevented by the vendor, not by us, and we chose that on purpose

- **Choice:** Delivery is at-least-once — the client drops a batch only on the backend's success answer, and that answer can be lost in flight or arrive at a browser that dies before it dequeues, so an already-accepted batch is sent again (DD-32, SRS §4.19, AC-106). What stops the resend being counted twice is a **stable per-event identifier minted when the event is created and stored on the queued event**, which the vendor matches and discards. We keep **no record of our own** of which identifiers we have accepted. That is deliberate: a server-side table of accepted identifiers would be a **second store of the install-scoped identifier**, with its own retention, its own access story and its own line in the privacy policy — built to close a window that lasts seconds per outage.
- **Why it is a trade-off and not just a detail:** the correctness of every count now rests on a third party's idempotency behaviour, which is theirs to change and which no test of ours can observe. If it ever stops holding, the duplicates return **silently**, and they return concentrated exactly where they distort most — on recovery from an outage, when a large backlog is re-sent in one go. Nothing in our system would flag it; a funnel would simply read high for a day.
- **What we give up:** the ability to say a number is exact in either direction. [T-68] already makes every number a floor; this one removes the ceiling too, in the rare case where it fails.
- **Full / target approach:** if it ever matters, the cheap version is not a full receipt but a **bounded** one — the identifiers accepted in the last few minutes, held in memory rather than in a table, which covers the retry window the failure actually occupies and creates no new durable store of the identifier. The expensive version (a durable accepted-id table) is the one we are declining, and it should stay declined unless the privacy cost has been re-argued rather than forgotten.
- **Revisit when:** an analytics number is first used as an absolute count rather than a comparison, or the vendor changes its de-duplication contract — the second of which we will not be told about, so the honest trigger is the first outage-recovery day whose numbers look wrong.

---

## Batch `firefox-support` trade-offs (2026-08-05)

### T-71 — Shadow-tree selection is read through two vendor behaviours, not through the standard API

- **Choice:** `getSelectionWithin(root)` (`lib/platform/shadow-selection.ts`, DD-33) resolves a text selection made inside a shadow root by asking each candidate selection object and **keeping the first whose range actually resolves inside that root**. On Chromium that is `ShadowRoot.getSelection()`; on Gecko it is `window.getSelection()`, which pierces shadow trees. Both are **non-standard**, and they point in opposite directions: Chromium's method is a vendor extension the standards work intends to retire, and Gecko's piercing behaviour is exactly what the Selection-plus-Shadow-DOM specification defines away in favour of re-scoping to the host.
- **The standard answer exists and we cannot use it.** `Selection.getComposedRanges({ shadowRoots })` is the specified API and is the one both engines are converging on. Two things rule it out here. It ships in **Firefox 142**, fourteen versions above our declared floor of 128 (`srs.md` NFR18), so at the floor there is nothing to prefer. And it returns `StaticRange[]`, which a seam whose return type is `Selection | null` — fixed as this batch's public interface — cannot express.
- **What we give up:** independence from two vendor quirks. The verification step means the failure is *safe* (no selection rather than the wrong one), not that it is *absent*: if Gecko follows the specification, capture from the rolling strip stops working on Firefox, silently, and nothing distinguishes it from the user not having selected anything.
- **Full / target approach:** a **range-returning** seam — `getComposedRangeWithin(root): StaticRange | null` — with `getComposedRanges({ shadowRoots: [root] })` as the primary and today's two vendor reads kept only as the fallback below the floor. The three call sites already work from a `Range` immediately after calling the seam, so the change is contained to the seam plus one line at each of them.
- **Revisit when:** the Firefox floor can move to 142 or later, **or** either engine changes its shadow-selection behaviour — whichever comes first. The floor is the practical trigger, and it is the same variable T-72 turns on.

### T-72 — Firefox 109–127 is dropped rather than given a second capture path

- **Choice:** `strict_min_version` is `128.0` (DD-33, `srs.md` NFR18). The binding constraint is a single one: phrase timing comes from a `world: "MAIN"` content script that reads the player's own timedtext response (§4.3, `DW-9`), and Gecko supports `world` in the `content_scripts` manifest key only from **128**. Everything else the extension needs on Firefox is available well below that.
- **What we give up:** every Firefox user on 109–127. They cannot install the add-on at all — AMO enforces `strict_min_version`, so the failure is a clean refusal rather than a broken install.
- **Why the alternative was refused rather than deferred:** the only way to serve those versions is a **second capture path** that does not use the main world — reading caption appearance time out of the DOM instead of spoken time out of the json3 body. That is the deferred middle layer T-55 already describes, and pressing it into service here would make it load-bearing for one engine only. The two engines would then have **two different capture pipelines**, with different timing accuracy, drifting apart at the exact seam this document spends most of its length keeping single (DD-16's fallback floor, DD-33's one-home rule). A worse experience on one browser, permanently, to reach versions older than an ESR.
- **Full / target approach:** none is wanted. The floor moves *up* over time, not down; the question is only whether it should move to **140**, where Firefox actually understands `data_collection_permissions` and the analytics consent prompt exists at all (CON-13). Between 128 and 139 that key is inert, so those users see no data prompt and send no analytics.
- **Revisit when:** Firefox ESR passes 128 and the 128–139 band has emptied — at which point raising the floor to 140 costs almost nothing and closes the inert-consent gap, and 142 additionally closes T-71.

---

## Batch `fresh-install` trade-offs (2026-08-06)

### T-73 — Chrome 88–110 is dropped by declaring the floor, and an existing user there stops receiving updates silently

- **Choice:** `minimum_chrome_version: '111'` is declared in the manifest (DD-35, `srs.md` NFR18, CON-01, AC-112). The number is not chosen: phrase timing comes from a `world: "MAIN"` content script that reads the player's own timedtext response (`srs.md` §4.13, `dd.md` §4.3, `DW-9`), and Chrome honours `world` in the `content_scripts` manifest key only from **111**. Everything else the bundle uses is available at 88, including DD-34's `scripting.executeScript` injection path (Chrome 95) — so the activation fix does not raise the floor and removing it would not lower it.
- **What we give up, in two unequal halves.** For a **new** user below 111 the Chrome Web Store shows *Not compatible* in place of Install: a clean refusal, and strictly better than what happens today, where the extension installs and every video looks like a video with no captions. For an **existing** user below 111 the cost is real and one-directional: Chrome stops offering them updates, **silently**, with no signal to them and none to us. They keep the copy they have — which never worked properly anyway — and they will never receive a fix. Google's own documentation recommends telling such users directly, and we have no channel to them: no e-mail list, no in-extension notice that could run (the content script is precisely what does not load), and the store page they would have to visit is the one that now says *Not compatible*.
- **Why the alternatives were refused rather than deferred.** *Leaving the floor undeclared* is what we have now: the manifest claims to run anywhere from 88, the store lets those users install, and the product is inert with nothing on screen to explain it — an undeclared requirement is one the store cannot enforce and the user discovers by being disappointed. *Declaring 88 and detecting the version at runtime* would need a user-visible message drawn by the very content script that does not run below 111, so there is nowhere to draw it. *A second capture path that does not use the main world* — reading caption appearance time out of the DOM — is T-55's deferred middle layer, and pressing it into service for one browser band would give us two capture pipelines with different timing accuracy, permanently, which is exactly the trade T-72 already refused for Firefox 109–127. The symmetry is the point: the same constraint, the same one manifest key, the same answer on both engines.
- **Full / target approach:** none is wanted for the lower bound — the floor moves **up** over time, never down. What is genuinely missing is a way to reach a user whose updates have stopped, and the only honest shape for it is outside the extension (a note on the store listing's description, which those users can still read even when the button says *Not compatible*). That is a listing edit, not code, and it is worth doing the next time the listing is submitted.
- **Revisit when:** the store's own statistics show what fraction of installs sit below 111 — the first submission after this batch is the first chance to look — or when a floor raise is needed for another reason, at which point the same "who is stranded" question gets asked once for both numbers.

---

## Batch `trust-the-suite` trade-offs (2026-08-10)

### T-74 — The built-ins floor check is a floor check, not a compatibility proof

- **Choice:** the bundle scan that backs `minimum_chrome_version` / `strict_min_version` (DD-35, `srs.md` AC-112) looks for a **closed, classified set of names** in the emitted `.js`, not for everything the compatibility data knows about. Names that are safe to find in minified output are searched for — statics and globals such as `Object.groupBy`, `Array.fromAsync`, `Promise.withResolvers`, and distinctive prototype methods such as `toSorted`. Names that are not are classified `unchecked` **with a reason** in a committed file, because a bundled Vue application is full of `.map(`, `.filter(`, `.take(` and `.find(` and the Iterator-helper family owns all four — a property-name match there would produce noise, and a check that cries wolf is a check people switch off.
- **What we give up:** the scan is blind to computed access (`obj['toSorted']()`), to a feature-detected call, to every name on the `unchecked` list, and to everything outside `javascript.builtins` — DOM and extension APIs are the manifest-key half of DD-35 and are reasoned about by hand. So a green run means *no known, checkable built-in above the declared floor was found*, which is a great deal more than the nothing that existed before and materially less than a guarantee. The residual failure is the one DD-35 describes: a dependency reaches for something new, we do not see it, and a user below the real floor installs an extension that dies on its first mount.
- **Why the alternative was refused rather than deferred:** the honest full answer needs type information — knowing that the receiver of `.take(` is an Iterator and not an array — which means an AST pass with types over a **minified vendor bundle**, where the types have been erased twice over. The nearest packaged tool, `eslint-plugin-compat`, does not help either way: it lints source and skips `node_modules`, which is exactly the blind spot this exists for, and no linter is configured in this repository at all (`DELIVERY.md` §4 defers that as its own task). Shipping the partial check now is what makes the *next* `Object.groupBy` loud; waiting for the complete one is how DD-35's rule stayed unenforced for a year.
- **Full / target approach:** a real compatibility pass over the bundle — either type-aware analysis, or the browser-vendors' Baseline tooling once it can be pointed at built output rather than at source. Either would subsume the `unchecked` list entirely, and the list is deliberately shaped as the input to that work: it is the exact inventory of what a better tool would have to buy us.
- **Revisit when:** a linter is configured for the monorepo (the same task that unblocks the AST route), **or** the first time a floor violation reaches a user despite a green scan — at which point the `unchecked` list names the suspects on day one instead of the investigation starting from nothing.

---

## Resolved

Former trade-off rows whose recorded limitation has since been fixed. Kept as one-line records; the ids stay reserved.

- **T-32** — the manifest `host_permissions` origin was hardcoded (`http://localhost:3000/*`) while the runtime read `WXT_BACKEND_URL`, so the two could drift once a production URL existed — a mismatch silently blocks background fetches. **Resolved 2026-07-21 (CI/CD prereq P1, `docs/DELIVERY.md` §6):** `wxt.config.ts` now uses the `manifest: () => ({...})` function form and derives the backend origin from the same `WXT_BACKEND_URL` the runtime reads (mode-aware localhost fallback: e2e → :3100, else :3000), so the manifest origin and the runtime URL can no longer drift.
- **T-34** — exhausted translation retries left a card showing "Translating…" forever with no distinct failed state. **Resolved in the redesign polish (2026-07-21):** the deck derives a `failed` state from the retry bookkeeping (`attempts >= MAX_ATTEMPTS`) and `CardsPanel.vue` shows **"Translation failed" + Retry** (Retry → `translate/retry` → `clearRetryEntry` + a fresh pass). The underlying design stands and needed no schema change: retry bookkeeping (`attempts`, `nextAttemptAt`) lives in a separate `local:translation-retry` item, not on `StoredCard` (which mirrors the cloud `cards` schema) — exactly the "add a flag to the bookkeeping item" path the row anticipated.
- **T-35** — keyboard events in the combobox picker passed through to YouTube's player shortcuts. **Resolved in Story 2.5** by a single target-filtered bubble-phase `keydown`/`keyup` guard on the overlay root (`isEditableTarget` predicate + `stopPropagation()`): stops keystrokes originating from any SayAgain text input before they reach YouTube's `document` listeners, while preserving Reka's internal navigation and YouTube shortcuts when no SayAgain input is focused.
- **T-36** — hover-to-pause did not hold the pause while the cursor was over our own open UI. **Resolved in Story 2.6** by a third `interactionOpen: () => boolean` parameter to `use-hover-to-pause.ts` and a single `reconcile()` predicate (`enabled && (insideSubtitle || interactionOpen())`); the first-run prompt is the pause trigger, the settings picker deliberately is not. Single enforcement boundary in the composable — no pause calls in components. T-27 stays open; T-36 ≠ T-27.
- **T-56** — the legacy MVP sidebar removal, deferred on 2026-07-18 because ~19 e2e specs still exercised it. **Resolved 2026-07-22:** `Sidebar.vue`/`SidebarAccount.vue`/`LanguagePicker.vue` deleted, the `showLegacySidebar` mount/gate removed from `App.vue`, the e2e specs rewritten onto the redesign surfaces (CardsPanel / settings window / AuthPage) or dropped as duplicates, the `openSidebar` helper deleted, the e2e mount anchor switched to "`say-again-ui` attached". Production and e2e no longer diverge.

---

## Notes

- The driving constraint behind most of these is the MVP time target (a few days, up to a week). Each trade-off exchanges completeness for speed while keeping a clean seam so the full approach can be added later without a rewrite.
- T-1 / T-2 / T-3 are a connected set: the Node-as-boundary decision is what moves authorization into our code and keeps Supabase swappable. Treat them together when revisiting the backend.
- **T-17 history:** `POST /translate` shipped public in Story 2.1 with no auth middleware and no per-IP rate limiting — bounded only by the Zod input cap (1000 chars), the `translations` cache (T-30), and a vendor-side spend cap that was believed to exist and did not (DW-99). The Epic 3 security audit (2026-07-02) added an app-level per-IP fixed-window rate limiter across all public routes (`/translate` 30/min, `rate_limited` 429). On 2026-08-09 DD-36 added the first real bound on spend — a daily character budget of our own, reserved in the database before each vendor call. Per-account quotas and moving the coarse throttle to an edge/gateway layer remain deferred (DW-7).
