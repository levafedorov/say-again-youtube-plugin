# DD — SayAgain MVP
**Updated:** 2026-07-31 | **Status:** Approved

---

## 1. Overview

This document describes the design for the MVP stage of SayAgain. It implements `docs/mvp/srs.md` and `docs/mvp/urs.md`.

The MVP is a browser extension for capturing and replaying phrases on YouTube, backed by persistent storage, translation, accounts with cloud sync, and a Stripe-backed subscription.

Diagrams are in `docs/mvp/dd/` (see §10).

---

## 2. Architecture Overview

Three cooperating parts:

1. **Browser extension** (WXT, Vue 3, Pinia) — runs in the user's browser. Captures phrases on YouTube, stores them locally, renders all UI. For anything networked it talks **only to the Node backend** — never to Supabase directly.
2. **Backend service** (Node.js 24) — the single API the extension talks to. Owns all networked operations: authentication, card sync, translation, and the Stripe webhook. This API is the boundary that keeps Supabase swappable (DD-04, DD-05).
3. **Supabase** — sits **behind** the Node backend as the backing store: Postgres (cards + profile/subscription) and Supabase Auth (identity). The extension has no direct line to it.

```
Extension ──(all API calls)──▶ Node backend ──▶ Supabase (Postgres + Auth)
   │                              │
   │                              ├──▶ Translation API
   │                              ▲
   └──(open Payment Link)──▶ Stripe ──(webhook)──▶ Node backend
```

See `dd/01-system-architecture.drawio`.

---

## 3. Technology Decisions

### DD-01 — Frontend stack
**Decision:** WXT (builder), Vue 3, Pinia (state), TypeScript.
**Rationale:** WXT produces MV3 + Firefox builds from one codebase and provides the shadow-root UI helper we rely on. TypeScript types the `VideoPlayerAdapter` interface and the Pinia stores, catching bugs at the boundaries between layers.

### DD-02 — Reka UI for component primitives
**Decision:** Use **Reka UI** (v2.x) for UI primitives.
**Rationale:**
- Unstyled/headless primitives (small CSS, matches our minimal-overlay approach), WAI-ARIA accessible (focus trap, keyboard nav, ARIA wiring we'd otherwise hand-roll).
- Per-component ESM imports — **tree-shakeable**; we ship only the primitives we use. The content script is injected into every YouTube page, so bundle weight matters (memory / UI-render NFRs).
- We use Reka UI for **behavior and accessibility** only (focus management, keyboard nav, ARIA); overlays render **inline** without any portal/teleport — see DD-03.

**Primitive needs:** a Switch (hover-to-pause), a language selector, a first-run modal, a delete confirmation.

### DD-03 — Shadow-root UI rule: no portal outside plugin-owned roots
**Decision:** No component may portal content to `document.body` or any DOM the plugin does not own. Page-level overlays are rendered **inline** inside the full-viewport shadow host using `position: fixed` with viewport coordinates. The **one sanctioned `<Teleport>` pattern** is teleporting into the plugin's *own* caption-layer / control-bar shadow hosts inside `#movie_player` (`use-caption-layer-host.ts`, `use-control-bar-host.ts` — the rolling strip, capture popup, player banner, first-capture hint, settings/first-run windows, and control-bar controls all mount this way): those hosts are plugin-created shadow roots that receive a copy of the compiled CSS, so styles, focus, and outside-click handling stay within plugin-owned boundaries. The control-bar hover label stays inline too — no portal (DD-15, resolved). Reka UI primitives are configured with portalling disabled and used only for in-place behavior.
**Rationale:** content portalled to `document.body` escapes the shadow root and loses its scoped styles. Shadow-DOM correctness is broader than the teleport target — focus trapping, outside-click detection, and `aria-*` id references can also break across the shadow boundary. Rendering inside plugin-owned shadow roots keeps content, styles, and focus inside boundaries we control.

### DD-04 — All backend logic through one Node.js 24 service
**Decision:** Everything networked goes through a single **Node.js 24 + TypeScript** service (current active LTS, supported to Apr 2028) using a lightweight framework (**Hono** recommended). The extension talks **only** to this service — card sync, translation, authentication, and the Stripe webhook. We do **not** use Supabase Edge Functions, and the extension never calls Supabase directly.
**Rationale:** the Node API is a deliberate **boundary**. Because every client talks only to our API, Supabase is hidden behind it and can be replaced later without touching any client.

### DD-05 — Supabase as the backing store behind Node (auth via Option 1)
**Decision:** Supabase is used **only behind the Node service**: Postgres for data, Supabase Auth for identity. The extension holds an opaque session token and always sends it to Node; Node verifies it and performs all data access. Authentication uses **Supabase Auth server-side (Option 1)** — Node delegates sign up / sign in / **password reset** to Supabase Auth rather than rolling its own password handling.

Two sign-in methods are offered, both via Supabase Auth:
- **Email + password** — sign-up requires **email confirmation** via a **6-digit OTP code**: Supabase emails the code (the email template uses `{{ .Token }}`, not a link), the user enters it on the auth page, and Node verifies it (`verifyOtp`, type `email` — the Supabase JS type for OTP sign-up confirmation, considerations T-40) to activate and sign in the account. **Password reset** works the same way — Supabase emails a recovery code, the user enters it on the auth page with a new password, and Node verifies the code (`verifyOtp`, type `recovery`) then sets the password (`updateUser`). Using codes instead of clickable links is deliberate: an email link can't open a `chrome-extension://` page, so codes keep the whole flow inside our auth page with **no hosted web page** (considerations T-22). Supabase has no hosted "set new password" UI, so a link would have forced us to host one anyway.
- **Google OAuth** — accounts arrive pre-verified, so no separate confirmation step. The OAuth dance is the **one** place a browser-level redirect touches Supabase directly: the extension obtains the provider authorize URL from Node (`POST /auth/oauth/google`, which calls Supabase `signInWithOAuth({ skipBrowserRedirect: true })`), runs it through `chrome.identity.launchWebAuthFlow` with the extension's `chromiumapp.org` redirect, and Supabase returns the session in the redirect fragment. The flow is the **implicit** OAuth flow (`flowType: 'implicit'`), not PKCE — a stateless backend with `persistSession: false` cannot hold the PKCE `code_verifier` between requests (considerations T-41). This is a **user-agent redirect to the identity provider, not a data API call**, so it does not violate DD-04 — and the returned tokens still flow to the background worker, the sole token owner (§4.1), exactly as the email/password path does. Requires the `identity` browser permission (CON-10).

**Rationale:** keeps the swappable boundary from DD-04 while avoiding building our own auth (password hashing, sessions, reset, OAuth). Per-user isolation is enforced in Node application code — every query is scoped to the caller.

### DD-06 — Stripe via hosted Payment Link, managed via Customer Portal
**Decision:** Upgrade opens a Stripe **Payment Link** (no in-extension card form). A Stripe webhook → Node → Supabase updates subscription status. Upgrade **requires a signed-in account**: the extension appends `?client_reference_id=<user_id>` to the link so the webhook can tie the payment back to the user (see §5, DD-09); a signed-out user is routed to the auth page first.

**Managing / cancelling** a subscription is delegated to the **Stripe Customer Portal** — there is no in-extension billing UI. A "Manage subscription" control (cards panel, DD-09) calls Node (`POST /billing/portal`), which creates a Stripe billing-portal session for the caller's stored `stripe_customer_id` (§6) and returns the one-time URL; the extension opens it in a new tab. The user cancels there; Stripe then fires `customer.subscription.deleted` / `.updated`, which the **existing** webhook (§5.3) maps to `canceled` — so cancellation needs no new server logic beyond creating the portal session.
**Rationale:** validates willingness to pay and lets users self-serve cancellation without building any billing UI. No PCI surface in the extension; Stripe owns the entire payment and cancellation flow.

### DD-07 — Styling via CSS Modules, injected into the shadow root
**Decision:** Component styles use **CSS Modules** (scoped, no global leakage). The compiled CSS is injected into the **shadow root** (via WXT's shadow-root UI), never `document.head`. No utility framework.
**Rationale:** Reka UI is unstyled, so we own styling. The UI surface is small (capture popup, cards panel, toggle, language selector, two small modals); CSS Modules keep styles local and readable inside the shadow boundary.

### DD-08 — Tree-shakeable icons
**Decision:** If icons are needed, use a per-icon ESM import set (e.g. `lucide-vue-next`); no icon fonts or barrel imports.
**Rationale:** the content script is injected into every YouTube page; only the icons actually used should reach the bundle (memory / UI-render NFRs).

### DD-09 — Account UX across two surfaces (popup removed in Story 3.6)
**Decision:** Account features are split across two surfaces:
- **Cards panel** (on YouTube, fully under our control — formerly "sidebar", DD-14) — every message we need to show proactively: the card counter, the limit-reached notice, the account nudge, the **Upgrade** button (opens the standalone upgrade page / Stripe Payment Link in a new tab; **requires a signed-in account**, so for a signed-out user it routes to the auth page first, then opens the link with the user's `client_reference_id` — see DD-06, §5). The cards-panel header contains a **profile icon** with three states: (1) not signed in → text link "Sign in / Sign up" that opens `auth.html`; (2) signed in, free → profile icon + dropdown: "Sign out", "Go Pro" (opens the Payment Link flow — considerations T-48); (3) subscribed → distinct pro icon + dropdown: "Sign out", "Manage subscription" (opens the Stripe Customer Portal — DD-06, T-49). The panel reads session state via `auth/get-session` message to the background worker (pull on open, after sign-out, after `session-established`) — never reads `chrome.storage.local` directly (NFR13). The three-state profile-icon model is retained from the pre-redesign design; only its styling and its host surface (docked sidebar → slide-in cards panel) change.
- **Auth page** (`auth.html` in a new tab) — the one place authentication lives: email/password sign up / sign in, **Continue with Google** (OAuth), **Forgot password?**, and password-recovery (all DD-05); on first sign-in it runs the local→cloud upload. Restyled as a standalone full page (UX-DR-10).
**Rationale:** the popup extension page cannot be shown automatically (e.g. on hitting the card limit), so all account messaging lives in the cards panel, which is summoned on YouTube. Removing the popup eliminates a redundant surface; the cards-panel profile icon gives the same sign-in/sign-out access without requiring a separate click on the toolbar icon. On Sign out, the local card cache is cleared and the on-page list empties; signing back in re-hydrates it from the cloud.

### DD-10 — Monorepo with pnpm workspaces
**Decision:** Extension and backend live in one repository, structured as a **pnpm workspace monorepo** with three packages:
```
/
  packages/
    extension/   — WXT + Vue 3 + TypeScript (browser extension)
    backend/     — Node.js 24 + Hono + TypeScript (API service)
    shared/      — shared TypeScript types (API request/response contracts)
```
**Rationale:** both packages are TypeScript, so the API contract between them is expressed as types in `shared/` and imported by both sides — if a backend endpoint changes and the extension client is not updated, the compiler catches it immediately. A single repository also means atomic commits when a feature spans both packages, and one CI pipeline for the whole system.

### DD-11 — Testing strategy
**Decision:** **Vitest** is the unit-test runner for both packages (no Vue Test Utils). Client-side end-to-end flows are covered by a **Playwright e2e harness** (`packages/extension/e2e/`) that loads the **built extension** in real Chromium against **local snapshots** of the YouTube page (`e2e/pages/*.html`) and a scriptable **fake backend** — live YouTube/Supabase/Stripe are never touched. What each test covers is mapped in `e2e/COVERAGE.md`.

| Layer | Tool | Target coverage |
|---|---|---|
| Backend API endpoints | Vitest + Hono test client | ~80% |
| Pinia stores + pure composables | Vitest | ~70% |
| Client user flows (built extension, snapshot pages, fake backend) | Playwright e2e harness | per `e2e/COVERAGE.md` |
| Live-YouTube-DOM behavior (real player/subtitle markup) | **Live-YouTube suite** (`e2e/live/`, run by hand) + manual testing | the checks in `e2e/live/checks/` |
| Real external services (Supabase mail, Google OAuth, real Stripe pay/cancel, RLS) | Manual / canary | — |

**Rationale:** backend endpoints are the critical boundary (DD-04) and test cleanly in isolation. Stores and pure composables contain business logic that is straightforward to unit-test. The e2e harness runs against local snapshots deliberately — no flake from ads, A/B experiments, or redesigns; deterministic and fit for every commit. The gap that leaves — code coupled to YouTube's **live** DOM — is covered by the second, opposite suite below, which drives the production build against real youtube.com. The residual gap after both is one of *timing*, not of coverage: the live suite is started by hand, so a YouTube change is still found when someone looks rather than when it happens (T-18, DW-58).

**Two opposed halves, on purpose.** The snapshot suite buys determinism by removing YouTube; the live suite buys reality by putting it back, and each is blind exactly where the other sees:

| | Snapshot suite (`e2e/`) | Live suite (`e2e/live/`) |
|---|---|---|
| Build under test | e2e build (`--mode e2e`), fake backend | the **production** build, real backend config |
| Page | local snapshots of YouTube | real `youtube.com` |
| Runs | in CI, on every push and pull request against `main` | by hand (`e2e:live`), deliberately never in CI |
| Speed | seconds | minutes — mostly waiting out real ads (a measured pre-roll ran 75 s) |
| Outcomes | pass / fail | pass / fail / **INCONCLUSIVE** |

The live suite exists because a snapshot has **no YouTube router, no real embedded player and no ads** — a whole class of behavior is invisible there in principle. Its third outcome is the honest one: when a run cannot decide (an ad outlived the observation window, say) it reports INCONCLUSIVE rather than inventing a verdict; that is not a failure and the right response is to run it again. It is **mandatory after changes to navigation, seeking and the review player, and before a release**; the harness and its traps are documented in `e2e/live/README.md`. Its arrival closed the sniffer's coverage gap (DW-70, 2026-07-29) — and turned up the reason it had looked impossible: YouTube answers `/api/timedtext` with `200 OK` and an empty body to a client it treats as unattested, which is what an automated browser looks like by default.

**Still deferred: the *scheduled* canary.** What does not exist is the **daily, unattended** run (DW-58, T-61). The live suite must be started by a person, so it catches a YouTube change on the day someone thinks to look, not on the day it happens — the same detection hole as T-18 (no external error reporting). The deferred measure is a small set (2–3) of those checks running on a schedule: their job is not to test our code but to be the first signal that YouTube moved. A failing canary means "fix the adapter selectors", not "the build is broken", so they stay off the commit path — live YouTube is unstable and must never block a commit; on Linux CI they would wrap in `xvfb-run`.

**Second live coupling: YouTube's navigation event (DD-22).** Since the routing trigger moved onto YouTube's own `yt-navigate-finish`, the scheduled canary has a second obvious member — a smoke test that a real in-page navigation still fires the event. The snapshot suite cannot cover this (the fixtures have no YouTube router; the e2e tests dispatch the event synthetically, which proves *our* handling, not that YouTube still sends it), and the live suite covers it only when somebody runs it. Unlike a broken selector, a vanished event degrades rather than breaks: the DD-22 watchdog keeps routing navigation off the URL poll and logs one console warning. That is why the scheduled canary is recorded as deferred work rather than built with the epic — the failure it detects is already survivable.

**Refinement (mvp-code-qa, considerations T-28):** "pure composables" includes the capture composables (`use-subtitle-capture`, `use-hover-to-pause`) whose only DOM coupling is `window`/`document` listener registration plus reaching the page through the `VideoPlayerAdapter` seam. They are unit-tested by mounting through a no-op renderer, stubbing `window`/`document` to capture the registered handlers, and mocking the adapter — so their guard/delegation/timing logic is covered **without** simulating YouTube's live DOM. Only code that genuinely needs that live DOM — the adapter implementations, MutationObserver wiring, and Vue components — stays "Manual"/"Skip" above.

### DD-12 — Request validation with Zod 4 Mini (schemas in `shared/`)
**Decision:** Validate all backend request bodies — `/cards`, `/profile`, `/translate`, auth routes — with **Zod 4 Mini** (imported from `zod/mini`, standalone `zod@4` — corrected 2026-07-23 from the superseded `zod/v4-mini` path; see srs.md A-06). The schemas live in the `shared/` package (DD-10): the backend validates against them at runtime, and both packages derive their TypeScript types from the same schemas. The **Stripe webhook is the one exception**: its validation is the Stripe signature check plus the SDK's typed `Stripe.Event` — a hand-rolled Zod model of Stripe's large event object would be brittle and impractical; only the extracted fields (`client_reference_id`, `customer`) are checked (considerations T-47).
**Rationale:** one definition yields both runtime validation and static types, so the API contract cannot drift between extension and backend. Zod 4 Mini's functional API is tree-shakeable, keeping unused schema code out of the extension bundle (memory / UI-render NFRs).

### DD-13 — Translation provider: Google Cloud Translation (v2 Basic)
**Decision:** The MVP translates through **Google Cloud Translation API v2 (Basic)** via the official `@google-cloud/translate` Node SDK, called **only** from the `TranslationProvider` boundary (§5.2). The server holds the credentials; the extension never sees them. The fixed supported-language list in `shared/` (§4.4) is the subset of Google's translation target languages we expose.
**Rationale:** broad target-language coverage (~135 languages) so the native-language list can stay wide for learners whose own language is anything; low cost ($20 per million characters) — negligible for short subtitle selections, which are length-capped by Zod (DD-12); an official, maintained Node SDK; results are deterministic per `(text, targetLang)`, matching the immutable `translations` cache (§6); and built-in **budget caps + billing alerts** (Cloud Budgets) that satisfy the spend-cap control in §9. The provider stays swappable (DD-04, §5.2): replacing it touches only this one adapter, so the choice is reversible if quality or price disappoints.

### DD-14 — Cards panel is a slide-in overlay, not a docked column
**Decision:** The saved-cards surface (formerly "sidebar", now the **cards panel**) renders **inline inside the shadow host** (DD-03 still holds — inline, `position: fixed`, no teleport) but **animates in/out and reserves no permanent layout space**. It slides in over the video from the right on the watch player, and from the page's right edge over the recommendations on a full watch page. It is opened/closed from a **Cards button in the player control bar** carrying a count badge. The term "sidebar" is replaced by "cards panel" throughout the design.
**Rationale:** the redesign's on-top-of-native principle (UX-DR-01) — the plugin adds no permanent chrome; the panel is summoned on demand and gives its space back. No data-model or storage change; this is a rendering/animation and entry-point change only.

### DD-15 — Hover labels: resolved inline, no portal
**Decision (resolved, Story 5.5, 2026-07-16):** UX-DR-05's instant hover labels are rendered **inline — option (b), no portal** — keeping DD-03 fully intact. On the control bar the label is positioned **above** the button (`bottom: 100%`) so it stays within the player clip in the wide placement; in the narrow placement (player ≤520 px, where the Cards button moves to the player's top-left corner) the host exposes a reactive `placement` and the label renders **below** instead, so it never clips the player edge. Every icon button also carries a native `title` with the same text as the accessibility baseline. The mockups' portaled look (label spilling through the player's bottom edge) was a small accepted visual deviation.

**Control-bar controls placement.** The redesigned pills, the Cards button, and the whole-line control-bar pill live **in YouTube's player control bar**, injected through the shared **control-bar host** (`use-control-bar-host.ts`): a plugin-owned shadow host with copied CSS placed into `.ytp-right-controls` (wide) or the player's top-left corner (narrow ≤520 px), with a `MutationObserver` re-attach and `ResizeObserver`-driven responsive placement.

### DD-16 — Rolling subtitle strip
**Decision:** The plugin renders its **own rolling subtitle strip** that replaces the native caption line, with a per-word karaoke highlight and capture-from-strip (SRS §4.13). The **fallback floor** is load-bearing: **json3 (per-word karaoke) → native captions (never a frozen/blank strip)**; without json3 the user simply sees YouTube's normal captions. The feasibility study's middle layer (a DOM caption-appearance-time source giving a line-level strip on non-json3 tracks) is a **deferred enhancement, not a safety layer** (considerations T-55) — the never-worse-than-native guarantee holds without it. Tracks whose json3 arrives as whole blocks (distinct-word-start ratio < 0.8) degrade to line-level display with no karaoke pill.

**The suppression floor is six terms, owned by one module.** "The strip has live data" is only half the condition; the other half is whether we may paint in the player's caption layer *at all*. That decision lives in a single pure predicate, `canDrawInCaptionLayer` (`lib/player-ui/strip-visibility.ts`), and every surface in the caption layer is derived from it so the list can never be restated and go stale. All six are read from the adapter once per frame, and each is a reason to hand the caption line straight back to YouTube:
- **a player exists** to anchor to;
- **YouTube is not suppressing its own caption line** (fullscreen's "scroll up for recommendations" panel) — we mirror its intent rather than cover the space it just made;
- **no ad is on screen** — an ad's `<video>` and its timedtext belong to the ad, not to the content we captured;
- **not the corner miniplayer**, where a full-width strip has no place;
- **not a live stream**, whose transcript is incremental or absent, so a static-cue strip would be stale;
- **captions are switched on** in YouTube's own CC control. This term is user-visible and load-bearing: we hide the native line and draw our own, so without it *the "turn subtitles off" button could not actually turn subtitles off*.

**Caption activation is ours, not the viewer's chore (Variant 1).** The plugin turns YouTube's captions **on by itself** and selects the auto-generated (ASR) track in the video's **original** language, so the strip has a per-word transcript without the viewer ever clicking CC (SRS §4.13, CON-03). Translation happens later, on the capture card — never on the strip — which is why the original ASR track is chosen rather than a translated one; on a multi-audio video the ASR track whose language matches the audio actually playing is preferred. If the video carries no ASR track at all, the first/default (manual) track is enabled instead, giving a line-level strip. The activation **holds off entirely while an ad is showing** — during an ad the player's tracklist and CC button belong to the ad, so touching them would strand the real video on the ad's language and flicker the CC button — and it **retries a bounded number of times** (the player element may not be upgraded yet, and a single off→on toggle silently no-ops on a cold caption engine), verifying success by the only honest signal there is: a json3 body actually landing. When the attempts run out it says so, which is what stops the placeholder below from shimmering forever.

**Why the main-world sniffer owns it.** Enabling a track means calling `#movie_player`'s own undocumented player API (`getOption('captions','tracklist')` / `setOption('captions','track')`). Those methods are page JavaScript, and the isolated world cannot reach them — so the logic lives in the `world:MAIN` timedtext sniffer (§4.3), triggered by a message from the isolated side, mirroring the channel that already carries the sniffed timedtext body back the other way. This is the same boundary the sniffer already exists for; no new one is introduced.

**Placeholder skeleton while the answer is unknown (`SubtitleSkeleton.vue`).** When the transcript has not arrived yet, the strip's place is held by three shimmering placeholder bars rather than by a sentence. They are derived from the same `canDrawInCaptionLayer` floor, plus one honesty term: the skeleton draws only while we might still get a transcript — not merely while we lack one. That term goes false only on a **positive** answer of zero caption tracks (read from the page's own player response) or on the auto-enable attempts running out; an *unknown* count counts as still trying. The two costs are not symmetric: a needless few seconds of shimmer on a captionless video ends in the honest notice anyway, whereas telling someone whose video carries dozens of caption tracks that it has none is the exact lie this exists to remove. The skeleton also waits **400 ms** (`SKELETON_DELAY_MS`) before appearing at all — a transcript usually lands in two or three hundred milliseconds, and a shimmer that appears and vanishes on every video reads as a glitch rather than as progress. The delay can only ever remove a skeleton, never add one, so every suppression term above still decides on its own.

**Anchoring (finalized from the spike, shipped in Epics 5–7):** the strip renders in its **own shadow host inside `#movie_player`** (never mutating YouTube's nodes), through the shared caption-layer host (`use-caption-layer-host.ts` — also used by the capture popup and player banner) with copied CSS and `MutationObserver` re-attach; it survives seek, fullscreen/theater/resize, and SPA navigation. The strip's interactive zone is confined to the text width (the band beside the text is click-through). The transcript store drops the previous video's words on navigation and caps the scroll-back history buffer (40k words / 5k cues — memory NFR; DOM virtualization stays deferred, T-54).
**Rationale:** the timing data already exists in memory (the json3 parse behind the replay head-start); the risk was lifecycle/layout and the missing-track case, not the timing math — the shipped host mechanism plus the fallback floor address both, per `docs/temp/rolling-subtitles-feasibility.md`.

### DD-17 — One-shot reload-surviving handoff for cross-video deck replay
**Decision:** Cross-video "play again" from the cards panel passes the "reopen this card" intent through a **one-shot `browser.storage.local` record** — `local:pendingCardReplay` `{ cardId, videoId, setAt }` — written (and awaited) immediately before navigation and consumed on content-script mount. Consumption is **clear-first**: the record is deleted before any checks, so it can never fire twice; it is then honored only when its `videoId` matches the mounted video and it is younger than a short TTL (2 minutes) — otherwise it is silently dropped. On the destination, the popup is prefilled from the stored card through the **same `SelectedPhrase` path as a live capture**, extended with an optional `preset` (stored translation + language + card id): the single `selectedPhrase` watcher in `content/App.vue` remains the only place that decides translate-vs-preset (one enforcement boundary), and `CapturePopup` stays presentational.
**Rationale:** the in-memory one-shot intent pattern (`pending-upgrade.ts`) does not survive a full reload, and `?t=` alone can only position the video — it cannot open UI. A storage one-shot mirrors the existing `local:*` repository pattern, survives the reload, and its clear-first + videoId + TTL guards make a stale or mismatched record harmless: a plain reload never spontaneously opens a card (AC-77).

**Hydration/ad resilience (two-layer):** the storage record alone is not enough on a real watch page. While YouTube hydrates it keeps rewriting the URL (dropping the `?t=` it just applied, adding tracking params), and around every ad it swaps the player — and the content script **rebuilds the whole Vue app on each `wxt:locationchange`**. With only the one-shot record, the first mount consumes it and opens the replica, then the next hydration/ad remount tears that app down and never brings the card back (the card flashes and vanishes). So the reload-surviving record is paired with an **in-memory `ReplayLatch`** (module-level state that survives app re-mounts within one document, gone after a full reload): the first mount consumes the record and sets the latch; every later remount re-opens the replica from the latch until the user dismisses it (the `selectedPhrase` watcher clears the latch on dismiss / on a different capture). The opener is **ad-aware** — it polls and shows the card only once the real target video is on screen (`!isAdPlaying()`, player present, `document.readyState === 'complete'`), so the replica appears **after** the pre-roll ad, not over it. The one-time fragment replay fires only on the first open, so a later remount never yanks playback back to the phrase start. Because the latch is gone after a full reload and the record is already consumed, a plain reload still never reopens a card. **Update (DD-20, Story 10.3; DD-22):** the "rebuilds the whole Vue app on each `wxt:locationchange`" premise no longer holds — first because a **same-video** URL churn — that is now a mount no-op, so the replica is opened once and simply stays (no out/in/out flicker); and second because `wxt:locationchange` is no longer the primary trigger at all (DD-22) — YouTube's own navigation event never fires for churn. The latch + ad-aware opener still cover the genuine remounts that remain: the destination's first mount after the full reload, and a switch to a different video.

**Update (DD-23, Story 11.3).** This decision was originally written around the full-page reload, because at the time that was the only cross-video path (T-10). It is not any more: from a **watch page** the navigation is in-page, and the record is now written before a navigation that may or may not tear the document down. Nothing in the mechanism had to change, which is the point — the record is *storage*, so it survives a reload, and it is simply still there after an in-page navigation; the destination's remount consumes it exactly the same way. The one thing worth stating plainly is where the intent is written at all: the **watch** container writes it before `navigateTo`, so a deck jump from a watch page re-opens the card at the destination. The **dashboard** deliberately does not — it has no replay opener to hand the intent to (DD-19), so a dashboard jump lands the user on the moment via `?t=` and leaves the card closed.

### DD-18 — Theme follows YouTube: one shared token block, per-root attribute binding
**Decision:** Page-level surfaces (SRS §4.15) are themed by **observing YouTube's own theme mark** — the `dark` attribute on the page's `<html>` element — via a composable (`isDark` read synchronously at mount, then a `MutationObserver` with `attributeFilter: ['dark']` for live switching). There is **no stored theme preference and no user-facing setting**. All theme-dependent colors live in **one shared plain-CSS token block** (`[data-sa-theme]` = dark values, `[data-sa-theme='light']` = light values, `--sa-*` custom properties); components consume only tokens, never raw palette hex. The theme attribute is **bound on each themed surface's own root element** (always an explicit `'dark' | 'light'`, never absent), not on a common ancestor.
**Rationale:** the plugin's UI spans the main `say-again-ui` shadow root **and** teleported hosts inside `#movie_player`, each with its own shadow root that receives a copy of the compiled CSS (`use-caption-layer-host.ts`); no single ancestor selector can reach all of them (page-level selectors don't cross shadow boundaries), but the copied stylesheet + a per-root attribute works everywhere identically. Watching YouTube's own attribute keeps the extension in lockstep with the page with zero configuration; deriving it from `prefers-color-scheme` would diverge whenever the user overrides the theme inside YouTube. Over-video surfaces (SRS §4.15 "what stays dark") simply never bind `light` — the watch-page settings window binds a hard `'dark'`, matching YouTube's own always-dark player menus.

### DD-19 — Second content-script surface: dashboard mount routing
**Decision:** The single content script (already matched on `*://*.youtube.com/*`) routes its UI mount by **surface**: `watch` (the existing full app) on `/watch` pages, `dashboard` (a thin app: right-edge tab + the cards panel + settings, SRS §4.14) on other `www.youtube.com` pages, and none on `/shorts`, `/embed`, `/live`, or non-`www` subdomains. Both surfaces mount the same shadow host (`say-again-ui`) through the same mount/teardown path (full remount per routed navigation — which navigations reach the router is DD-22's job — guarded by the monotonic mount counter). The dashboard app reuses the **presentational** `CardsPanel` unchanged; watch-only wiring (transcript status, "current video only" filter, in-player teleports, adapter loops) stays in the watch container. Cross-video play from the dashboard uses the existing `navigateTo` full-reload path (DD §7 Replay). The dashboard panel's open state is its **own persisted ui-state key** (`dashboard_open`), separate from the watch panel's `cards_panel_open`.
**Rationale:** the content script already runs site-wide — only the mount gate was watch-only, so no manifest/permission change is needed. A separate thin container keeps the watch app free of "is there a player?" branches and the dashboard free of dead adapter wiring; the shared presentational panel guarantees the two surfaces can't drift visually. A separate open-state key prevents a panel left open on a watch page from surprise-opening over the home feed (and vice versa) — the two surfaces are entered differently and deserve independent state.

### DD-20 — Single mount-readiness boundary (wait for YouTube to settle)
**Decision:** The content script gates its shadow-root mount on a **single readiness boundary** placed in `mountUi` (`entrypoints/content/index.ts`), not in each app's template — so every surface (watch app, dashboard app, and any future one) inherits the wait without knowing about it. A plain-TS helper `whenYouTubeSettled(surface, adapter)` (`lib/youtube/youtube-settled.ts`) resolves on the **first** of a per-surface signal, a page fallback, or a hard timeout:
- **Signal.** `watch` → the video player root exists (`adapter.getPlayerRoot()`, the same seam every already-safe surface keys on and the DD-17 replay opener polls). `dashboard` → YouTube's masthead is rendered with content (`adapter.isMastheadRendered()` — `ytd-masthead`/`#masthead-container` present **and** with child elements, distinguishing the hydrated element from a bare server stub). The signal is checked synchronously first, then polled at `SETTLE_POLL_MS` (100 ms).
- **Per-surface latch.** A module-level in-memory `Set` of already-settled surfaces (DD-17 latch lineage: it survives Vue app re-mounts within one document, and is gone after a full reload). Once a surface has settled, its later SPA remounts mount immediately — the UI never re-hides on navigation. The latch is **per surface, not per document**: the home→first-watch transition still waits for the player, so nothing flashes during `/watch` hydration.
- **Fallback → timeout.** If the signal never appears (an A/B DOM variant), `document.readyState === 'complete'` releases the mount; and a hard `SETTLE_TIMEOUT_MS` (5000 ms) is the absolute backstop so the extension **never fails to appear** (NFR11). Ads do not gate readiness — the player root exists during a pre-roll, so settle passes and ad-awareness stays where it belongs (DD-21, DD-17).

Two flicker bugs are closed on this boundary: (1) the "Subtitles not detected." notice is re-armed as a **settle-grace timer** (matching `NO_SUBS_SETTLE_MS`) with a self-healing poll that clears it if a player appears, instead of a one-shot instant check in `onMounted` that never reset; (2) **dashboard→dashboard** navigations skip the teardown/remount (the navigation handler tracks the current surface and leaves a mounted dashboard in place — safe because the dashboard app reads nothing from the URL), so the right-edge tab no longer blinks on every step between no-video pages; and **watch→same-watch** is skipped the same way, keyed on the `?v=` video id. YouTube churns a watch page's URL several times while hydrating it (dropping `?t=`, adding tracking params) **without changing the video**, and rebuilding the whole app on each churn made the auto-opened deck replica (DD-17) visibly flicker out/in/out — so a same-`?v=` change is now a mount no-op. Only a genuinely **different** video (`?v=` changed) still does the load-bearing per-video remount that resets the stores (DD-19). **Update (DD-22):** the churn that made both guards necessary is a property of the *old* trigger — a URL poll. On the native trigger YouTube announces only real navigations, so churn no longer reaches this handler at all; the guards remain because the poll is still armed as the watchdog, and they are what keeps that degraded path churn-safe.
**Rationale:** a single boundary at the mount point is the one enforcement seam — every surface is covered and no future surface has to remember to opt in (the alternative, a `v-if="settled"` per app, leaks the policy across components and still runs store hydration before the page is ready). Delaying the mount costs nothing user-visible: the long-lived MAIN-world timedtext sniffer (`document_start`) keeps buffering during the wait, and `App.vue`'s `onMounted` replays the buffered transcript, so no capture/transcript work is lost by waiting for the player.

### DD-21 — Ad-quiescent subtitle interaction
**Decision:** While the player shows an ad (`ad-showing` / `ad-interrupting` on the player root, the existing `adapter.isAdPlaying()` check), **all subtitle interaction is suppressed** through a small number of shared seams rather than scattered per-component guards:
- **Selectable-caption CSS is scoped off during ads.** `getSubtitleSelectableCss()` (injected once when the content script starts, via `injectSubtitleStyles`) qualifies its selectors with `:not(.ad-showing):not(.ad-interrupting)` on the player root, so native captions stop being selectable (text cursor and `user-select` revert) the instant an ad starts — with no JS race.
- **One JS entry guard.** `use-subtitle-capture.ts`'s `handleMouseUp` — the single place a native-caption selection becomes a `selectedPhrase` — returns early when `adapter.isAdPlaying()`. Because that is the only source of a native selection, everything downstream (the `selectedPhrase` watcher, popup open, translate, save) is covered without touching each.
- **Hover-to-pause** adds `!isAdPlaying()` to its hold predicate (`use-hover-to-pause.ts`), so hovering the subtitle area never holds an ad paused.
- **Same-video card replay** (`onCardsPlay` in `content/App.vue`) defers its seek until the ad ends (the same ad-aware poll DD-17 uses for cross-video), instead of seeking the ad's `<video>`.

The rolling strip and its own controls are **already** ad-gated (the `active` computed excludes `adPlaying`); this decision closes the paths **outside** that gate. A capture popup already open when a mid-roll begins is **not** closed (the phrase came from real content, not the ad — only new interactions are blocked), and the Cards button/panel stay usable (viewing saved cards during an ad is fine — only player/subtitle interaction is suppressed).
**Rationale:** the CSS scope is the cheapest and most robust layer (it removes the affordance itself, no timing window), and the single `handleMouseUp` guard is the one JS boundary that covers the whole capture pipeline — mirroring the "one enforcement boundary" shape already used for translate-vs-preset (DD-17) and hover-to-pause reconciliation.

### DD-22 — Navigation trigger: YouTube's own event, with the URL poll as a watchdog
**Decision:** The content script learns about in-page (SPA) navigation from **YouTube's own `yt-navigate-finish` event**, behind a `NavigationSource` seam, with WXT's `wxt:locationchange` retained as a permanently-armed **watchdog** rather than removed. Three pieces:
- **`NavigationSource`** (`lib/navigation/navigation-source.ts`) — a one-method seam, `subscribe(onNavigate) → unsubscribe`. Deliberately **not** a method on `VideoPlayerAdapter`: that interface is a query/command surface (§4.2), while this is subscription-shaped and owns a listener lifetime. It is a sibling adapter, so a future non-YouTube platform supplies its own without widening the player contract.
- **`YouTubeNativeNavigationSource`** (`lib/adapters/youtube-navigation-source.ts`) — the only file that knows the event's name. A **capture-phase listener on `window`** in the **isolated world**: YouTube dispatches the event on `ytd-app` with `bubbles` + `composed`, DOM events cross the isolated/main world boundary, and capture puts us first in the propagation path. It reads **only `window.location.href`, never `event.detail`** — the detail is a page-created object that Firefox's Xray vision hides from an extension world and that YouTube owns and may change freely.
- **`createNavigationTrigger`** (`lib/navigation/navigation-trigger.ts`) — a pure, injectable core (the `createSettleGate` shape, DD-20) that arbitrates the two feeds. A native event routes immediately and cancels any pending watchdog; a polled URL change that the native event already routed is swallowed; a polled change the native event does **not** claim within `NATIVE_NAV_GRACE_MS` (2 s) routes as `'fallback'`.

**Why a grace period at all.** Measured live on youtube.com (2026-07-24, search→watch, watch→watch, and the back button): YouTube changes the URL **0.3–1.1 s before** it fires `yt-navigate-finish`. The poll therefore routinely sees a navigation *first*, and without a grace every healthy navigation would route twice. 2 s is about twice the observed worst case; the degraded-mode ceiling is poll (≤1 s) + grace ≈ 3 s. Tuning it too short degrades to the pre-DD-22 behavior (one extra teardown+remount, absorbed by the mount counter), not to a broken one.

**What did NOT change.** The readiness gate (DD-20) still stands between the trigger and the mount — `yt-navigate-finish` means "YouTube settled the page", not "the new player DOM is usable". Remount semantics are untouched (DD-19): a different `?v=` still fully rebuilds the app. Both no-remount guards stay exactly as they were; on the native path they never fire (YouTube announces no churn), and they are precisely what keeps the watchdog path churn-safe. The **first** mount is still unconditional and event-independent: on a cold load `yt-navigate-finish` fires before a `document_idle` script can subscribe, so no `document_start` entrypoint was added to chase it.

**Observability.** No analytics exists (T-18), so: dev builds `console.debug` the source of every routed navigation; production emits **one** `console.warn` per document, and only when a watchdog-routed navigation passes the guards, changes what is mounted, **and** a surface was already mounted at the time. Same-video churn legitimately arrives through the watchdog and must stay silent — only a real surface change the native event missed indicates YouTube moved. The "already mounted" condition excludes cold load specifically: until the first mount commits, the no-remount guards have nothing to compare against, so hydration churn would otherwise be indistinguishable from a missed navigation and warn about nothing.

**Rationale:** the poll was never a navigation signal, only a proxy for one — it fires on every cosmetic URL rewrite and is up to a second late, which is the root cause the Epic 10 guards were built to paper over. Keying on the platform's own event removes that class of problem at the source and makes SPA navigation deterministically drivable in e2e for the first time. Keeping the poll armed (rather than choosing one source at build time behind a flag) is the same self-verifying, bounded-retry idiom used elsewhere: a build flag cannot help a user already running a shipped build, and the project deliberately ships no production escape hatches. The cost of the watchdog is one `setInterval` that already existed and one timer per navigation. A daily canary against live YouTube would give earlier warning than a user's console; it is recorded as deferred work (DD-11) because the watchdog already makes the failure survivable.

### DD-23 — Cross-video deck replay navigates in-page on a watch page
**Decision:** Pressing Play on a card for a DIFFERENT video no longer reloads the tab when it happens **on a watch page**. The adapter asks YouTube's own router to navigate, by dispatching a **`yt-navigate` event carrying a watch navigation endpoint** on `ytd-app` — the same object YouTube's own thumbnails carry. From a page with **no player** (the dashboard deck) the full reload stays.

**Why this is now possible — T-10 was wrong.** T-10 recorded cross-video replay as unavoidably a reload because "a content script can't navigate behind YouTube's isTrusted gate". That came from testing synthetic `popstate`/`pushState`, which YouTube's router does ignore — but the router never listened to history in the first place. It listens for `yt-navigate`. Verified live 2026-07-25 **from an extension's isolated world**: URL, player and page all change, the document is never reloaded, and YouTube fires its ordinary `yt-navigate-start`/`finish` pair. No trusted-event gate is involved on this path.

**Composition with DD-22.** Because the navigation is YouTube's own, it announces itself through YouTube's own event — so the navigation trigger routes the remount through the ordinary path and nothing special-cases a deck jump. The two decisions meet without a seam.

**Acceptance is checked, not assumed.** `ytd-app`'s handler runs synchronously, so by the time `dispatchEvent` returns the URL has already changed if the request landed. "Did the router take it?" is therefore a plain comparison rather than a timer, and a YouTube that stops accepting the event degrades straight back to the reload — the same primary-plus-fallback shape as DD-22.

**Why the dashboard still reloads.** An in-page navigation delivers no timestamp: YouTube accepts `startTimeSeconds` on the endpoint, writes `&t=` into the address bar, and still starts the video at 0 (verified live). On a watch page that costs nothing, because the DD-17 replay opener already places playback on the saved moment after the ads and has done so since Story 8.2. On a no-video page there is neither player nor replay opener, so the only thing that can apply the timestamp is YouTube itself, on a real page load. An in-page navigation plus our own seek was built and then **rejected**: a seek cannot reliably tell the destination's media from the transitional media around it, and one aimed near the end of a short video runs it to the end, after which autoplay carries the user to an entirely different video. Delegating to YouTube is both less code and more correct.

**Arriving AT the moment, not near it (Story 11.4).** Removing the reload exposed a second seam: YouTube starts every video at 0, and the DD-17 opener only places the position once the whole page has settled, so the user watched a second or more of the opening and was then yanked forward. The position is now placed at the **earliest instant a seek can stick** — when the destination's media reports metadata — by `landOnMoment` (`lib/navigation/land-on-moment.ts`), a pure injectable poll in the `createSettleGate` shape. Four constraints, each learned from a live failure rather than reasoned into existence:
- **The URL is not proof the player moved.** YouTube's router flips the URL synchronously and swaps the media a beat later; seeking in that window scrubbed *the video the user had just left*. So the adapter captures the media's `currentSrc` before navigating, and treats anything still matching it as "not arrived".
- **Never pause while the media is still loading.** An early cut pinned the video paused *throughout the wait*, to suppress the opening; live, that wedged the player at `readyState` 0 with no duration and it never started at all. Pausing exactly once, *after* a completed seek, is a different thing and is what the hold below does.
- **Hold the moment once it is placed, and let the card start playback.** Otherwise the saved moment is played twice — once because we arrived on it and playback carried on, and again a beat later when the DD-17 opener opens the card and replays the fragment. So the landing pauses, and whoever opens the card is what starts playback. A safety timer (`HOLD_FOR_CARD_MS`) hands playback back if nothing claims the hold, so a card that never opens cannot leave the user on a frozen frame. That safety judges by whether playback **ever started**, not by whether it happens to be running when the deadline arrives: the card's replay plays the phrase and then pauses at its end by design, and a deadline landing inside that pause would otherwise read as "nobody took the hold" and restart the video underneath the user.
- **Never scrub an ad, and outlast it.** Live testing hit a 193-second unskippable pre-roll, so the ceiling is minutes rather than seconds — anything shorter simply hands the job back to the late path this exists to pre-empt.
- **Only while the destination is still at its beginning.** This is what makes so long a ceiling safe: once playback is past the opening, the position belongs to the user (or the DD-17 opener already placed it), and moving it would be a yank. A target within a couple of seconds of the end is refused for the same family of reasons — seeking there runs the video out and autoplay carries the user to a different video.

**Rationale:** the reload was the most visible seam left in the product — the deck's whole promise is "jump straight to that moment", and a white flash plus a cold page start undercuts it. Removing it costs one event dispatch and leaves every downstream mechanism (DD-19 routing, DD-20 readiness, DD-17 replay handoff) exactly as it was; the DD-17 opener stays the backstop for whenever the early landing does not get there first.
### DD-24 — SRS state lives on the card, one contract, one conflict key
**Decision:** Spaced-repetition state is **five fields on the card itself**, not a side table and not a separate local item: `srs_due_at` (ISO), `srs_interval_days` (float — sub-day learning steps are fractions), `srs_ease` (float, clamped 1.3–3.0 — the ceiling sits deliberately above the 2.5 start value, DD-25), `srs_reps` (int), `srs_reviewed_at` (ISO | null). They are added to the shared `CardSchema` (A-20), to `StoredCard` (which is that type), and to the `cards` table as five columns (§6). Defaults on a fresh card: `srs_due_at = created_at`, interval 0, ease 2.5, reps 0, reviewed_at null — i.e. **a saved card is due immediately** (SRS §4.17). The local item version goes 1 → 2 with a real WXT migration filling those defaults; the DB migration backfills `srs_due_at = created_at`, so every pre-existing card is due at once. `srs_reviewed_at` is the **single conflict key** — every last-write-wins comparison, on the server and in hydration, compares that one field (DD-26).
**Rationale:** the review queue is a filter over the card list the extension already holds, so keeping the state on the card makes the queue correct offline for free, and the existing outbox / hydration / dedup machinery carries it with no second sync channel. This deliberately inverts the `translation_retry` precedent (T-34), which keeps retry bookkeeping *off* the card: retry state is machinery, SRS state is the user's own learning data and belongs with the card it describes. The natural key `(user_id, platform, video_id, timestamp_seconds, phrase_text)` is untouched — no SRS field joins it, so dedup, idempotent re-save and the bulk overflow policy are unaffected.

### DD-25 — Swappable scheduler interface, SM-2 implementation
**Decision:** The algorithm lives in `packages/shared/src/srs/` behind `interface Scheduler { id; initial(now); next(state, rating, now); preview(state, now) }` with `sm2.ts` as the only implementation and `index.ts` exporting a single `scheduler` binding. `preview()` returns the four resulting intervals **in minutes**, which is what produces the rating buttons' `<1m / 8m / 1d / 4d` captions — the UI never computes or knows a scheduling rule (A-19). SM-2 with Anki-style learning steps (the mockup's captions are learning-step values, not raw SM-2).

**Which branch a card takes is one named predicate, `isGraduated = reps >= 1 && interval_days > 0`** — not `reps` alone. Both the interval and the repetition counter hang off that answer, and when they decided it separately a card could hold a learning-step interval while its counter already said "graduated"; the next Good then multiplied eight minutes by the ease instead of granting the promised day. Naming it once is what keeps the two in step.

- **Still in the learning steps** (`!isGraduated` — new, just lapsed, or sitting on a step): Again → 1 min · Hard → 8 min · Good → 1 day · Easy → 4 days.
- **Graduated** (`isGraduated`): Again → interval 1 min; Hard → `interval * 1.2`; Good → `interval * ease`; Easy → `interval * ease * 1.3`.
- **Ease moves on the rating alone**, in both branches: Again `-0.20`, Hard `-0.15`, Easy `+0.15`, Good unchanged.
- **The repetition counter is not a plain increment.** Again always sends the card back to the start of the steps (`reps = 0`). **Hard on a card still in the learning steps leaves `reps` untouched** — it means "I sort of got it, show me again shortly", and counting it would mark the card graduated while it sits on the 8-minute step, after which it would creep up in minute-sized jumps instead of graduating to 1 day on the next Good, which is what the button captions promise. Every other rating adds one.
- `ease` is clamped to `[1.3, 3.0]`. **The ceiling is deliberately above the 2.5 starting value:** while the two were the same number, the Easy bonus could only ever repay ease that an earlier Hard or Again had taken away, so a card the learner finds genuinely trivial could never be sped up past the default — which is the whole point of the Easy button.
- `interval_days` is clamped to a 365-day ceiling (and never below one minute); `due_at = now + interval_days`; `reviewed_at = now`.

Ratings are the four literals `'again' | 'hard' | 'good' | 'easy'` — never numbers — so a future FSRS implementation reads the same input.
**Rationale:** the architecture constraint from `docs/temp/srs-algorithm.md`, made concrete. FSRS adds fields on top of these; nothing here has to be dropped to migrate (T-62). Putting the module in `shared/` rather than in the extension means a later server-side scheduler or a statistics job reuses the same pure function.

### DD-26 — Rating write path: local-first op, conditional server write, merging hydration
**Decision:** Four coordinated pieces, because the naive version silently loses ratings:
1. **Local first.** `recordReview(card, rating, now)` computes the next state with the scheduler, writes it through `cardsRepository.update()`, and only then enqueues sync work. The UI advances on the local write (NFR7).
2. **A `review` outbox op**, not a re-`create`. `OutboxOp` gains `{ kind: 'review'; id; state }`. Coalescing: a pending `create` for the same id **absorbs** the rating (the card object inside it is replaced) and no `review` op is added; a second `review` for the same id replaces the first (keep the greater `srs_reviewed_at`); a `delete` cancels any pending `review`. Re-using `create` was rejected — `POST /cards` runs the free-tier limit backstop and overwrites unconditionally, which is exactly the wrong semantics for a rating.
3. **`POST /cards/:id/review` applies the state conditionally** — the update is scoped to `id` + the caller's `user_id` and additionally requires `srs_reviewed_at IS NULL OR srs_reviewed_at < :incoming`. **Zero rows updated is success** (either the rating was older — last-write-wins resolved in the stored row's favour — or the card is gone); the op is dequeued either way, which makes the endpoint idempotent under retry and redelivery and enforces AC-94 in SQL rather than in application logic.
4. **Hydration merges instead of overwriting.** `applyHydration` no longer calls `cardsRepo.setAll(cloud)` blindly. The repository gains `mergeFromCloud(cloud)`, doing read → merge → write **inside one enqueued write-chain operation** (the same shape as `stampLanguageOnPending`, so a concurrent local rating cannot land in the gap): membership and every non-SRS field still come from the cloud (align-on-403 is preserved), but for a card present on both sides the SRS fields of whichever side has the **newer `srs_reviewed_at`** are kept.

**Rationale:** the existing "hydrate only on a fully drained outbox" gate is necessary but not sufficient — the rating is enqueued fire-and-forget after the local write, and a rating the server rejected as older must still win locally if it is in fact newer. Applying the identical rule on both sides makes the outcome independent of which pass runs first.

### DD-27 — The review card's own embedded player, through a backend-served relay
**Decision:** The media half of the review card is a plugin-owned `<iframe>` mounted **inside the plugin's own shadow host** (never into YouTube's DOM — DD-03 holds). It does **not** point at `youtube.com/embed` directly. It points at a small **relay page served by our backend** on the backend's own https origin, and that page frames the YouTube player and relays commands and events over `postMessage`:

```
youtube.com (host page)
  └─ <iframe> https://<backend>/review-player.html      ← the relay, our origin
       └─ <iframe> https://www.youtube.com/embed/<id>   ← plays
```

This indirection is **load-bearing, not stylistic.** YouTube's embed refuses to play when its immediate parent document is `youtube.com` itself (`onError` 152) or a `chrome-extension://` page (`onError` 153) — so neither an in-page card nor a standalone extension tab can play it. An ordinary https parent is accepted **even when nested inside a YouTube page**. All of this is measured, with controls, in `docs/temp/review-embedded-player-feasibility.md` (A-21). Swapping to the next card replaces the video through the relay, so a session spanning several videos performs no navigation and no reload — closing, for review, the gap `docs/temp/cross-video-navigation.md` documents. While a session is active the **host page's own player is paused** through the existing `VideoPlayerAdapter`, and it is not resumed on session end. Compliance is CON-05: playback streams through YouTube's own player; nothing is downloaded or cached.

**Fallback floor (load-bearing, mirroring DD-16's shape):** the player is *offered*, never assumed. The card renders **text-only** — no media half, one quiet "Video unavailable — text only" line — when `navigator.onLine` is false, when the relay cannot be fetched, when the embed reports error 2 / 5 / 100 / 101 / 150 / 152 / 153, or when it has not reported ready within `PLAYER_READY_TIMEOUT_MS` (6 s). Rating is never blocked by the player.

**Warm-up, so a healthy-but-sleeping backend usually does not reach the fallback (`lib/warm-backend.ts`).** In production the backend scales to zero, and a cold container measured **3409 ms** against **85 ms** warm — over half of a 6-second budget that must also cover YouTube's embed reporting ready, which routinely takes 1–3 s. So the boot is moved off the critical path and made to happen while the learner is busy with something else. Two triggers, one throwaway `GET` each:
- **The review session opening** warms the relay (`stores/review.ts`). The seconds spent choosing a session size on the start screen are the seconds the container spends booting, so the first card meets a warm relay.
- **The strip becoming active for a video** warms the backend origin `POST /translate` will hit (`RollingSubtitles.vue`). There is no earlier moment inside the capture flow to hang this on — nothing happens before the first phrase is picked — and NFR4's 2 s for a fresh translation is breached by the container boot alone. The strip being active means capture is possible at all on this video, and it lands seconds ahead of any possible click.

The contract is **fire-and-forget, and it is the whole safety argument**: both helpers return `void` so no caller can await one, and every failure — including a synchronous throw — is swallowed. A warm-up able to delay or break review or translation would be a worse bug than the cold start it exists to hide. The latches differ because the triggers do: the relay is warmed at most once per origin per document, the strip warm-up re-fires per video, since a tab lives for hours and the container can scale back down between videos. The shared, never-expiring origin latch is what makes "usually" the honest word above — in production both triggers hit one origin, so a review opened long after the strip already claimed it sends no warm-up at all and meets a cold container (considerations T-65, DW-74). That is the right trade for the common case and a recorded residual, not a defect.
**Rationale:** the mockup's "listen first" card is the core of the learning loop, and the spike showed the only way to keep it is an https origin we control. The cost — review audio depends on our backend being reachable — is bounded by the fallback floor and is the same dependency class the extension already has for translation and sync. The relay exposes nothing but play / pause / seek / loop / state and validates origins in both directions.

---

## 4. Frontend Design

### 4.1 Entrypoints (WXT)
- **Content script** (matched on all of `youtube.com`; the UI mount is routed by surface — DD-19). On **`/watch`**: capture, replay, the **rolling subtitle strip** (DD-16), the **cards panel** (DD-14), the **review sheet** (DD-27, SRS §4.17), settings window, first-run language prompt, the first-capture hint, and the over-video **player notices** (SRS §4.12). Injects the redesigned **control-bar controls** (Cards button, pills, "back to now" — DD-15). Also hosts all **proactive** account messaging (DD-09): card counter, limit-reached notice, account nudge, Upgrade button (requires sign-in), and the cards-panel header **profile icon** (three states: not signed in / free / pro — see DD-09). On **no-video `www.youtube.com` pages**: the thin **dashboard surface** (DD-19, SRS §4.14) — the right-edge tab, the same cards panel, the same review sheet, and the settings window. Both surfaces mount the shadow-root UI and follow YouTube's theme per DD-18. The mount waits for a per-surface **YouTube-settled signal** before painting, so no surface flashes in before the page's own UI (DD-20).
  - **The review sheet is a content-script surface on both routes, not a page of its own.** It is launched from the Review control in the cards-panel header and renders **within the panel's bounds** inside the plugin's shadow host — the same presentational-component-plus-container split as `CardsPanel` (DD-19), so the two surfaces cannot drift. It carries its **own `<iframe>` player** inside that shadow host, pointed not at YouTube but at the backend-served relay page (DD-27). That the sheet renders **only ever inside a `youtube.com` document** — never in an extension page, because no extension page hosts it — is what makes the relay's YouTube-only `frame-ancestors` list sufficient (§5.3).
- **Background service worker** — owns the Supabase session/auth token, hosts the **SyncEngine** and **MergeService** (§4.7), and routes translation requests to the backend. Keeping network + token logic here keeps secrets/tokens out of the page context (NFR13). **Local** card reads/writes do **not** go through the worker: the content-script store accesses `chrome.storage.local` directly through the storage repository (§4.5) — cards are not secret and the content script's `chrome.*` APIs are isolated-world, so no broker round-trip is needed (considerations T-26). Only networked writes and tokens are worker-owned.
- **Popup** — removed in Story 3.6. The toolbar icon no longer serves as an account hub; the cards-panel profile icon is the sole auth entry point.
- **Auth page** (`auth.html`, a dedicated extension page opened in a new tab) — the single home for authentication. It hosts: the email + password **sign up / sign in** forms, a **"Continue with Google"** button (launches the OAuth web-auth flow, DD-05), a **"Forgot password?"** flow, and the **code-entry** steps for both email confirmation and password recovery (the user pastes the 6-digit code Supabase emailed; for recovery they also type the new password — DD-05). On first sign-in it triggers the local→cloud upload (§4.7). Reachable from the cards panel (the popup was removed in Story 3.6). The page does **not** own the session: on a successful sign-in (email/password **or** Google) it hands the returned tokens to the background worker via `chrome.runtime` messaging, and the worker is the sole owner that persists them to `chrome.storage.local` (§8) — the token never lives in two places. After an email/password sign-up the page shows the code-entry step rather than signing the user in (DD-05).

### 4.2 VideoPlayerAdapter
A `VideoPlayerAdapter` interface isolates all YouTube-specific DOM/player logic from platform-agnostic business logic:

```ts
interface VideoPlayerAdapter {
  getCurrentTime(): number
  seekTo(timestamp: number): boolean   // typed failure: false = player element absent
  getCurrentVideoInfo(): { platform: string; videoId: string; videoTitle: string; videoUrl: string }
  navigateTo(videoUrl: string, timestamp: number): void

  // Caption DOM capabilities — all knowledge of the platform's caption markup
  // lives behind these, so capture/observer code stays platform-agnostic.
  getPlayerRoot(): Element | null
  isWithinSubtitle(node: Node | null): boolean
  getCaptionSegment(node: Node | null): Element | null
  isCaptionSegment(node: Node): boolean
  findCaptionSegments(root: ParentNode): Element[]
  getSubtitleSelectableCss(): string
}
```
The MVP ships the YouTube implementation. Everything above the adapter (stores, cards, cards panel, settings, sync) is platform-agnostic. The adapter has a **defined failure contract**: queries return `null` when the expected DOM is absent (a YouTube layout change, no captions) and commands surface a typed failure rather than throwing into the caller (e.g. `seekTo` returns `boolean`) — so the layer above degrades gracefully (§4.9) and never assumes the DOM is present. The caption-DOM methods (`getPlayerRoot` / `isWithinSubtitle` / `getCaptionSegment` / `isCaptionSegment` / `findCaptionSegments` / `getSubtitleSelectableCss`) are the seam used by the capture subsystem (§4.3) and by the deferred DOM word-index fallback (considerations T-24); subtitle-area tests go through them rather than a single `getSubtitleContainer`. The YouTube adapter additionally exposes the **readiness/ad probes** used by the mount boundary and the ad-quiescence guards — `isAdPlaying()` (DD-21) and `isMastheadRendered()` (the no-video settle signal, DD-20); these are page-chrome/player-state reads, kept on the concrete YouTube adapter rather than widened into the platform-agnostic interface above.

### 4.3 Capture subsystem

- **Subtitle text selection vs YouTube drag:** YouTube repositions the caption box via a JS `mousemove` handler and a native HTML5 `dragstart` ghost. To allow text selection we (1) block `mousemove` propagation in the capture phase while the button is held inside the caption area, (2) `preventDefault` on `dragstart` in the caption area, and (3) inject CSS overriding `user-select`/`cursor` on `.ytp-caption-segment` and `.caption-window` — **scoped to non-ad playback** (`:not(.ad-showing):not(.ad-interrupting)` on the player root, DD-21) so captions are not selectable while an ad is showing. A JS guard in `handleMouseUp` (`isAdPlaying()`) backs up the CSS for selections begun just before an ad.
- **Timestamps — real spoken time from the json3 caption track:** YouTube's player fetches its caption track as a timedtext `json3` payload carrying each word's *real spoken* start time (`tStartMs` / per-word `tOffsetMs`) — unlike DOM appearance time, which lags the audio by ~1–2 s. A `world:MAIN` content script sniffs the player's own timedtext **response body** and forwards it (via `postMessage`) to the isolated content script, which parses it (`timedtext.ts`) and, on selection, matches the selected phrase to its words and returns the spoken start time **minus a small head-start (~0.3 s)**. No extra browser permission is needed (we piggyback on the player's own request — no re-fetch). This is a `CaptionTimingSource` (`timing-source.ts`) behind a stable seam so additional sources can be chained later. **Graceful degradation:** if the track was missed (fetched before the sniffer installed, served from cache, or non-json3) the source yields no answer and capture falls back to `currentTime − 0.75 s`, never crashing or blocking (§4.9). A DOM word-index source (caption appearance time) is the documented future fallback (considerations T-24), not in the MVP.

### 4.4 State (Pinia)
Four stores; the first three are backed by the storage repository, the fourth deliberately is not:
- **Phrases** — in-memory card list, reads/writes through the storage repository.
- **Settings** — native language, hover-to-pause preference. For registered users these are read from `GET /profile` and changes are written back via `PATCH /profile` **while online** — offline the settings are read-only (§4.7); for anonymous users they live only in `chrome.storage.local` and stay editable offline.
  - The native-language picker is a **searchable (autocomplete) selector** over a fixed list of supported target languages defined **once in the `shared/` package** (DD-10) and imported by both the extension (the picker) and the backend (to validate `targetLang`, §5). The list ships in the bundle — **no network call and no separate endpoint** — so the picker works offline and at first run, and the extension can never offer a language the backend can't translate to. Live-syncing this list from the translation API is out of MVP scope (recorded in `considerations.md`).
- **Auth** — session, user identity, subscription status and card limit. The subscription status and limit come from `GET /profile` (§5).
- **Review** — the *ephemeral* review session (SRS §4.17): the queue frozen at Start, the current index, the revealed flag and the running rating tally. Deliberately **not persisted** — a reload aborts the session, and every rating already given is already durable on the cards themselves (DD-26), so there is nothing to restore and no half-session state to reconcile.

### 4.5 Storage layer
A repository abstraction sits behind the stores so the persistence backend can change without touching UI:
- **Anonymous users:** `chrome.storage.local` is the store of record.
- **Registered users:** the cloud (via the Node backend) is the source of truth; `chrome.storage.local` is a **local cache** hydrated through Node, so the extension keeps working when offline (reliability NFR).

The local layer is `chrome.storage.local` for everyone — the 100-card free cap fits well within quota.

**Schema versioning & migration.** Versioning and migration are delegated to WXT's `storage.defineItem({ version, migrations })` (Story 1.4): each persisted item carries a version, and ordered idempotent migration steps (`vN → vN+1`) run **lazily on the first `getValue()`** after an update — not in an explicit background-worker startup pass. The migrate-before-read guarantee holds because every store reads the data only through the repository's `getValue()`. Migrations are forward-only and never drop a field without moving its data, so existing cards and settings survive an extension update (Reliability NFR). The version is bumped whenever the persisted card or settings shape changes. (An eager startup migration pass is the recorded fallback if a second reader outside the repository ever appears — considerations T-25.)

The card item goes to **v2** in Epic 12 — the first time this machinery carries a real migration rather than an empty map. The step adds the five `srs_*` fields (DD-24), derives `srs_due_at` from the card's own `created_at`, and touches nothing else, so no card loses data and every card that existed before the update becomes due immediately.

### 4.6 Translation client
On capture-popup open, the client requests a translation via the background worker → `POST /translate`. The translation is persisted with the card on save, so reopening a saved card shows it instantly without another request. If the backend is unavailable the card is saved with `translation_status = pending` and a retry fills it in later — driven by the background worker's periodic `chrome.alarms` wake-up (§4.7) and on reconnect: each pass re-requests `POST /translate` for every `pending` card using that card's stored `translation_lang`, with the capped backoff of §4.9, and flips the card to `done` (updating the cards panel) on success. When the capped retries are exhausted, the card is shown in the cards panel with a **"Translation failed"** state and a manual **Retry** action (which clears the retry bookkeeping and starts a fresh pass) — it never sits on "Translating…" forever (considerations T-34/T-58). The translation API **key is never in the client** — see §8.

The target language is fixed at capture in the card's `translation_lang`. Changing the native language later does **not** re-translate already-saved cards — each keeps the translation captured at save time (the cards panel may therefore show a mix of languages). A `pending` card's retry uses the card's stored `translation_lang`, **not** the current setting, so a card dispatched before a language change is still filled in the language the user expected when they saved it.

### 4.7 Sync and merge
Two separate modules in the background worker sit on top of the storage repository (§4.5) and reach the cloud **only through the Node backend** (never Supabase directly). They are split because they differ in lifecycle and algorithm: a one-shot set reconciliation vs. a continuous operation stream.

**MergeService — one-shot, on first sign-in.** Reconciles the anonymous local set into the cloud account: uploads all local cards (`POST /cards/bulk`), skipping any `(platform, video_id, timestamp_seconds, phrase_text)` already present (dedup), backstopped by a DB unique constraint (§6). It also **merges** the locally chosen settings (native language, hover-to-pause) into the profile via a **dedicated `POST /profile/merge` route** (server-side `COALESCE` per field) **non-destructively**: a field already set in the cloud (e.g. from another device) is kept, and only unset profile fields are filled from local — so a language picked while anonymous is not lost and an existing cloud preference is not clobbered. The merge is deliberately **not** `PATCH /profile`: fill-empty merging and normal in-account overwrite are two different operations and never share one route (considerations T-44). The card upload is set-vs-set reconciliation with dedup only.

**SyncEngine — continuous, steady state.** Keeps this device's local mutations and the cloud eventually consistent:
- *Save / delete:* the change is written to the local cache first — the confirmation is based on that write (non-blocking) — and recorded as an operation in a durable **outbox** in `chrome.storage.local`.
- *Flush:* a background task sends queued operations to Node (`POST /cards`, `DELETE /cards/:id`) and clears them on success; while offline they stay queued and retry on reconnect, so no local change is lost.
- *Coalescing:* operations are keyed by the card's client-generated id — a create followed by a delete of the same id while both are still pending cancel out and nothing is sent (covers save-then-delete while offline).
- *Ordering on reconnect:* the outbox is flushed **up** before hydrating **down**, so a delete made offline reaches the cloud before the cache is re-read — a deleted card cannot reappear via hydration.
- *Idempotency:* the client-generated id makes a retried create safe; deleting an already-absent card is treated as success.
- *Review (Epic 12, DD-26):* a rating is a **third op kind** — `{ kind: 'review', id, state }` — flushed to `POST /cards/:id/review`. It is not a re-`create`: a create would run the card-limit backstop and overwrite unconditionally. Coalescing: a pending `create` for that id absorbs the rating instead of appending an op; a second `review` replaces the first (newer `srs_reviewed_at` wins); a `delete` cancels a pending `review`. A 404 on flush is success — the card is gone, the op is dropped.
- *Hydrate:* in steady state the cloud is authoritative; cards load via Node into the local cache. Since Epic 12 the write is a **merge, not a blind replace** (DD-26): membership and every non-SRS field still come from the cloud, but a card whose *local* `srs_reviewed_at` is newer keeps its local schedule, and the whole read-merge-write happens inside one enqueued write-chain operation so a concurrent rating cannot be lost in the gap.

**Background wake-ups (MV3 lifecycle).** The background service worker is event-driven and the browser may terminate it when idle, so neither the outbox flush nor the translation retry (§4.6) can rely on a long-lived in-memory timer. A persistent **`chrome.alarms`** alarm wakes the worker (~1 min while operations or `pending` translations are queued, backing off to a slow heartbeat when nothing is pending) to flush the outbox and retry translations; the worker also flushes opportunistically on reconnect and whenever a new operation is enqueued. Both the outbox and the `pending` cards live in `chrome.storage.local`, so a revived worker rebuilds its work from storage — a termination mid-flush loses nothing and resumes on the next wake-up.

**Profile / settings sync (not the card outbox).** The profile is a single small record, so it does **not** use the SyncEngine outbox — it is a last-write-wins sync of one record:
- *Down:* `GET /profile` on load / sign-in populates the Settings store and the subscription fields of the Auth store (§4.4). The last successful `GET /profile` is cached in `chrome.storage.local`, so settings and subscription stay readable when offline or when the store is unavailable; they refresh on the next successful read.
- *Up:* a registered user's setting change is applied locally and written online via `PATCH /profile`.
- *Offline (registered):* settings editing **requires connectivity** — the settings controls are read-only when offline. Anonymous users' settings are local-only and stay editable offline.
- `subscription_status` flows **down only** (webhook-owned, §5) and is re-fetched via `GET /profile`; the client never writes it.

### 4.8 UI reference

**The minimalist redesign is the current visual reference.** The clickable mockups in `dd/minimal-design-*.html` and their map in `docs/mvp/ux.md` §3 are the source of truth for the redesigned surfaces; the UX Design Requirements (UX-DR-01…UX-DR-22, defined in `ux.md`) capture the locked decisions. Exact copy and styling may be refined during implementation.

The three earlier screenshots (`dd/ui-card.png`, `dd/ui-sidepanel-with-cards.png`, `dd/ui.png`) are **superseded** and no longer describe the design:
- `dd/ui-card.png` ("Phrase card overlay") → superseded by the **capture popup** (`minimal-design-capture.html`).
- `dd/ui-sidepanel-with-cards.png` ("panel **docked in the YouTube right column**") → superseded by the slide-in **cards panel** (`minimal-design-deck.html`, `minimal-design-mockup.html`).
- `dd/ui.png` ("panel **docked above the recommendations**") → superseded by `minimal-design-fullpage-mockup.html`.

The panel no longer **docks**; the "docked in the right column" / "docked above the recommendations" wording is removed (DD-14). Which mockup to look at for which surface/task is mapped in **`docs/mvp/ux.md` §3** — the single definition site for the mockup map (a copy was removed from here on 2026-07-23 per DEV_RULES §1.1).

### 4.9 Error handling

The extension is local-first (§4.5), so **no failure loses user data** — writes land in the local cache first, and network work is retried from the durable outbox (§4.7). On top of that:

- **Session expiry / token refresh (background worker).** All calls to Node go through one API client in the background worker; it is the single place that attaches the token, normalizes errors, and refreshes the session transparently — stores and UI never see the token mechanics. The access token is a short-lived JWT:
  - On a `401 unauthenticated` it calls `POST /auth/refresh` through Node (DD-04), gets a new token, and retries the original request **once**. Refresh is **reactive only** — triggered by an actual 401, not proactively near expiry (a deliberate simplification; considerations T-45).
  - **Single-flight:** concurrent `401`s trigger **one** refresh; the other requests wait for it and then retry — never N parallel refreshes.
  - **Loop guard:** if the retried request `401`s again after a successful refresh, it is **not** refreshed again — that is treated as a definitive auth failure (below).
  - *Refresh succeeds* → the request is retried; the user notices nothing.
  - *Refresh can't complete* — offline / `service_unavailable` (Node or Supabase Auth unreachable) → **no sign-out**; the extension keeps working on the local cache and refreshes on reconnect.
  - *Refresh definitively rejected* (refresh token revoked/expired) → the session is over: the extension **signs out exactly as an explicit Sign out does — the local card cache is cleared (DD-09)** — and prompts the user to sign in again. Signing back in re-hydrates from the cloud.
- **Per-category handling** (the API client returns a typed result; the store/UI react to the `code`):
  - `limit_reached` (403) → show the limit-reached notice and Upgrade (DD-09). The client also pre-checks the limit locally (§4.3) for instant feedback; the 403 is the server-side backstop.
  - `translation_unavailable` (503) → save the card as `pending` and queue a retry (§4.6).
  - `service_unavailable` (503) → treat as a temporary outage: writes stay queued in the outbox and retry (§4.7); reads fall back to the local cache (cards from cache, settings/subscription from the last cached `GET /profile`). A brief "reconnecting" hint, never a hard error.
  - `validation_failed` (400) → should not occur (the client validates with the same `shared/` schemas before sending); if it does, treat it as a bug and show a generic non-blocking error.
  - `internal` (500) / unexpected → a non-blocking message; the data is already safe locally.
- **Retry with backoff.** The outbox flush and the translation retry use **exponential backoff with a capped number of attempts**, so a persistent backend or vendor outage does not hammer the server — this matters most for the paid `/translate`. Retries resume on reconnect.
- **Unexpected runtime & DOM errors (the YouTube DOM is the fragile boundary).** The `VideoPlayerAdapter` (§4.2) isolates all live-DOM access and fails predictably (`null` / typed failure, never a raw throw into the caller), so the business logic degrades instead of crashing. As a backstop for genuinely unanticipated throws after a YouTube layout change there are **global error nets**: Vue's `app.config.errorHandler` for the shadow-root UI, and `error` / `unhandledrejection` listeners in both the content script and the background worker. Per-feature `try/catch` around DOM operations means one broken operation disables only its own feature, not the whole UI.
  - *Contained blast radius:* capture/replay are platform-coupled and may degrade, but the cards panel and saved cards come from the local cache (§4.5), independent of the live DOM — a DOM break **never risks saved data**. The extension shows a degraded message ("No subtitles here" / "Capture temporarily unavailable") and keeps the rest working.
  - *Detection:* on mount and on SPA navigation the adapter probes for its required anchors (player, caption container); if absent it enters degraded mode rather than wiring handlers that will throw.
  - *Reporting:* for MVP the global nets log locally; an external error-reporting service is deferred (`considerations.md`).
- **Surfacing.** Errors are shown **non-blocking** in the cards panel and, where over-video visibility matters, the player notices (DD-09, SRS §4.12): a short message for failures, the `pending` indicator on a card awaiting translation, and a sign-in prompt on an unrecoverable session loss. Nothing blocks capture or replay.

### 4.10 UX Design Requirements (redesign)

The UX Design Requirements **UX-DR-01…UX-DR-22** are defined in `docs/mvp/ux.md` (one
definition site), together with the mockup inventory and the "what to look at" map that
used to live in `dd/MOCKUPS-MAP.md`. They complement the technical decisions
(DD-01…DD-27) and the system features (SRS §4).

**Theme:** anything over the dark video (player, subtitles, pills, capture popup, in-player cards) is always dark and does not switch theme. Page-level surfaces (the cards panel, the dashboard) **follow YouTube's own light/dark theme automatically** — no toggle of our own (DD-18, SRS §4.15; the mockups' "theme" button is a demo affordance only).

---

## 5. Backend Design (Node.js 24)

A small Hono service — the single API the extension calls. Stateless; secrets via environment variables. Supabase sits behind it. It talks to Supabase through the official `@supabase/supabase-js` client (Auth + Postgres), to Stripe through the official `stripe` Node SDK (webhook signature verification), and to Google Cloud Translation through the official `@google-cloud/translate` SDK (DD-13). Request bodies are validated with Zod 4 Mini schemas from `shared/` (DD-12).

### 5.1 Layering
The service is three layers; a request flows top→down and never skips one. See `dd/08-backend-architecture.drawio`.

**The one deliberate exception is the review-player relay** (`GET /review-player.html` and `GET /review-player.js`, DD-27, §5.3). It is a static asset with no session, no user data and no state, so there is nothing for a service to orchestrate and no vendor for a provider to reach: it is answered in the HTTP layer alone and descends no further. The exception is worth naming rather than leaving as an unremarked hole in the rule — a route that skips the layers is exactly the shape a business rule leaks through, and the guarantee that this one cannot is that it never reads a request body, a token, or a row. It is drawn as an exception in the diagram for the same reason.

```
Extension ─▶ HTTP layer (Hono)  — routing, auth check, Zod validation, error mapping
              │
              ▼
            Service layer       — business logic, per-user scoping (DD-05); vendor-agnostic
              │  (depends only on the interfaces below)
              ▼
            Provider layer      — the only code that imports a vendor SDK
              ├─▶ Data repositories (cards/profiles/videos) ─▶ Supabase Postgres
              ├─▶ IdentityProvider ─▶ Supabase Auth
              └─▶ TranslationProvider ─▶ Google Cloud Translation (DD-13)
```

1. **HTTP layer (Hono)** — routing and middleware only: verify the session token (§5.2), validate request bodies with Zod schemas from `shared/` (DD-12), verify the Stripe signature on the webhook route, and map every failure to the standard error response (§5.4). No business logic.
2. **Service layer** — vendor-agnostic business logic. Enforces per-user scoping (DD-05): every data operation carries the caller's `user_id`. Orchestrates multi-step operations (e.g. cards: upsert the `videos` row, then write the card; subscription: map a Stripe event to a status). Depends only on the provider interfaces, never on `supabase-js` or the translation SDK directly.
3. **Provider layer (boundaries)** — the only code aware of a specific vendor (§5.2).

### 5.2 Boundaries (the swappable seams of DD-04 / DD-05)
- **Data repositories** (`cards`, `profiles`, `videos`) — all Postgres access via `@supabase/supabase-js`. Replacing Supabase Postgres means reimplementing these; the service layer is untouched.
- **IdentityProvider** — sign up / in / out, **token refresh**, **password reset**, and **Google OAuth URL generation** via Supabase Auth (DD-05). The session token is **opaque to the client** but is a Supabase-issued **JWT** that the backend **verifies locally** against the project's **JWKS** (asymmetric ES256/RS256 keys, `SUPABASE_JWKS_URL` — §5.5; `jose`'s `createRemoteJWKSet` is created once at startup and caches/refreshes the keys automatically — considerations T-38), checking the signature and the `exp` / `aud` claims on every request, so per-request auth is **no round-trip to Supabase Auth** — only the auth operations themselves actually call it. This is the one place Supabase Auth is "felt" (DD-05).
- **TranslationProvider** — `translate(text, targetLang)` against **Google Cloud Translation v2** (DD-13) with the server-held key. A `translations` cache (Postgres, §6) is checked before each call and written back on a miss; since translations are immutable for a given `(text, targetLang)`, a hit needs no revalidation. Swapping the translation vendor means reimplementing only this adapter.
- **Stripe** — the `stripe` SDK is touched only in the webhook route (signature verification), the subscription service (event → status mapping), and the billing-portal route (creating a Customer Portal session from the caller's `stripe_customer_id`, DD-06).

Because the service layer depends on these interfaces rather than the SDKs, the boundaries are real (a vendor swap is local to one adapter) and testable (backend unit tests run against mocked interfaces — DD-11).

**Multi-table writes are not transactional; they self-heal on retry.** A card create upserts the `videos` row (idempotent by `(platform, video_id)`) then inserts the card (idempotent by the client-generated `id`). If the second write fails, retrying repeats both safely — the video upsert becomes a no-op and the card insert completes — so no cross-table transaction is needed.

### 5.3 Endpoints

- **Auth** (`/auth/*`) — built on Supabase Auth server-side (Option 1, DD-05): Node calls Supabase Auth; the client never makes a *data* call to Supabase (the Google OAuth redirect is a user-agent redirect, not a data call — DD-05). The client holds an opaque session token and always sends it to Node. All public auth routes carry a **per-IP fixed-window rate limit** (e.g. signup 5/hr, signin 10/15 min, refresh 60/5 min; over-limit → `rate_limited` 429 — added in the Epic 3 security audit, 2026-07-02). There is **no** `GET /auth/session` HTTP route: the background worker owns the session locally and the panel asks it via the `auth/get-session` message — an HTTP route would be dead code (considerations T-45).
  - `POST /auth/signup` — email + password; triggers Supabase's **email-confirmation** mail carrying a 6-digit code. The account stays unconfirmed (cannot sign in) until the code is verified (DD-05).
  - `POST /auth/confirm-email` — body `{ email, code }`; Node calls `verifyOtp` (type `email`, T-40) to confirm the account and return a session.
  - `POST /auth/signin` — email + password; rejected with `unauthenticated` while the email is unconfirmed.
  - `POST /auth/signout` — ends the session.
  - `POST /auth/refresh` — exchanges the Supabase refresh token for a new access token through Node (DD-04), so the client never calls Supabase to refresh.
  - `POST /auth/oauth/google` — returns the Supabase **Google authorize URL** (`signInWithOAuth({ skipBrowserRedirect: true })`, implicit flow — DD-05) for the extension to run via `chrome.identity.launchWebAuthFlow` (DD-05). Google accounts are pre-verified — no confirmation step.
  - `POST /auth/password-reset` — body `{ email }`; sends a recovery email carrying a 6-digit code (Supabase `resetPasswordForEmail`, template using `{{ .Token }}`).
  - `POST /auth/password-update` — body `{ email, code, newPassword }`; Node verifies the recovery code (`verifyOtp`, type `recovery`) to obtain a recovery session, then sets the new password (`updateUser`).
- **Cards** (`/cards`, `/cards/:id`, `/cards/bulk`) — list / create / delete, plus the first-sign-in bulk upload (**`POST /cards/bulk`** — one request carrying an array of cards, request-length-capped at `MAX_BULK_CARDS`; each element uses the same dedup, idempotency, and client-supplied `id` / `created_at` rules as a single create). `POST /cards` enforces the caller's derived card limit server-side (`403 limit_reached` — the backstop behind the client precheck; an idempotent re-save of an existing card is never rejected). `POST /cards/bulk` enforces the same limit with a **keep-the-newest** overflow policy: existing cloud cards are left untouched and the free slots are filled with the newest incoming cards by `created_at` (considerations T-48/T-57). Node upserts the `videos` row (by `(platform, video_id)`) then writes the card. Per-user scoping is enforced on **every** query (`where user_id = <caller>`); authorization lives in application code (DD-05). Dedup on upload by `(user_id, platform, video_id, timestamp_seconds, phrase_text)` — `phrase_text` is part of the key so two distinct phrases captured from the same caption line (same timestamp, see §4.3) are not collapsed. The client-generated `id` and `created_at` (the original save time) are **supplied by the client and preserved as-is** — Node does not regenerate them — so a card keeps its identity and reverse-chronological order survives the first-sign-in upload.
  - **`POST /cards/:id/review`** (Epic 12, DD-26) — records the SRS state produced by one rating for the caller's card. Body `{ srs_due_at, srs_interval_days, srs_ease, srs_reps, srs_reviewed_at }`, validated by a schema in `shared/` (DD-12). The write is **conditional**: scoped to the caller's `user_id` and applied only when the incoming `srs_reviewed_at` is newer than the stored one (last-write-wins, AC-94), so it can neither resurrect a deleted card nor touch another user's row. It does **not** run the card-limit backstop — rating an existing card creates nothing. **Zero rows affected is a success**, which makes retries and redeliveries idempotent and stops a deleted card from wedging the outbox.
- **Review player relay** (`GET /review-player.html` + `GET /review-player.js`, Epic 12, DD-27) — a static, unauthenticated page (plus its script) that frames the YouTube IFrame player and relays play / pause / seek / stop down and ready / state / progress / error up, over `postMessage`. It exists solely because YouTube refuses to play its embed when the parent document is `youtube.com` or a `chrome-extension://` page (A-21). It reads no user data, touches no store, holds no state, and is the one route that does not descend through the service and provider layers (§5.1). Its `frame-ancestors` lists **only the three YouTube origins** — `https://www.youtube.com`, `https://youtube.com`, `https://m.youtube.com` — and the **same list is reused as the allowlist for inbound `postMessage` commands** (`COMMAND_ORIGINS`), so *who may frame the relay* and *who may drive it* are one decision rather than two that can drift apart. Extension pages are deliberately **not** on the list: the review sheet renders inside the plugin's shadow host on a YouTube page and nowhere else, on both the watch and the dashboard surface (§4.1), so no `chrome-extension://` document ever frames the relay and listing one would widen the allowlist past anything the product uses. The rest of the header is nearly as tight: `default-src 'none'`, `script-src 'self'` (the relay script is served from the same origin, never inlined), and `frame-src` limited to YouTube's two embed origins — `https://www.youtube.com` and `https://www.youtube-nocookie.com`. There is **one deliberate relaxation**: `style-src 'unsafe-inline'`, because the relay's handful of layout rules are written into the document rather than fetched. It is acceptable here and would not be elsewhere: this page loads no third-party script, holds no state, reads no user data and receives no user input, so the thing inline styles could be abused to do — dress up injected content — has no injected content to dress up, and `script-src 'self'` plus `default-src 'none'` still bar every route by which any would arrive.
- **Profile** (`/profile`) — the registered user's profile row, scoped to the caller (DD-05). The row is created when the account is first provisioned — email/password sign-up or first Google sign-in (DD-05) — with `subscription_status = free`.
  - **`GET /profile`** — returns `native_language`, `hover_to_pause`, `subscription_status` and the derived card limit. This is the source for both the Settings store and the subscription fields of the Auth store (§4.4).
  - **`PATCH /profile`** — updates **only** the mutable settings (`native_language`, `hover_to_pause`). `subscription_status` is **not** client-writable — it is set only by the Stripe webhook — so the client cannot grant itself a subscription.
  - **`POST /profile/merge`** — the first-sign-in **non-destructive settings merge** (MergeService, §4.7): a server-side `COALESCE(current, incoming)` per field fills only unset (null) profile fields and never overwrites an existing cloud value. Deliberately a separate route from `PATCH /profile` — fill-empty merging and plain overwrite must not share one route (considerations T-44). Never touches `subscription_status` / `stripe_customer_id`.
- **`POST /translate`** — body `{ text, targetLang }`; the Zod schema (DD-12) **caps `text` length** and validates `targetLang` against the shared supported-language list (§4.4). Consults the `translations` cache (§6) first; on a miss, calls Google Cloud Translation (DD-13) with the server-held key, stores the result, and returns `{ translation }`. The endpoint is reachable by anonymous users (translation is shown before sign-up), so it is **public** — cost/abuse is bounded by the input cap, the cache, and a vendor-side spend cap (§9). A **request-body size limit (`bodyLimit`, 16 KB) is enforced before the body is parsed**: the Zod `text` cap only applies *after* `JSON.parse`, so the body limit is what bounds the memory an unauthenticated caller can force the parser to allocate. An oversized body is rejected as `validation_failed` (400) via the standard error seam (§5.4). This guard is distinct from the per-IP rate limiting / per-account quotas deferred under T-17 — those bound *vendor spend*; this bounds *parse-time memory* — so it ships in the MVP even though those do not. (Decided in the Story 2.1 code review, 2026-06-22.)
- **`POST /webhooks/stripe`** — verifies the Stripe signature, **resolves the user**, maps the event to a subscription status, and writes it to that user's `profiles` row. User resolution depends on the event:
  - **`checkout.session.completed`** (first payment): the user is `session.client_reference_id` — the extension appends `?client_reference_id=<user_id>` when opening the Payment Link (DD-06). Node also stores `session.customer` as `stripe_customer_id` on that row. Counted only for a subscription-mode session in a paid (or nothing-to-pay/trial) state; a delayed payment activates later via **`checkout.session.async_payment_succeeded`** (considerations T-47).
  - **`customer.subscription.updated` / `.deleted`** (renewal, cancel): these carry no `client_reference_id`, so the user is found by the previously stored `stripe_customer_id`.

  **Status mapping** (Stripe subscription status → our `subscription_status`, §6): `active` / `trialing` → `active`; `past_due` / `unpaid` → kept `active` (access is not cut on the first failed charge — Stripe's dunning retries it); `canceled` / `incomplete_expired` → `canceled`; `paused` (trial ended, no payment method added) → `canceled` (otherwise an ex-trial user would keep access forever); `incomplete` is ignored (no successful payment yet — the row stays `free` until `checkout.session.completed`); an unknown status writes nothing and is logged (T-47).

  Handling is **idempotent** (Stripe may redeliver an event) — status is written via upsert. See `dd/07-subscription-user-mapping.drawio`.
- **`POST /billing/portal`** — for a signed-in user with a `stripe_customer_id` (§6), creates a Stripe **Customer Portal** session for that customer and returns its one-time URL; the extension opens it in a new tab (DD-06). The user cancels/manages there, and the resulting `customer.subscription.*` event is handled by the webhook above — so this route only mints the session and writes nothing itself. A caller with no `stripe_customer_id` (never subscribed) gets `not_found`.

### 5.4 Error handling
- **One error shape, defined in `shared/`** — every failure returns `{ error: { code, message } }` (DD-12), so the typed client branches on `code`, never on text.
- **Code set** (with HTTP status): `unauthenticated` (401), `validation_failed` (400), `limit_reached` (403), `not_found` (404), `rate_limited` (429 — per-IP fixed-window limiter on public routes, Epic 3 security audit), `translation_unavailable` (503), `service_unavailable` (503), `internal` (500).
- **Where errors are produced and mapped (the clean seam):** the service layer throws typed **domain errors** that carry a `code`; a single handler in the HTTP layer (Hono `onError`) maps them to `{ status, code, message }`. Services never build HTTP responses, and the HTTP layer never embeds business rules. Any uncaught or unknown error maps to `internal`.
- **No internal leakage:** an `internal` (500) returns a generic message; the real cause is logged server-side only.
- **Translation failure is a contract, not a crash:** any vendor failure — timeout (the call is time-bounded to honour the ≤2 s NFR), 5xx, rate limit, or an exhausted vendor spend cap (§9) — maps to `translation_unavailable` (503). The result is not cached and the backend does not retry the vendor itself; this is the client's signal to save the card with `translation_status = pending` and retry later with backoff (§4.6, §4.9), not a hard error.
- **A transient backing-store failure is `service_unavailable`, not `internal`.** If Supabase Postgres is unreachable or times out, the endpoint returns `service_unavailable` (503) so the client treats it as a temporary outage (queue/retry, fall back to cache) rather than a bug; `internal` (500) is reserved for our own defects. Because token verification is local (§5.2), a Supabase **Auth** outage does not affect already-signed-in requests — only sign up / in / out / refresh depend on it. **Exception — the `translations` cache on `POST /translate` is best-effort:** a cache read error falls through to the vendor (the request still translates) and a cache write error is logged without failing the request — the cache is an optimization there, not the source of truth (considerations T-30). `service_unavailable` applies where the store *is* the source of truth (auth/cards/profile paths).
- **Webhook:** an invalid Stripe signature returns 400; a transient processing failure returns 5xx so Stripe redelivers (handling is idempotent, §5.3).

Deployment: any container/Node host. HTTPS only.

### 5.5 Configuration (environment variables)
All secrets and environment-specific values are injected as environment variables — none are committed — and the service fails fast on startup if a required one is missing.

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Supabase project URL (Postgres + Auth via `@supabase/supabase-js`). |
| `SUPABASE_SECRET_KEY` | Server-side secret key for all data access behind the API (DD-05); never shipped to the client. |
| `SUPABASE_JWKS_URL` | JWKS endpoint used to verify the session JWT locally on every request (asymmetric keys, §5.2 — T-38; no `SUPABASE_JWT_SECRET`). |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to the Google Cloud service-account key for Translation (DD-13). **Optional, not validated at startup** (CI/CD prereq P3): the Google client resolves credentials via ADC — from this var locally, from the attached service account on Cloud Run, where the var is absent. |
| `GCP_PROJECT_ID` | Google Cloud project hosting the Translation API. |
| `STRIPE_SECRET_KEY` | Stripe API key for the `stripe` SDK (webhook, status mapping, Customer Portal sessions). |
| `STRIPE_WEBHOOK_SECRET` | Verifies `POST /webhooks/stripe` signatures (§5.3). |
| `STRIPE_PORTAL_RETURN_URL` | Where Stripe returns the user after the Customer Portal (DD-06, `POST /billing/portal`). |
| `PORT` / `NODE_ENV` | Standard host / runtime config. |

Google OAuth credentials (client id / secret) are **not** backend env vars — they live in **Supabase Auth's** provider config (DD-05). Supabase's redirect allowlist must include the extension's web-auth redirect URL (`https://<extension-id>.chromiumapp.org/`). Email confirmation and password reset use OTP **codes**, not redirect links (DD-05), so they need no auth-page URL in the allowlist — but the Supabase email templates for "Confirm signup" and "Reset password" must be switched to emit the code (`{{ .Token }}`).

The **extension** build needs only public values, injected at build time via WXT env, never secrets: the backend base URL, the Stripe Payment Link URL (DD-06), and — **optional** — `WXT_REVIEW_RELAY_URL`, which overrides where the review player's relay page is served from (DD-27). It defaults to `${WXT_BACKEND_URL}/review-player.html`, so a normal dev or production build sets nothing. The override exists because the relay is a static asset that may later sit behind its own CDN host, and because the e2e harness must serve it over **https**: a page on `https://www.youtube.com` cannot frame an `http://localhost` origin — mixed content is blocked before the request is made.

---

## 6. Data Model

Supabase Postgres. See `dd/06-data-model.drawio`.

**`videos`** (shared across users — public metadata, no `user_id`)
| Column | Type | Notes |
|---|---|---|
| platform | text | `youtube` for MVP; part of the natural key so other platforms coexist |
| video_id | text | platform-native video id (YouTube: stable 11-char id) |
| url | text | for display / replay convenience |
| title | text | refreshed on re-capture |
| created_at | timestamptz | |
| updated_at | timestamptz | |

Primary key: composite `(platform, video_id)` — the natural key for upsert.

**`cards`**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | client-generated (works offline) |
| user_id | uuid FK → auth.users | Node scopes every query to owner |
| platform | text | with `video_id`, identifies the source video (`youtube` for MVP) |
| video_id | text | platform-native id of the video the phrase is from |
| phrase_text | text | rendered as plain text only |
| translation | text | nullable while pending |
| translation_status | text | `pending` \| `done` |
| translation_lang | text | target language the translation is in |
| timestamp_seconds | numeric | |
| phrase_end_seconds | double precision | spoken end of the phrase, captured from per-word timing at save time; null when it could not be placed. Review plays the saved phrase rather than the caption line around it (T-66) |
| created_at | timestamptz | client-set save date; preserved on upload (keeps reverse-chronological order) |
| updated_at | timestamptz | |
| srs_due_at | timestamptz | next review moment; backfilled from `created_at`, so every pre-existing card is due immediately (DD-24) |
| srs_interval_days | double precision | current interval; fractional below one day (learning steps) |
| srs_ease | double precision | SM-2 easiness factor, clamped 1.3–3.0, default 2.5 — the ceiling is above the default on purpose, so Easy can push a trivial card past it (DD-25) |
| srs_reps | integer | consecutive successful repetitions, default 0; Hard on a card still in the learning steps does not raise it (DD-25) |
| srs_reviewed_at | timestamptz | timestamp of the last rating; **the conflict key** for last-write-wins (DD-26). Null until first reviewed |

No SRS column belongs to the unique natural key — dedup, idempotent re-save and the bulk overflow policy are unaffected (DD-24). An index on `(user_id, srs_due_at)` supports a future server-side due query; the MVP computes the queue client-side so it stays correct offline.

Composite FK `(platform, video_id)` → `videos(platform, video_id)`. Unique constraint `(user_id, platform, video_id, timestamp_seconds, phrase_text)` enforces dedup on upload. Every column in the key is load-bearing: the user scopes the dedup, `(platform, video_id)` identifies the video, `timestamp_seconds` distinguishes the same phrase spoken at different moments, and `phrase_text` distinguishes different phrases captured at the same moment (one caption line = one timestamp, §4.3). Dedup is **exact** `phrase_text` equality (no trim/case-folding) — the re-uploaded local card carries the identical stored string, so an exact match is sufficient. Raw `phrase_text` is indexed directly.

**Relationships:** one `videos` row has many `cards` (1—N); one user has many `cards` (1—N). `cards` is the link that carries the phrase data, so users↔videos is effectively many-to-many *through* it (no separate join table). The card→video reference is the natural key `(platform, video_id)` (text), which keeps offline-created cards valid without a server round-trip — the active `VideoPlayerAdapter` stamps both on capture. `platform` defaults to `youtube` and is part of the key so a second platform can coexist without a schema change. Local storage is denormalized (each card carries its video info); the Node backend normalizes into `videos` + `cards` on upload and re-joins on read.

**`profiles`**
| Column | Type | Notes |
|---|---|---|
| user_id | uuid PK FK → auth.users | row created when the account is first provisioned — email/password sign-up or first Google sign-in (DD-05) |
| native_language | text | settings sync; read/written via `/profile` (§5) |
| hover_to_pause | boolean | settings sync; read/written via `/profile` (§5) |
| subscription_status | text | `free` \| `active` \| `canceled`; server-managed (Stripe webhook only), not client-writable |
| stripe_customer_id | text | nullable; set from `session.customer` on first checkout (user mapped via `client_reference_id`); the key for matching later subscription events (§5) |

Card limit is derived: `active` → unlimited; otherwise 100. Per-user isolation is enforced in the Node backend (every query scoped to the caller); database RLS may be kept as a defense-in-depth backstop.

**`translations`** (backend cache — shared, no `user_id`, no relationships)
| Column | Type | Notes |
|---|---|---|
| target_lang | text | part of the key |
| text_hash | text | sha256 of the exact request text — keeps the index fixed-size regardless of phrase length |
| source_text | text | the original text, for reference |
| translation | text | the cached result |
| created_at | timestamptz | |

Primary key: composite `(target_lang, text_hash)`. `POST /translate` consults this cache before calling the vendor and writes back on a miss (§5). Translations are immutable for a given `(text, language)`, so a hit never needs revalidation. This is a standalone cache, intentionally outside the user graph — it has no foreign keys.

---

## 7. Key Flows

- **Capture + translation** — `dd/02-capture-translation-flow.drawio`: hover-pause → select (drag fix) → resolve timestamp (MutationObserver) → build card → request translation → render → Save → local write → (registered) sync.
- **Replay** — `dd/03-replay-flow.drawio`: three cases, decided in `navigateTo`.
  - *Same video* → `adapter.seekTo(timestamp)` directly.
  - *Different video, **from a watch page*** → an **in-page** navigation (DD-23): the adapter dispatches a `yt-navigate` event carrying a watch navigation endpoint on `ytd-app` and YouTube's own router moves the page — no reload, no white flash. Acceptance is verified synchronously (the handler is synchronous, so a changed URL means the router took it); if it did not, the flow falls straight through to the full load below. `landOnMoment` then places the position at the first instant a seek can stick and holds the video paused, and the DD-17 replay opener reopens the card and starts playback.
  - *Different video, **from a page with no player*** (the dashboard deck) → a full load via `window.location.href` with `?t=`. There is no player to navigate within and no replay opener to place the position, so the timestamp has to ride on `?t=` — which only a real page load makes YouTube apply (DD-23).
  - In every case state survives the transition because cards are persisted (local cache / cloud) — which is what made the reload tolerable while it was the only option, and is why removing it cost nothing downstream.
- **Sign-in & local→cloud upload** — `dd/04-signin-sync-flow.drawio`.
- **Subscription** — `dd/05-subscription-stripe-flow.drawio` (happy path) and `dd/07-subscription-user-mapping.drawio` (how a payment is tied to a user): signed-in Upgrade → Payment Link with `client_reference_id` → Stripe → webhook → Node resolves the user (via `client_reference_id` on first payment, via `stripe_customer_id` on later events) and writes status → Supabase → extension re-fetches the profile and lifts the limit. **Manage / cancel:** "Manage subscription" → `POST /billing/portal` → Stripe Customer Portal → the user cancels there → `customer.subscription.deleted/.updated` reaches the same webhook → status `canceled` → profile re-fetched, limit re-applied (DD-06).
- **Review session** — `dd/09-review-session-flow.drawio`: the Review control in the cards-panel header (either surface, §4.1) → the due queue is computed **locally** from the card list the extension already holds, with no endpoint involved — which is precisely what makes the due count and the whole session correct offline (DD-24) → nothing due short-circuits to "all caught up" with the time the next card returns → otherwise the start screen takes a session size and the queue is **frozen** there, so cards rated during the session do not reshuffle it (§4.4) → the card plays its saved moment through the relay-framed embed (DD-27), degrading to a text-only card whenever the player cannot be had, because rating must never be blocked by playback → reveal → rate → the scheduler produces the next state (DD-25) → the **local write lands first and the UI advances on it** (DD-26) → a `review` **outbox op** is enqueued and coalesced against whatever is already pending for that card (§4.7) → `POST /cards/:id/review` applies it **conditionally** on `srs_reviewed_at`, and **zero rows affected is success** — an older rating or a deleted card — so the op is dequeued either way and retries and redeliveries are idempotent → the next hydration **merges instead of overwriting**, keeping whichever side's `srs_reviewed_at` is newer, so the outcome does not depend on which pass runs first (DD-26).

---

## 8. Cross-cutting Concerns

**Security**
- The translation API key and the Supabase service credentials live only on the Node backend; the extension never holds them.
- The opaque session token is stored in `chrome.storage.local`, owned by the background worker, never exposed to page JS, and sent only to the Node backend.
- Per-user isolation is enforced in the Node backend on every query (database RLS may remain as a defense-in-depth backstop).
- All user-generated content (phrase text, video titles) is rendered as **plain text, never HTML**, to prevent XSS into the YouTube page.
- HTTPS for all backend/Supabase traffic. Minimum browser permissions only.
- Privacy disclosure: selected phrase text is sent to a third-party translation service.

**Performance measurement**
- NFR boundaries (card ≤500 ms, same-video replay ≤1 s, translation ≤500 ms cached / ≤2 s fresh) are measured via the browser Performance API at event boundaries.

**Offline / failure handling** (full design: backend §5.4, frontend §4.9)
- Backend down → still capture & save with `translation_status = pending`; retry later.
- Supabase (store) down → backend returns `service_unavailable`; the extension runs fully on the local cache (cards + last cached profile), queued writes retry on reconnect, no local loss. Token verification is local, so signed-in usage continues — only sign-in / refresh need Supabase Auth.
- Session token expired → the background worker refreshes it transparently via `/auth/refresh`; only an unrecoverable refresh failure signs the user out to anonymous mode (§4.9).
- Subtitles not detected → the cards-panel footer ("No subtitles here") and a player banner (SRS §4.12) both surface it — but only once that is **known**; while a transcript may still land, the caption layer shimmers instead (DD-16).

---

## 9. Known Risks & Open Questions

- **Translation language is always chosen by the user** — no browser/video language detection. On first phrase selection the user picks the translation language from the supported list, once. This sidesteps the same-language problem (e.g. an English viewer on an English video getting an English-to-English translation).
- **Ads on cross-video replay** — clicking a cards-panel card from a *different* video may trigger a pre-roll, on the in-page path as well as the full-load one. Same-video replay is smooth. We do **not** control YouTube ad behavior; what we do control is not scrubbing during one (DD-21, DD-23).
- **Cross-video deck replay drives YouTube's own router — an undocumented internal contract.** The entry that stood here ("smooth SPA cross-video navigation is not achievable from a content script, `isTrusted` gate") was wrong about the mechanism and is retired: the router does ignore synthetic `popstate`/`pushState`, but it never listened to history — it listens for a `yt-navigate` event carrying a navigation endpoint, and it accepts one dispatched from an extension's isolated world (verified live 2026-07-25; DD-23, T-10 resolved). The residual risk is that the event name or the endpoint shape is YouTube's private business and can change without notice. It is contained by design rather than by hope: acceptance is checked synchronously against the URL, and a router that stops accepting degrades straight back to the full reload — which remains the only path on a page with no player (the dashboard deck), where the timestamp rides on `?t=` and needs a real page load to be applied.
- **Reka UI shadow-DOM behavior** — validate the Dialog focus trap on the real shadow-root mount early; fall back to hand-rolled primitives (`position: fixed` inside the shadow host, native `<select>` for language) if it misbehaves across the shadow boundary.
- **YouTube DOM is the most fragile dependency.** A layout change can break capture/replay. It is contained by the `VideoPlayerAdapter` boundary, graceful degradation, and global error nets (§4.9); persisted data is decoupled, so it is never at risk. Caught by the live-YouTube suite and manual testing (DD-11) — both started by hand, so the finding is only ever as timely as the person running them; the scheduled canary (DW-58) and external error reporting (T-18) are both still deferred.
- **Auth confirmation/reset use OTP codes (resolved), but require email-template config.** Email-confirmation and password-reset links cannot open a `chrome-extension://…/auth.html` URL — browsers block navigation to extension pages from the open web, and Supabase has no hosted "set new password" UI. We sidestep this with **6-digit OTP codes** entered in the auth page (DD-05, T-22), so no hosted page is needed. The one requirement: the Supabase "Confirm signup" and "Reset password" email templates must be edited to emit the code (`{{ .Token }}`) instead of the default link — confirm this during setup.
- **OAuth web-auth-flow parity.** Google sign-in relies on `identity.launchWebAuthFlow` (CON-10). Chrome and Firefox both support it, but the redirect URL shape differs slightly per browser; validate both early and confirm each redirect is in Supabase's allowlist.
- **`/translate` is a public, paid endpoint.** Translation is offered to anonymous users, so the endpoint is callable without an account and its URL is discoverable. For MVP, cost/abuse is bounded by: a capped input length (Zod, DD-12), the backend `translations` cache (§6), a **per-IP fixed-window rate limit** (30/min, `rate_limited` 429 — Epic 3 security audit, 2026-07-02), and a **monthly spend cap + billing alert on the translation vendor account** (Google Cloud Budgets, DD-13). Per-account quotas and edge-layer throttling are deferred (considerations T-17, DW-7).
- **The review embed is a third-party surface we do not control (DD-27).** YouTube already refuses to play its embed when the parent document is `youtube.com` or a `chrome-extension://` page — hence the relay page (A-21) — and the codes it uses (152 / 153) are undocumented and could change. It may additionally refuse a given video (owner opt-out, region, age gate), or show an ad inside the embed, which would spoil the "listen first" moment. All three are contained by the same fallback floor: playback is optional, rating is not. Belongs in the deferred canary-test plan (DD-11); re-check triggers are listed in `docs/temp/review-embedded-player-feasibility.md`.
- **Review audio depends on the backend being reachable.** The video streams from YouTube, but the ~2 KB relay page comes from us, so a backend outage downgrades review to text-only rather than breaking it. This is the same dependency class as translation and sync, and it is the accepted price of keeping the listen-first card (DD-27). The *narrower* version of this risk — a healthy backend that is merely asleep — is closed: the relay is warmed when the review session opens and the backend when the strip first goes active, both fire-and-forget (DD-27, T-65). What is left is a genuine outage, and the only thing that would remove the cold path itself rather than hide it is paying for a always-warm instance (`DELIVERY.md` §5.4).
- **The rolling strip does not draw on non-json3 tracks (DD-16, T-55).** On tracks where json3 is unavailable (some manual/old subtitles, cache-served tracks) the floor falls straight through to YouTube's native captions — the guarantee holds, but our strip/karaoke/capture-from-strip are absent on those videos. The deferred middle DOM-source layer (T-55) would close this.

---

## 10. Diagrams (`docs/mvp/dd/`)

| File | Type | Shows |
|---|---|---|
| `01-system-architecture.drawio` | Component | Extension, Supabase, Node backend, Stripe, Translation API, YouTube — including the review sheet and the **three-document nesting** of its player: YouTube page → relay `<iframe>` (our origin) → YouTube embed (DD-27) |
| `02-capture-translation-flow.drawio` | Flowchart | Hover→select→timestamp→translate→save→sync |
| `03-replay-flow.drawio` | Flowchart | Same-video seek · in-page `yt-navigate` from a watch page (DD-23) · full load with `?t=` from a page with no player |
| `04-signin-sync-flow.drawio` | Sequence | Three sign-in methods (email sign-in; email sign-up + OTP-code confirmation; Google OAuth) and the first-time local→cloud upload with dedup |
| `05-subscription-stripe-flow.drawio` | Sequence | Upgrade → Payment Link → webhook → status update, plus manage/cancel via the Stripe Customer Portal |
| `06-data-model.drawio` | ER | `auth.users`, `videos`, `cards` (including the SRS columns added by `20260725070326_cards_srs_state.sql` and `phrase_end_seconds` by `20260725181218_cards_phrase_end_seconds.sql`), `profiles`, `translations` cache |
| `07-subscription-user-mapping.drawio` | Flowchart | How a payment maps to a user: sign-in gate, `client_reference_id` on first payment, `stripe_customer_id` lookup on later events |
| `08-backend-architecture.drawio` | Component | Backend layers (HTTP → service → provider), the Supabase / Translation API / Stripe boundaries, and the review-player relay as the one route that stops at the HTTP layer (§5.1) |
| `09-review-session-flow.drawio` | Flowchart | Review session: local due queue → relay-framed playback → rate → local write → `review` outbox op → conditional `POST /cards/:id/review` → merging hydration (DD-24…DD-27) |
| `architecture-capturing.drawio` | Component | **Target sketch, not the shipped path.** The capture-timing architecture as it was drawn to become: json3 as the primary source *chained with* a DOM word-index fallback. Only the json3 half ships; the DOM fallback is deferred (considerations T-24, cited from there as the target architecture). Read it as the destination, never as a description of today's code. |
