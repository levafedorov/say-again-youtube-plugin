# DD — SayAgain MVP
**Updated:** 2026-07-14 | **Status:** Approved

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

### DD-03 — Shadow-root UI rule: no `Teleport`, no portal
**Decision:** No component mounted in the shadow root may use Vue `<Teleport>` or any library portal. Overlays (capture popup, first-run prompt, delete confirmation) are rendered **inline** inside the full-viewport shadow host using `position: fixed` with viewport coordinates. (The redesign's control-bar hover label is the one candidate exception under review — see DD-15.) Reka UI primitives are configured with portalling disabled and used only for in-place behavior.
**Rationale:** content portalled to `document.body` escapes the shadow root and loses its scoped styles. Shadow-DOM correctness is broader than the teleport target — focus trapping, outside-click detection, and `aria-*` id references can also break across the shadow boundary. Rendering inline keeps content, styles, and focus inside one boundary.

### DD-04 — All backend logic through one Node.js 24 service
**Decision:** Everything networked goes through a single **Node.js 24 + TypeScript** service (current active LTS, supported to Apr 2028) using a lightweight framework (**Hono** recommended). The extension talks **only** to this service — card sync, translation, authentication, and the Stripe webhook. We do **not** use Supabase Edge Functions, and the extension never calls Supabase directly.
**Rationale:** the Node API is a deliberate **boundary**. Because every client talks only to our API, Supabase is hidden behind it and can be replaced later without touching any client.

### DD-05 — Supabase as the backing store behind Node (auth via Option 1)
**Decision:** Supabase is used **only behind the Node service**: Postgres for data, Supabase Auth for identity. The extension holds an opaque session token and always sends it to Node; Node verifies it and performs all data access. Authentication uses **Supabase Auth server-side (Option 1)** — Node delegates sign up / sign in / **password reset** to Supabase Auth rather than rolling its own password handling.

Two sign-in methods are offered, both via Supabase Auth:
- **Email + password** — sign-up requires **email confirmation** via a **6-digit OTP code**: Supabase emails the code (the email template uses `{{ .Token }}`, not a link), the user enters it on the auth page, and Node verifies it (`verifyOtp`, type `signup`) to activate and sign in the account. **Password reset** works the same way — Supabase emails a recovery code, the user enters it on the auth page with a new password, and Node verifies the code (`verifyOtp`, type `recovery`) then sets the password (`updateUser`). Using codes instead of clickable links is deliberate: an email link can't open a `chrome-extension://` page, so codes keep the whole flow inside our auth page with **no hosted web page** (considerations T-22). Supabase has no hosted "set new password" UI, so a link would have forced us to host one anyway.
- **Google OAuth** — accounts arrive pre-verified, so no separate confirmation step. The OAuth dance is the **one** place a browser-level redirect touches Supabase directly: the extension obtains the provider authorize URL from Node (`POST /auth/oauth/google`, which calls Supabase `signInWithOAuth({ skipBrowserRedirect: true })`), runs it through `chrome.identity.launchWebAuthFlow` with the extension's `chromiumapp.org` redirect, and Supabase returns the session in the redirect fragment. This is a **user-agent redirect to the identity provider, not a data API call**, so it does not violate DD-04 — and the returned tokens still flow to the background worker, the sole token owner (§4.1), exactly as the email/password path does. Requires the `identity` browser permission (CON-10).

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
- **Cards panel** (on YouTube, fully under our control — formerly "sidebar", DD-14) — every message we need to show proactively: the card counter, the limit-reached notice, the account nudge, the **Upgrade** button (opens the standalone upgrade page / Stripe Payment Link in a new tab; **requires a signed-in account**, so for a signed-out user it routes to the auth page first, then opens the link with the user's `client_reference_id` — see DD-06, §5). The cards-panel header contains a **profile icon** with three states: (1) not signed in → text link "Sign in / Sign up" that opens `auth.html`; (2) signed in, free → profile icon + dropdown: "Sign out", "Go Pro" (stub, Epic 4); (3) subscribed → distinct pro icon + dropdown: "Sign out". The panel reads session state via `auth/get-session` message to the background worker (pull on open, after sign-out, after `session-established`) — never reads `chrome.storage.local` directly (NFR13). The three-state profile-icon model is retained from the pre-redesign design; only its styling and its host surface (docked sidebar → slide-in cards panel) change.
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
**Decision:** **Vitest** is the single test runner for both packages. No Vue Test Utils, no E2E browser automation.

| Layer | Tool | Target coverage |
|---|---|---|
| Backend API endpoints | Vitest + Hono test client | ~80% |
| Pinia stores + pure composables | Vitest | ~70% |
| YouTube-DOM-dependent code | Manual testing on YouTube | — |
| Vue components | Skip | — |
| E2E | Skip | — |

**Rationale:** backend endpoints are the critical boundary (DD-04) and test cleanly in isolation. Stores and pure composables contain business logic that is straightforward to unit-test. Code tightly coupled to YouTube's live DOM (player, subtitles, mutations) cannot be meaningfully tested in a synthetic environment — manual testing on YouTube is the only reliable option.

**Refinement (mvp-code-qa, considerations T-28):** "pure composables" includes the capture composables (`use-subtitle-capture`, `use-hover-to-pause`) whose only DOM coupling is `window`/`document` listener registration plus reaching the page through the `VideoPlayerAdapter` seam. They are unit-tested by mounting through a no-op renderer, stubbing `window`/`document` to capture the registered handlers, and mocking the adapter — so their guard/delegation/timing logic is covered **without** simulating YouTube's live DOM. Only code that genuinely needs that live DOM — the adapter implementations, MutationObserver wiring, and Vue components — stays "Manual"/"Skip" above.

### DD-12 — Request validation with Zod 4 Mini (schemas in `shared/`)
**Decision:** Validate all backend inputs — request bodies for `/cards`, `/profile`, `/translate`, and the Stripe webhook payload — with **Zod 4 Mini** (`zod/v4-mini`). The schemas live in the `shared/` package (DD-10): the backend validates against them at runtime, and both packages derive their TypeScript types from the same schemas.
**Rationale:** one definition yields both runtime validation and static types, so the API contract cannot drift between extension and backend. Zod 4 Mini's functional API is tree-shakeable, keeping unused schema code out of the extension bundle (memory / UI-render NFRs).

### DD-13 — Translation provider: Google Cloud Translation (v2 Basic)
**Decision:** The MVP translates through **Google Cloud Translation API v2 (Basic)** via the official `@google-cloud/translate` Node SDK, called **only** from the `TranslationProvider` boundary (§5.2). The server holds the credentials; the extension never sees them. The fixed supported-language list in `shared/` (§4.4) is the subset of Google's translation target languages we expose.
**Rationale:** broad target-language coverage (~135 languages) so the native-language list can stay wide for learners whose own language is anything; low cost ($20 per million characters) — negligible for short subtitle selections, which are length-capped by Zod (DD-12); an official, maintained Node SDK; results are deterministic per `(text, targetLang)`, matching the immutable `translations` cache (§6); and built-in **budget caps + billing alerts** (Cloud Budgets) that satisfy the spend-cap control in §9. The provider stays swappable (DD-04, §5.2): replacing it touches only this one adapter, so the choice is reversible if quality or price disappoints.

### DD-14 — Cards panel is a slide-in overlay, not a docked column
**Decision:** The saved-cards surface (formerly "sidebar", now the **cards panel**) renders **inline inside the shadow host** (DD-03 still holds — inline, `position: fixed`, no teleport) but **animates in/out and reserves no permanent layout space**. It slides in over the video from the right on the watch player, and from the page's right edge over the recommendations on a full watch page. It is opened/closed from a **Cards button in the player control bar** carrying a count badge. The term "sidebar" is replaced by "cards panel" throughout the design.
**Rationale:** the redesign's on-top-of-native principle (UX-DR-01) — the plugin adds no permanent chrome; the panel is summoned on demand and gives its space back. No data-model or storage change; this is a rendering/animation and entry-point change only.

### DD-15 — Hover-label overflow vs the no-portal rule (DD-03) — decision needed
**Decision (open):** UX-DR-05 requires an instant hover label rendered **below** each icon button. On the bottom control-bar pill, that label must **overflow the player**, which the mockups illustrate as a portaled tooltip — and this **conflicts with DD-03 ("no `Teleport`, no portal")**. Two candidate resolutions, to be settled by a small prototype:
- **(a)** Relax DD-03 narrowly for this one **non-interactive, style-self-contained** label rendered through a controlled portal (it carries no focus, no outside-click, no `aria` id references across the boundary — the reasons DD-03 exists do not apply to it).
- **(b)** Keep it inline: render the label within the player-overlay layer without leaving the shadow host (e.g. position it so it reads without needing to escape the player clip).
**Status:** **decision needed** (see §9). A prototype is recommended before committing. Until resolved, treat the control-bar hover label's rendering mechanism as unfinalized.

**Control-bar controls placement.** The redesigned pills, the Cards button, and the "back to now" control live **in YouTube's player control bar**. How our controls are injected into the native control bar — and how the hover-label overflow is handled (the reason a portal is even discussed, DD-15) — is an architecture point **to finalize from the subtitle spike outcome**, together with the rolling-strip anchoring (DD-16).

### DD-16 — Rolling subtitle strip: requirements-level here, anchoring finalized from the spike
**Decision:** The plugin renders its **own rolling subtitle strip** that replaces the native caption line, with a per-word karaoke highlight and capture-from-strip (SRS §4.13). The **layered fallback floor** is load-bearing and is fixed here: **json3 (per-word karaoke) → DOM caption-appearance-time source (line-level strip + line highlight) → native captions (never a frozen/blank strip)**; the native line is hidden **only while the strip has live data**. This floor is what makes replacing the native line safe — validated by `docs/temp/rolling-subtitles-feasibility.md` (conditional GO on exactly this 3-layer floor).
**To finalize from the subtitle spike outcome:** the exact **strip anchoring/scroll mechanism** — how the strip is positioned under the header, how it scrolls with the player, and how it survives the lifecycle/layout edge cases (seek, ads, fullscreen/theater/resize, live streams, auto-translated tracks, SPA navigation) — is being finalized in the subtitle spike and is **not fixed here**; only the requirements-level behavior and the fallback floor above are. The transcript store must drop the previous video's words on navigation and cap the scroll-back history buffer (memory NFR).
**Rationale:** the timing data already exists in memory (the json3 parse behind today's replay head-start); the risk is lifecycle/layout and the missing-track case, not the timing math — so the requirement is stated surface-neutrally and the mechanism is deferred to the spike, per the feasibility study.

---

## 4. Frontend Design

### 4.1 Entrypoints (WXT)
- **Content script** (`youtube.com/watch*`) — capture, replay, the **rolling subtitle strip** (DD-16), the **cards panel** (DD-14), settings window, first-run language prompt, the first-capture hint, and the over-video **player notices** (SRS §4.12). Injects the redesigned **control-bar controls** (Cards button, pills, "back to now" — DD-15). Also hosts all **proactive** account messaging (DD-09): card counter, limit-reached notice, account nudge, Upgrade button (requires sign-in), and the cards-panel header **profile icon** (three states: not signed in / free / pro — see DD-09). Mounts the shadow-root UI.
- **Background service worker** — owns the Supabase session/auth token, hosts the **SyncEngine** and **MergeService** (§4.7), routes translation requests to the backend, and brokers `chrome.storage` access. Keeping network + token logic here keeps secrets/tokens out of the page context.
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
The MVP ships the YouTube implementation. Everything above the adapter (stores, cards, cards panel, settings, sync) is platform-agnostic. The adapter has a **defined failure contract**: queries return `null` when the expected DOM is absent (a YouTube layout change, no captions) and commands surface a typed failure rather than throwing into the caller (e.g. `seekTo` returns `boolean`) — so the layer above degrades gracefully (§4.9) and never assumes the DOM is present. The caption-DOM methods (`getPlayerRoot` / `isWithinSubtitle` / `getCaptionSegment` / `isCaptionSegment` / `findCaptionSegments` / `getSubtitleSelectableCss`) are the seam used by the capture subsystem (§4.3) and by the deferred DOM word-index fallback (considerations T-24); subtitle-area tests go through them rather than a single `getSubtitleContainer`.

### 4.3 Capture subsystem

- **Subtitle text selection vs YouTube drag:** YouTube repositions the caption box via a JS `mousemove` handler and a native HTML5 `dragstart` ghost. To allow text selection we (1) block `mousemove` propagation in the capture phase while the button is held inside the caption area, (2) `preventDefault` on `dragstart` in the caption area, and (3) inject CSS overriding `user-select`/`cursor` on `.ytp-caption-segment` and `.caption-window`.
- **Timestamps — real spoken time from the json3 caption track:** YouTube's player fetches its caption track as a timedtext `json3` payload carrying each word's *real spoken* start time (`tStartMs` / per-word `tOffsetMs`) — unlike DOM appearance time, which lags the audio by ~1–2 s. A `world:MAIN` content script sniffs the player's own timedtext **response body** and forwards it (via `postMessage`) to the isolated content script, which parses it (`timedtext.ts`) and, on selection, matches the selected phrase to its words and returns the spoken start time **minus a small head-start (~0.3 s)**. No extra browser permission is needed (we piggyback on the player's own request — no re-fetch). This is a `CaptionTimingSource` (`timing-source.ts`) behind a stable seam so additional sources can be chained later. **Graceful degradation:** if the track was missed (fetched before the sniffer installed, served from cache, or non-json3) the source yields no answer and capture falls back to `currentTime − 0.75 s`, never crashing or blocking (§4.9). A DOM word-index source (caption appearance time) is the documented future fallback (considerations T-24), not in the MVP.

### 4.4 State (Pinia)
Three stores, each backed by the storage repository:
- **Phrases** — in-memory card list, reads/writes through the storage repository.
- **Settings** — native language, hover-to-pause preference. For registered users these are read from `GET /profile` and changes are written back via `PATCH /profile` **while online** — offline the settings are read-only (§4.7); for anonymous users they live only in `chrome.storage.local` and stay editable offline.
  - The native-language picker is a **searchable (autocomplete) selector** over a fixed list of supported target languages defined **once in the `shared/` package** (DD-10) and imported by both the extension (the picker) and the backend (to validate `targetLang`, §5). The list ships in the bundle — **no network call and no separate endpoint** — so the picker works offline and at first run, and the extension can never offer a language the backend can't translate to. Live-syncing this list from the translation API is out of MVP scope (recorded in `considerations.md`).
- **Auth** — session, user identity, subscription status and card limit. The subscription status and limit come from `GET /profile` (§5).

### 4.5 Storage layer
A repository abstraction sits behind the stores so the persistence backend can change without touching UI:
- **Anonymous users:** `chrome.storage.local` is the store of record.
- **Registered users:** the cloud (via the Node backend) is the source of truth; `chrome.storage.local` is a **local cache** hydrated through Node, so the extension keeps working when offline (reliability NFR).

The local layer is `chrome.storage.local` for everyone — the 100-card free cap fits well within quota.

**Schema versioning & migration.** Every `chrome.storage.local` payload carries a `schema_version` integer. On startup the background worker compares it to the build's current version and, if older, runs ordered idempotent migration steps (`vN → vN+1`) before any store reads the data. Migrations are forward-only and never drop a field without moving its data, so existing cards and settings survive an extension update (Reliability NFR). The version is bumped whenever the persisted card or settings shape changes.

### 4.6 Translation client
On capture-popup open, the client requests a translation via the background worker → `POST /translate`. The translation is persisted with the card on save, so reopening a saved card shows it instantly without another request. If the backend is unavailable the card is saved with `translation_status = pending` and a retry fills it in later — driven by the background worker's periodic `chrome.alarms` wake-up (§4.7) and on reconnect: each pass re-requests `POST /translate` for every `pending` card using that card's stored `translation_lang`, with the capped backoff of §4.9, and flips the card to `done` (updating the cards panel) on success. The translation API **key is never in the client** — see §8.

The target language is fixed at capture in the card's `translation_lang`. Changing the native language later does **not** re-translate already-saved cards — each keeps the translation captured at save time (the cards panel may therefore show a mix of languages). A `pending` card's retry uses the card's stored `translation_lang`, **not** the current setting, so a card dispatched before a language change is still filled in the language the user expected when they saved it.

### 4.7 Sync and merge
Two separate modules in the background worker sit on top of the storage repository (§4.5) and reach the cloud **only through the Node backend** (never Supabase directly). They are split because they differ in lifecycle and algorithm: a one-shot set reconciliation vs. a continuous operation stream.

**MergeService — one-shot, on first sign-in.** Reconciles the anonymous local set into the cloud account: uploads all local cards, skipping any `(platform, video_id, timestamp_seconds, phrase_text)` already present (dedup), backstopped by a DB unique constraint (§6). It also **merges** the locally chosen settings (native language, hover-to-pause) into the profile via `PATCH /profile` **non-destructively**: a field already set in the cloud (e.g. from another device) is kept, and only unset profile fields are filled from local — so a language picked while anonymous is not lost and an existing cloud preference is not clobbered. The card upload is set-vs-set reconciliation with dedup only.

**SyncEngine — continuous, steady state.** Keeps this device's local mutations and the cloud eventually consistent:
- *Save / delete:* the change is written to the local cache first — the confirmation is based on that write (non-blocking) — and recorded as an operation in a durable **outbox** in `chrome.storage.local`.
- *Flush:* a background task sends queued operations to Node (`POST /cards`, `DELETE /cards/:id`) and clears them on success; while offline they stay queued and retry on reconnect, so no local change is lost.
- *Coalescing:* operations are keyed by the card's client-generated id — a create followed by a delete of the same id while both are still pending cancel out and nothing is sent (covers save-then-delete while offline).
- *Ordering on reconnect:* the outbox is flushed **up** before hydrating **down**, so a delete made offline reaches the cloud before the cache is re-read — a deleted card cannot reappear via hydration.
- *Idempotency:* the client-generated id makes a retried create safe; deleting an already-absent card is treated as success.
- *Hydrate:* in steady state the cloud is authoritative; cards load via Node into the local cache.

**Background wake-ups (MV3 lifecycle).** The background service worker is event-driven and the browser may terminate it when idle, so neither the outbox flush nor the translation retry (§4.6) can rely on a long-lived in-memory timer. A persistent **`chrome.alarms`** alarm wakes the worker (~1 min while operations or `pending` translations are queued, backing off to a slow heartbeat when nothing is pending) to flush the outbox and retry translations; the worker also flushes opportunistically on reconnect and whenever a new operation is enqueued. Both the outbox and the `pending` cards live in `chrome.storage.local`, so a revived worker rebuilds its work from storage — a termination mid-flush loses nothing and resumes on the next wake-up.

**Profile / settings sync (not the card outbox).** The profile is a single small record, so it does **not** use the SyncEngine outbox — it is a last-write-wins sync of one record:
- *Down:* `GET /profile` on load / sign-in populates the Settings store and the subscription fields of the Auth store (§4.4). The last successful `GET /profile` is cached in `chrome.storage.local`, so settings and subscription stay readable when offline or when the store is unavailable; they refresh on the next successful read.
- *Up:* a registered user's setting change is applied locally and written online via `PATCH /profile`.
- *Offline (registered):* settings editing **requires connectivity** — the settings controls are read-only when offline. Anonymous users' settings are local-only and stay editable offline.
- `subscription_status` flows **down only** (webhook-owned, §5) and is re-fetched via `GET /profile`; the client never writes it.

### 4.8 UI reference

**The minimalist redesign is the current visual reference.** The clickable mockups in `dd/minimal-design-*.html` and their index `dd/MOCKUPS-MAP.md` are the source of truth for the redesigned surfaces; the UX Design Requirements in §4.10 (UX-DR-01…UX-DR-12) capture the locked decisions. Exact copy and styling may be refined during implementation.

The three earlier screenshots (`dd/ui-card.png`, `dd/ui-sidepanel-with-cards.png`, `dd/ui.png`) are **superseded** and no longer describe the design:
- `dd/ui-card.png` ("Phrase card overlay") → superseded by the **capture popup** (`minimal-design-capture.html`).
- `dd/ui-sidepanel-with-cards.png` ("panel **docked in the YouTube right column**") → superseded by the slide-in **cards panel** (`minimal-design-deck.html`, `minimal-design-mockup.html`).
- `dd/ui.png` ("panel **docked above the recommendations**") → superseded by `minimal-design-fullpage-mockup.html`.

The panel no longer **docks**; the "docked in the right column" / "docked above the recommendations" wording is removed (DD-14). Map of surfaces to mockups:

| Surface | Mockup |
|---|---|
| Full over-video experience (rolling strip, both pills, capture popup, panel slide-in) | `minimal-design-mockup.html` |
| Fitting into native buttons + responsive | `minimal-design-mockup-responsive.html` |
| Whole watch-page context (panel over recommendations) | `minimal-design-fullpage-mockup.html` |
| Cards panel — header, account, footer statuses, card states | `minimal-design-deck.html` |
| Capture popup — length, loading, limit, blue pill | `minimal-design-capture.html` |
| Capture with no language set (choose-language chip) | `minimal-design-capture-no-language.html` |
| Settings — language sub-screen, pause-on-hover, offline | `minimal-design-settings.html` |
| Player notice banner | `minimal-design-player-banner.html` |
| First-capture hint | `minimal-design-first-capture-hint.html` |
| First-run language window | `minimal-design-first-run-language.html` |
| Upgrade-to-Pro page | `minimal-design-upgrade.html` |
| Auth (sign in / sign up / code / reset / success) | `minimal-design-auth.html` |

(`minimal-design-dashboard.html` shows the deferred dashboard — T-50, out of this pass.)

### 4.9 Error handling

The extension is local-first (§4.5), so **no failure loses user data** — writes land in the local cache first, and network work is retried from the durable outbox (§4.7). On top of that:

- **Session expiry / token refresh (background worker).** All calls to Node go through one API client in the background worker; it is the single place that attaches the token, normalizes errors, and refreshes the session transparently — stores and UI never see the token mechanics. The access token is a short-lived JWT:
  - On a `401 unauthenticated` (or proactively near expiry) it calls `POST /auth/refresh` through Node (DD-04), gets a new token, and retries the original request **once**.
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

The minimalist redesign locks the following visual/behavior decisions. Source of truth: `dd/MOCKUPS-MAP.md` + the `dd/minimal-design-*.html` mockups. These complement the technical decisions (DD-01…DD-16) and the system features (SRS §4).

| ID | UX design requirement | Source |
|---|---|---|
| UX-DR-01 | **On-top-of-native principle** — the plugin lives on top of native YouTube, not as a separate app: controls sit in the player control bar, the capture popup inherits the subtitle style, and the cards panel takes **no permanent space**. | `MOCKUPS-MAP.md` shared principles; all mockups |
| UX-DR-02 | **Cards panel = slide-in overlay** — slides in from the right over the video (`mockup.html`) and from the page's right edge over the recommendations on a full watch page (`fullpage-mockup.html`); opened/closed from a control-bar Cards button with a count badge (DD-14). | `mockup.html`, `fullpage-mockup.html`, `deck.html` |
| UX-DR-03 | **Two shadowing pills** — a **blue** capture-popup pill acts on the picked fragment; a **white** control-bar pill shadows whole lines. The whole-line target and the "back to now" control depend on the rolling-subtitle model (DD-16). The mockup's **Voice/microphone button is omitted** (T-52). | `mockup.html`, `capture.html` |
| UX-DR-04 | **Capture popup restyle** — pill actions Play again / Loop / Save + a muted Close; blue tint ties it to the selection; ~330 px, wraps up to 3 lines; translation loads spinner → text. | `capture.html` |
| UX-DR-05 | **Instant hover labels under pills** — a styled label below each icon button on hover, with the native `title` kept as the a11y baseline. On the bottom control bar the label must overflow the player — **this conflicts with DD-03's no-portal rule and is resolved by DD-15 (decision needed)**. Applied to the capture popup pill, the control-bar pill, and the cards-panel header icons. | `MOCKUPS-MAP.md` risk 2.1 |
| UX-DR-06 | **First-capture hint** — one-time soft-blue coach pill "Select a phrase to save it" with a text-caret icon and an arrow to the subtitle; bobs; gone for good after the first save or X; no permanent UI at rest. | `first-capture-hint.html` |
| UX-DR-07 | **Inline choose-language chip** — when no language is set the capture popup shows a quiet "Choose language" chip where the translation would be (not a blocking window); saved cards show "Set language to translate"; no dead-end. | `capture-no-language.html`, `deck.html` |
| UX-DR-08 | **Player banner** — top-center over-video notice (like YouTube's own), states no-subtitles / limit / offline / saved; saved auto-hides ~2 s; the no-subtitles banner is text-only (no "turn on CC" button). | `player-banner.html` |
| UX-DR-09 | **Cards-panel footer status** — quiet always-on indicator (count / limit / no-subtitles / offline) with priority limit → subtitles → offline; a quiet Go Pro next to the count in the normal state (hidden at 0 cards). | `deck.html` |
| UX-DR-10 | **Settings / auth / upgrade restyle** — settings as a centered in-page window over a dimmed background with a language sub-screen (back arrow); auth (`auth.html`) and upgrade (`upgrade.html`) as standalone full pages in the same style. | `settings.html`, `auth.html`, `upgrade.html` |
| UX-DR-11 | **State color language** — amber = attention/blocked, gray = passive info, green = success, blue = action/accent; warm-sand `#ecc79c` for the karaoke word pill; one shared wording across popup, footer, and banner. | `MOCKUPS-MAP.md` |
| UX-DR-12 | **Hover-to-pause default ON** — pairs with the first-capture hint so the moving subtitle can actually be selected (SRS §4.10). | `first-capture-hint.html` |
| UX-DR-13 | **Rolling subtitle strip + karaoke** — the plugin's own strip replaces the native line (current sharp, neighbors dimmed, scroll/click history, blue "back to now"), per-word karaoke on ASR / line-level on manual, capture directly from the strip. Requirements-level only; anchoring/scroll mechanism and the never-worse-than-native fallback floor are governed by DD-16. | `mockup.html`, `MOCKUPS-MAP.md`; `docs/temp/rolling-subtitles-feasibility.md` |

**Theme:** anything over the dark video (player, subtitles, pills, capture popup, in-player cards) is always dark and does not switch theme. A light/dark theme toggle for page-level surfaces (the page-level cards panel, dashboard) is **out of this pass** (T-51).

---

## 5. Backend Design (Node.js 24)

A small Hono service — the single API the extension calls. Stateless; secrets via environment variables. Supabase sits behind it. It talks to Supabase through the official `@supabase/supabase-js` client (Auth + Postgres), to Stripe through the official `stripe` Node SDK (webhook signature verification), and to Google Cloud Translation through the official `@google-cloud/translate` SDK (DD-13). Request bodies are validated with Zod 4 Mini schemas from `shared/` (DD-12).

### 5.1 Layering
The service is three layers; a request flows top→down and never skips one. See `dd/08-backend-architecture.drawio`.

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
- **IdentityProvider** — sign up / in / out, **token refresh**, **password reset**, and **Google OAuth URL generation** via Supabase Auth (DD-05). The session token is **opaque to the client** but is a Supabase-issued **JWT** that the backend **verifies locally** with the project's JWT secret (HS256, `SUPABASE_JWT_SECRET` — §5.5), checking the signature and the `exp` / `aud` claims on every request, so per-request auth is **no round-trip to Supabase Auth** — only the auth operations themselves actually call it. This is the one place Supabase Auth is "felt" (DD-05).
- **TranslationProvider** — `translate(text, targetLang)` against **Google Cloud Translation v2** (DD-13) with the server-held key. A `translations` cache (Postgres, §6) is checked before each call and written back on a miss; since translations are immutable for a given `(text, targetLang)`, a hit needs no revalidation. Swapping the translation vendor means reimplementing only this adapter.
- **Stripe** — the `stripe` SDK is touched only in the webhook route (signature verification), the subscription service (event → status mapping), and the billing-portal route (creating a Customer Portal session from the caller's `stripe_customer_id`, DD-06).

Because the service layer depends on these interfaces rather than the SDKs, the boundaries are real (a vendor swap is local to one adapter) and testable (backend unit tests run against mocked interfaces — DD-11).

**Multi-table writes are not transactional; they self-heal on retry.** A card create upserts the `videos` row (idempotent by `(platform, video_id)`) then inserts the card (idempotent by the client-generated `id`). If the second write fails, retrying repeats both safely — the video upsert becomes a no-op and the card insert completes — so no cross-table transaction is needed.

### 5.3 Endpoints

- **Auth** (`/auth/*`) — built on Supabase Auth server-side (Option 1, DD-05): Node calls Supabase Auth; the client never makes a *data* call to Supabase (the Google OAuth redirect is a user-agent redirect, not a data call — DD-05). The client holds an opaque session token and always sends it to Node.
  - `POST /auth/signup` — email + password; triggers Supabase's **email-confirmation** mail carrying a 6-digit code. The account stays unconfirmed (cannot sign in) until the code is verified (DD-05).
  - `POST /auth/confirm-email` — body `{ email, code }`; Node calls `verifyOtp` (type `signup`) to confirm the account and return a session.
  - `POST /auth/signin` — email + password; rejected with `unauthenticated` while the email is unconfirmed.
  - `POST /auth/signout` — ends the session.
  - `POST /auth/refresh` — exchanges the Supabase refresh token for a new access token through Node (DD-04), so the client never calls Supabase to refresh.
  - `GET /auth/session` — current session / signed-in identity.
  - `POST /auth/oauth/google` — returns the Supabase **Google authorize URL** (`signInWithOAuth({ skipBrowserRedirect: true })`) for the extension to run via `chrome.identity.launchWebAuthFlow` (DD-05). Google accounts are pre-verified — no confirmation step.
  - `POST /auth/password-reset` — body `{ email }`; sends a recovery email carrying a 6-digit code (Supabase `resetPasswordForEmail`, template using `{{ .Token }}`).
  - `POST /auth/password-update` — body `{ email, code, newPassword }`; Node verifies the recovery code (`verifyOtp`, type `recovery`) to obtain a recovery session, then sets the new password (`updateUser`).
- **Cards** (`/cards`, `/cards/:id`, `/cards/bulk`) — list / create / delete, plus the first-sign-in bulk upload (**`POST /cards/bulk`** — one request carrying an array of cards, capped at the 100-card free limit; each element uses the same dedup, idempotency, and client-supplied `id` / `created_at` rules as a single create). Node upserts the `videos` row (by `(platform, video_id)`) then writes the card. Per-user scoping is enforced on **every** query (`where user_id = <caller>`); authorization lives in application code (DD-05). Dedup on upload by `(user_id, platform, video_id, timestamp_seconds, phrase_text)` — `phrase_text` is part of the key so two distinct phrases captured from the same caption line (same timestamp, see §4.3) are not collapsed. The client-generated `id` and `created_at` (the original save time) are **supplied by the client and preserved as-is** — Node does not regenerate them — so a card keeps its identity and reverse-chronological order survives the first-sign-in upload.
- **Profile** (`/profile`) — the registered user's profile row, scoped to the caller (DD-05). The row is created when the account is first provisioned — email/password sign-up or first Google sign-in (DD-05) — with `subscription_status = free`.
  - **`GET /profile`** — returns `native_language`, `hover_to_pause`, `subscription_status` and the derived card limit. This is the source for both the Settings store and the subscription fields of the Auth store (§4.4).
  - **`PATCH /profile`** — updates **only** the mutable settings (`native_language`, `hover_to_pause`). `subscription_status` is **not** client-writable — it is set only by the Stripe webhook — so the client cannot grant itself a subscription.
- **`POST /translate`** — body `{ text, targetLang }`; the Zod schema (DD-12) **caps `text` length** and validates `targetLang` against the shared supported-language list (§4.4). Consults the `translations` cache (§6) first; on a miss, calls Google Cloud Translation (DD-13) with the server-held key, stores the result, and returns `{ translation }`. The endpoint is reachable by anonymous users (translation is shown before sign-up), so it is **public** — cost/abuse is bounded by the input cap, the cache, and a vendor-side spend cap (§9). A **request-body size limit (`bodyLimit`, 16 KB) is enforced before the body is parsed**: the Zod `text` cap only applies *after* `JSON.parse`, so the body limit is what bounds the memory an unauthenticated caller can force the parser to allocate. An oversized body is rejected as `validation_failed` (400) via the standard error seam (§5.4). This guard is distinct from the per-IP rate limiting / per-account quotas deferred under T-17 — those bound *vendor spend*; this bounds *parse-time memory* — so it ships in the MVP even though those do not. (Decided in the Story 2.1 code review, 2026-06-22.)
- **`POST /webhooks/stripe`** — verifies the Stripe signature, **resolves the user**, maps the event to a subscription status, and writes it to that user's `profiles` row. User resolution depends on the event:
  - **`checkout.session.completed`** (first payment): the user is `session.client_reference_id` — the extension appends `?client_reference_id=<user_id>` when opening the Payment Link (DD-06). Node also stores `session.customer` as `stripe_customer_id` on that row.
  - **`customer.subscription.updated` / `.deleted`** (renewal, cancel): these carry no `client_reference_id`, so the user is found by the previously stored `stripe_customer_id`.

  **Status mapping** (Stripe subscription status → our `subscription_status`, §6): `active` / `trialing` → `active`; `past_due` / `unpaid` → kept `active` (access is not cut on the first failed charge — Stripe's dunning retries it); `canceled` / `incomplete_expired` → `canceled`; `incomplete` is ignored (no successful payment yet — the row stays `free` until `checkout.session.completed`).

  Handling is **idempotent** (Stripe may redeliver an event) — status is written via upsert. See `dd/07-subscription-user-mapping.drawio`.
- **`POST /billing/portal`** — for a signed-in user with a `stripe_customer_id` (§6), creates a Stripe **Customer Portal** session for that customer and returns its one-time URL; the extension opens it in a new tab (DD-06). The user cancels/manages there, and the resulting `customer.subscription.*` event is handled by the webhook above — so this route only mints the session and writes nothing itself. A caller with no `stripe_customer_id` (never subscribed) gets `not_found`.

### 5.4 Error handling
- **One error shape, defined in `shared/`** — every failure returns `{ error: { code, message } }` (DD-12), so the typed client branches on `code`, never on text.
- **Code set** (with HTTP status): `unauthenticated` (401), `validation_failed` (400), `limit_reached` (403), `not_found` (404), `translation_unavailable` (503), `service_unavailable` (503), `internal` (500).
- **Where errors are produced and mapped (the clean seam):** the service layer throws typed **domain errors** that carry a `code`; a single handler in the HTTP layer (Hono `onError`) maps them to `{ status, code, message }`. Services never build HTTP responses, and the HTTP layer never embeds business rules. Any uncaught or unknown error maps to `internal`.
- **No internal leakage:** an `internal` (500) returns a generic message; the real cause is logged server-side only.
- **Translation failure is a contract, not a crash:** any vendor failure — timeout (the call is time-bounded to honour the ≤2 s NFR), 5xx, rate limit, or an exhausted vendor spend cap (§9) — maps to `translation_unavailable` (503). The result is not cached and the backend does not retry the vendor itself; this is the client's signal to save the card with `translation_status = pending` and retry later with backoff (§4.6, §4.9), not a hard error.
- **A transient backing-store failure is `service_unavailable`, not `internal`.** If Supabase Postgres is unreachable or times out, the endpoint returns `service_unavailable` (503) so the client treats it as a temporary outage (queue/retry, fall back to cache) rather than a bug; `internal` (500) is reserved for our own defects. Because token verification is local (§5.2), a Supabase **Auth** outage does not affect already-signed-in requests — only sign up / in / out / refresh depend on it.
- **Webhook:** an invalid Stripe signature returns 400; a transient processing failure returns 5xx so Stripe redelivers (handling is idempotent, §5.3).

Deployment: any container/Node host. HTTPS only.

### 5.5 Configuration (environment variables)
All secrets and environment-specific values are injected as environment variables — none are committed — and the service fails fast on startup if a required one is missing.

| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Supabase project URL (Postgres + Auth via `@supabase/supabase-js`). |
| `SUPABASE_SECRET_KEY` | Server-side secret key for all data access behind the API (DD-05); never shipped to the client. |
| `SUPABASE_JWT_SECRET` | Verifies the session JWT locally on every request (§5.2). |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to the Google Cloud service-account key for Translation (DD-13). |
| `GCP_PROJECT_ID` | Google Cloud project hosting the Translation API. |
| `STRIPE_SECRET_KEY` | Stripe API key for the `stripe` SDK (webhook, status mapping, Customer Portal sessions). |
| `STRIPE_WEBHOOK_SECRET` | Verifies `POST /webhooks/stripe` signatures (§5.3). |
| `STRIPE_PORTAL_RETURN_URL` | Where Stripe returns the user after the Customer Portal (DD-06, `POST /billing/portal`). |
| `PORT` / `NODE_ENV` | Standard host / runtime config. |

Google OAuth credentials (client id / secret) are **not** backend env vars — they live in **Supabase Auth's** provider config (DD-05). Supabase's redirect allowlist must include the extension's web-auth redirect URL (`https://<extension-id>.chromiumapp.org/`). Email confirmation and password reset use OTP **codes**, not redirect links (DD-05), so they need no auth-page URL in the allowlist — but the Supabase email templates for "Confirm signup" and "Reset password" must be switched to emit the code (`{{ .Token }}`).

The **extension** build needs only public values — the backend base URL and the Stripe Payment Link URL (DD-06) — injected at build time via WXT env, never secrets.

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
| created_at | timestamptz | client-set save date; preserved on upload (keeps reverse-chronological order) |
| updated_at | timestamptz | |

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
- **Replay** — `dd/03-replay-flow.drawio`: same-video → `seekTo` directly; cross-video → full reload via `navigateTo` (YouTube's SPA router ignores synthetic navigation behind the `isTrusted` gate). State survives because cards are persisted (local/cloud), so reload is acceptable.
- **Sign-in & local→cloud upload** — `dd/04-signin-sync-flow.drawio`.
- **Subscription** — `dd/05-subscription-stripe-flow.drawio` (happy path) and `dd/07-subscription-user-mapping.drawio` (how a payment is tied to a user): signed-in Upgrade → Payment Link with `client_reference_id` → Stripe → webhook → Node resolves the user (via `client_reference_id` on first payment, via `stripe_customer_id` on later events) and writes status → Supabase → extension re-fetches the profile and lifts the limit. **Manage / cancel:** "Manage subscription" → `POST /billing/portal` → Stripe Customer Portal → the user cancels there → `customer.subscription.deleted/.updated` reaches the same webhook → status `canceled` → profile re-fetched, limit re-applied (DD-06).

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
- Subtitles not detected → the cards-panel footer ("No subtitles here") and a player banner (SRS §4.12) both surface it.

---

## 9. Known Risks & Open Questions

- **Translation language is always chosen by the user** — no browser/video language detection. On first phrase selection the user picks the translation language from the supported list, once. This sidesteps the same-language problem (e.g. an English viewer on an English video getting an English-to-English translation).
- **Ads on cross-video replay** — clicking a cards-panel card from a *different* video may trigger a pre-roll. Same-video replay is smooth. Consider surfacing a small "from another video" hint. We do **not** control YouTube ad behavior.
- **Smooth SPA cross-video navigation is not achievable** from a content script (`isTrusted` gate). Full reload is the accepted behavior.
- **Reka UI shadow-DOM behavior** — validate the Dialog focus trap on the real shadow-root mount early; fall back to hand-rolled primitives (`position: fixed` inside the shadow host, native `<select>` for language) if it misbehaves across the shadow boundary.
- **YouTube DOM is the most fragile dependency.** A layout change can break capture/replay. It is contained by the `VideoPlayerAdapter` boundary, graceful degradation, and global error nets (§4.9); persisted data is decoupled, so it is never at risk. Caught via manual testing (DD-11); external error reporting is deferred (`considerations.md`).
- **Auth confirmation/reset use OTP codes (resolved), but require email-template config.** Email-confirmation and password-reset links cannot open a `chrome-extension://…/auth.html` URL — browsers block navigation to extension pages from the open web, and Supabase has no hosted "set new password" UI. We sidestep this with **6-digit OTP codes** entered in the auth page (DD-05, T-22), so no hosted page is needed. The one requirement: the Supabase "Confirm signup" and "Reset password" email templates must be edited to emit the code (`{{ .Token }}`) instead of the default link — confirm this during setup.
- **OAuth web-auth-flow parity.** Google sign-in relies on `identity.launchWebAuthFlow` (CON-10). Chrome and Firefox both support it, but the redirect URL shape differs slightly per browser; validate both early and confirm each redirect is in Supabase's allowlist.
- **`/translate` is a public, paid endpoint.** Translation is offered to anonymous users, so the endpoint is callable without an account and its URL is discoverable. For MVP, cost/abuse is bounded by: a capped input length (Zod, DD-12), the backend `translations` cache (§6), and a **monthly spend cap + billing alert on the translation vendor account** (Google Cloud Budgets, DD-13). Per-IP rate limiting and per-account quotas are deferred (`considerations.md`).
- **Hover-label portal vs DD-03 — decision needed (DD-15).** The control-bar hover label must overflow the player, which the mockups render as a portaled tooltip — conflicting with DD-03's no-portal rule. Resolve by either narrowly relaxing DD-03 for this one non-interactive, style-self-contained label through a controlled portal, or by an inline solution. A small prototype is recommended before committing.
- **Rolling-strip anchoring is being finalized in the subtitle spike (DD-16).** The requirements-level behavior and the 3-layer fallback floor are fixed, but the exact strip anchoring/scroll mechanism and its survival across the lifecycle/layout edge cases (seek, ads, fullscreen/theater/resize, live streams, auto-translated tracks, SPA navigation) are the dominant residual risk. They are to finalize from the subtitle spike outcome; the acceptance bar is in `docs/temp/rolling-subtitles-feasibility.md`.

---

## 10. Diagrams (`docs/mvp/dd/`)

| File | Type | Shows |
|---|---|---|
| `01-system-architecture.drawio` | Component | Extension, Supabase, Node backend, Stripe, Translation API, YouTube |
| `02-capture-translation-flow.drawio` | Flowchart | Hover→select→timestamp→translate→save→sync |
| `03-replay-flow.drawio` | Flowchart | Same-video seek vs cross-video reload |
| `04-signin-sync-flow.drawio` | Sequence | Three sign-in methods (email sign-in; email sign-up + OTP-code confirmation; Google OAuth) and the first-time local→cloud upload with dedup |
| `05-subscription-stripe-flow.drawio` | Sequence | Upgrade → Payment Link → webhook → status update, plus manage/cancel via the Stripe Customer Portal |
| `06-data-model.drawio` | ER | `auth.users`, `videos`, `cards`, `profiles`, `translations` cache |
| `07-subscription-user-mapping.drawio` | Flowchart | How a payment maps to a user: sign-in gate, `client_reference_id` on first payment, `stripe_customer_id` lookup on later events |
| `08-backend-architecture.drawio` | Component | Backend layers (HTTP → service → provider) and the Supabase / Translation API / Stripe boundaries |
</content>
</invoke>
