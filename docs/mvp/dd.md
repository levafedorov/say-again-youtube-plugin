# DD — SayAgain MVP
**Updated:** 2026-06-15 | **Status:** Draft

---

## 1. Overview

This document describes the design for the **MVP stage** of SayAgain. It implements `docs/mvp/srs.md` and serves `docs/mvp/urs.md`. For business context see `docs/brs.md`.

The MVP keeps the prototype's validated frontend stack and adds: persistent storage, translation, accounts with cloud sync, and a Stripe-backed subscription. Several prototype findings in `docs/temp/` are promoted into this design and cited inline.

Diagrams are in `docs/mvp/dd/` (see §11).

---

## 2. Architecture Overview

Three cooperating parts:

1. **Browser extension** (WXT, Vue 3, Pinia) — runs in the user's browser. Captures phrases on YouTube, stores them locally, renders all UI. For anything networked it talks **only to the Node backend** — never to Supabase directly.
2. **Backend service** (Node.js 24) — the single API the extension talks to. Owns all networked operations: authentication, card sync, translation, and the Stripe webhook. This API is the boundary that keeps Supabase swappable (see DD-04, DD-05).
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

Each decision is numbered so we can review them one by one.

### DD-01 — Frontend stack
**Decision:** WXT (builder), Vue 3, Pinia (state), TypeScript. WXT, Vue 3, and Pinia are carried over from the prototype; TypeScript is added for MVP.
**Rationale:** WXT gives MV3 + Firefox builds from one codebase and the shadow-root UI helper we already rely on. TypeScript is the natural fit for this stack (WXT and Vue 3 are TypeScript-first) and pays off immediately on the `VideoPlayerAdapter` interface and the Pinia stores, where untyped code would hide bugs at the boundaries between layers.

### DD-02 — Replace Headless UI with Reka UI
**Decision:** Drop Headless UI as the component primitive library; adopt **Reka UI** (the actively maintained successor to Radix Vue, v2.x).
**Why Headless UI fails our NFRs:**
- **Shadow DOM.** Our UI is mounted inside a WXT shadow root. Headless UI's overlay primitives (Dialog, Menu, Listbox, Popover) portal to `document.body` by default. We already hit exactly this class of bug in the prototype — `Teleport`/portal content escapes the shadow root and loses its scoped styles (`shadow-root-teleport-issue.md`). Headless UI has no first-class shadow-DOM render target (tracked upstream, unresolved).
- **Tree-shaking.** Headless UI Vue has a long-standing history of weak tree-shaking; for a content script injected into every YouTube page, dead-weight in the bundle works against our memory/UI-render NFRs.

**Why Reka UI:**
- Unstyled/headless primitives (small CSS, matches our minimal-overlay approach), WAI-ARIA accessible (focus trap, keyboard nav, ARIA wiring we'd otherwise hand-roll).
- Per-component ESM imports — **tree-shakeable**; we ship only the primitives we use.
- We use Reka UI for **behavior and accessibility** (focus management, keyboard nav, ARIA), but render overlays **inline** without any portal/teleport — see DD-03.

**MVP primitive needs are small:** a Switch (hover-to-pause), a language selector, a small first-run modal, a delete confirmation. We standardize on Reka UI for these.
**Fallback if Reka primitives misbehave across the shadow boundary:** hand-roll the handful of primitives with `position: fixed` inside the shadow host and use a native `<select>` for language. Lowest bundle, zero risk, at the cost of re-implementing accessibility.

### DD-03 — Shadow-root UI rule: no `Teleport`, no portal
**Decision:** No component mounted in the shadow root may use Vue `<Teleport>` or any library portal. Overlays (phrase card, first-run prompt, delete confirmation) are rendered **inline** inside the full-viewport shadow host using `position: fixed` with viewport coordinates. Reka UI primitives are configured with portalling disabled and used only for in-place behavior.
**Rationale:** direct carry-over of the prototype rule in `shadow-root-teleport-issue.md`. Shadow-DOM correctness is broader than the teleport target — focus trapping, outside-click detection, and `aria-*` id references can also break across the shadow boundary. Rendering inline (no portal) keeps content, styles, and focus inside one boundary. The Dialog focus trap must be validated early on the real shadow-root mount.

### DD-04 — All backend logic through one Node.js 24 service
**Decision:** Everything networked goes through a single **Node.js 24 + TypeScript** service (current active LTS, supported to Apr 2028) using a lightweight framework (**Hono** recommended). The extension talks **only** to this service — card sync, translation, authentication, and the Stripe webhook. We do **not** use Supabase Edge Functions, and the extension never calls Supabase directly.
**Rationale:** the Node API is a deliberate **boundary**. Because every client (extension today, mobile/web later — `architecture-platform-abstraction.md`) talks only to our API, Supabase is hidden behind it and can be replaced later without touching any client. This is the vendor-neutral seam the product owner asked for.
**Trade-off accepted (see `considerations.md`):** more of our own code and one Node service to operate, versus the near-zero-ops alternative of going direct to Supabase / using Edge Functions. We take the extra code to own the boundary.

### DD-05 — Supabase as the backing store behind Node (auth via Option 1)
**Decision:** Supabase is used **only behind the Node service**: Postgres for data, Supabase Auth for identity. The extension holds an opaque session token and always sends it to Node; Node verifies it and performs all data access. Authentication uses **Supabase Auth server-side (Option 1)** — Node delegates sign up / sign in to Supabase Auth rather than rolling its own password handling.
**Rationale:** keeps the swappable boundary from DD-04 while avoiding building our own auth (password hashing, sessions, reset) — the area where rolling your own is risky for little MVP gain.
**Trade-offs accepted (see `considerations.md`):**
- Per-user isolation moves from database Row-Level Security to **application code in Node** (every query is scoped to the caller). We no longer get the database to enforce it for free.
- Auth is the one place Supabase is still "felt": fully removing Supabase later means replacing the auth implementation behind Node. The client stays unaffected because it only ever knows an opaque token and the Node API.

### DD-06 — Stripe via hosted Payment Link
**Decision:** Upgrade opens a Stripe **Payment Link** (no in-extension card form). A Stripe webhook → Node → Supabase updates subscription status. Upgrade **requires a signed-in account**: the extension appends `?client_reference_id=<user_id>` to the link so the webhook can tie the payment back to the user (see §5, DD-09); a signed-out user is routed to the auth page first.
**Rationale:** matches the agreed MVP scope (validate willingness to pay without building full billing UI). No PCI surface in the extension.

### DD-07 — Styling via CSS Modules, injected into the shadow root
**Decision:** Component styles use **CSS Modules** (scoped, no global leakage). The compiled CSS is injected into the **shadow root** (via WXT's shadow-root UI), never `document.head`. No Tailwind/utility framework in MVP.
**Rationale:** Reka UI is unstyled, so we own styling. The UI surface is small (phrase card, sidebar, toggle, language selector, two small modals); CSS Modules keep styles local and readable without the overhead of configuring a utility framework to work inside a shadow boundary.

### DD-08 — Tree-shakeable icons
**Decision:** If icons are needed, use a per-icon ESM import set (e.g. `lucide-vue-next`); no icon fonts or barrel imports.
**Rationale:** the content script is injected into every YouTube page; only the icons actually used should reach the bundle (memory/UI-render NFRs).

### DD-09 — Account UX across three surfaces (the popup cannot auto-open)
**Decision:** Account features are split across three surfaces:
- **Sidebar** (on YouTube, fully under our control) — every message we need to show proactively: the card counter, the limit-reached notice, the account nudge, the **Upgrade** button (opens the Stripe Payment Link in a new tab — works without the popup; **requires a signed-in account**, so for a signed-out user it routes to the auth page first, then opens the link with the user's `client_reference_id` — see DD-06, §5), and a "Create account / Sign in" button that opens the auth page.
- **Popup** (toolbar icon) — the passive account hub the user opens deliberately: status, Sign out, Upgrade. When signed out it routes to the auth page.
- **Auth page** (`auth.html` in a new tab) — the one place the sign up / sign in forms live; on first sign-in it runs the local→cloud upload.
**Rationale:** browsers only open the popup on an explicit icon click — it cannot be shown automatically (e.g. on hitting the card limit), so anything proactive must live in the sidebar. The sign-in forms live on a single real extension page (reliable, full-size, never injected into the YouTube DOM), reached from both the sidebar and the popup, so the form is not duplicated. On Sign out, the local card cache is cleared and the on-page list empties; signing back in re-hydrates it from the cloud.

### DD-10 — Monorepo with pnpm workspaces
**Decision:** Extension and backend live in one repository, structured as a **pnpm workspace monorepo** with three packages:
```
/
  packages/
    extension/   — WXT + Vue 3 + TypeScript (browser extension)
    backend/     — Node.js 24 + Hono + TypeScript (API service)
    shared/      — shared TypeScript types (API request/response contracts)
```
**Rationale:** both packages are TypeScript, so the API contract between them can be expressed as types in `shared/` and imported by both sides — if a backend endpoint changes and the extension client is not updated, the compiler catches it immediately. A single repository also means atomic commits when a feature spans both packages, and one CI pipeline for the whole system.
**Trade-off accepted:** slightly more tooling setup (pnpm workspaces, per-package `tsconfig`) versus two separate repositories with simpler individual setups. The shared-types benefit makes this worthwhile from day one.

### DD-11 — Testing strategy (MVP scope)
**Decision:** **Vitest** is the single test runner for both packages. No Vue Test Utils, no E2E browser automation in MVP.

| Layer | Tool | Target coverage |
|---|---|---|
| Backend API endpoints | Vitest + Hono test client | ~80% |
| Pinia stores + pure composables | Vitest | ~70% |
| YouTube-DOM-dependent code | Manual testing on YouTube | — |
| Vue components | Skip for MVP | — |
| E2E | Skip for MVP | — |

**Rationale:** backend endpoints are the critical boundary (DD-04) and test cleanly in isolation. Stores and pure composables contain business logic that is straightforward to unit-test. Code tightly coupled to YouTube's live DOM (player, subtitles, mutations) cannot be meaningfully tested in a synthetic environment — manual testing on YouTube is the only reliable option. Vue component tests and E2E are not justified at MVP scale.
**Revisit when:** SRS review flow is added, or component/DOM bugs become a recurring source of regressions.

---

## 4. Frontend Design

### 4.1 Entrypoints (WXT)
- **Content script** (`youtube.com/watch*`) — capture, replay, sidebar phrase list, settings panel, first-run language prompt. Also hosts all **proactive** account messaging (see DD-09): card counter, limit-reached notice, account nudge, the Upgrade button (requires sign-in — DD-09), and a "Create account / Sign in" button. Mounts the shadow-root UI.
- **Background service worker** — owns the Supabase session/auth token, hosts the **SyncEngine** and **MergeService** (§4.7), routes translation requests to the backend, and brokers `chrome.storage` access. Keeping network + token logic here keeps secrets/tokens out of the page context.
- **Popup** (toolbar icon) — passive account hub the user opens themselves: signed-in email, subscription status, Sign out, Upgrade. When signed out, it routes to the auth page.
- **Auth page** (`auth.html`, a dedicated extension page opened in a new tab) — the single home for the sign up / sign in forms; on first sign-in it triggers the local→cloud upload (§4.7). Reachable from both the sidebar and the popup.

No `library.html` entrypoint — the library page is deferred (`architecture-library-page.md`).

### 4.2 VideoPlayerAdapter
A `VideoPlayerAdapter` interface isolates all YouTube-specific DOM/player logic from platform-agnostic business logic (`architecture-platform-abstraction.md`):

```ts
interface VideoPlayerAdapter {
  getCurrentTime(): number
  seekTo(timestamp: number): void
  getCurrentVideoInfo(): { platform: string; videoId: string; videoTitle: string; videoUrl: string }
  navigateTo(videoUrl: string, timestamp: number): void
  getSubtitleContainer(): Element | null
}
```
MVP ships only the YouTube implementation. Everything above the adapter (stores, cards, sidebar, settings, sync) is platform-agnostic.

### 4.3 Capture subsystem
Promotes two prototype findings into the MVP design:

- **Subtitle text selection vs YouTube drag** (`youtube-subtitle-drag-investigation.md`): YouTube repositions the caption box via a JS `mousemove` handler and a native HTML5 `dragstart` ghost. To allow text selection we (1) block `mousemove` propagation in the capture phase while the button is held inside the caption area, (2) `preventDefault` on `dragstart` in the caption area, and (3) inject CSS overriding `user-select`/`cursor` on `.ytp-caption-segment` and `.caption-window`.
- **Timestamps — indexed per caption line** (`timestamp-capture-improvement.md`): a `MutationObserver` records `video.currentTime` in a `WeakMap` keyed by each caption line (`.ytp-caption-segment`) as it appears in the DOM. The card timestamp is the appearance time of the line containing the **first selected word**, **minus a small head-start** (~0.5–1 s) so replay begins just before the phrase rather than after it — captions, especially auto-generated ones, appear in the DOM a beat *after* the words are spoken. If no indexed entry exists, fall back to `currentTime − offset`. Per-word indexing (finer precision inside long auto-generated rolling lines) is a deferred refinement — see `considerations.md` T-12. This is an explicit MVP-stage upgrade over the prototype's fixed-offset guess.

### 4.4 State (Pinia)
Three stores, each backed by the storage repository:
- **Phrases** — in-memory card list, reads/writes through the storage repository.
- **Settings** — native language, hover-to-pause preference. For registered users these are read from `GET /profile` and changes are written back via `PATCH /profile` **while online** — offline the settings are read-only (§4.7); for anonymous users they live only in `chrome.storage.local` and stay editable offline.
- **Auth** — session, user identity, subscription status and card limit. The subscription status and limit come from `GET /profile` (§5).

### 4.5 Storage layer
A repository abstraction sits behind the stores so the persistence backend can change without touching UI:
- **Anonymous users:** `chrome.storage.local` is the store of record.
- **Registered users:** the cloud (via the Node backend) is the source of truth; `chrome.storage.local` is a **local cache** hydrated through Node, so the extension keeps working when offline (reliability NFR).
MVP uses `chrome.storage.local` for the local layer for everyone — the 100-card free cap fits well within quota. IndexedDB is a target-stage migration (`storage-strategy.md`).

### 4.6 Translation client
On phrase-card open, the client requests a translation via the background worker → `POST /translate`. Results are cached (in-memory + persisted with the card on save). If the backend is unavailable the card is saved with `translation_status = pending` and a retry fills it in later (SRS 4.6). The translation API **key is never in the client** — see §8.

The target language is fixed at capture in the card's `translation_lang`. Changing the native language later does **not** re-translate already-saved cards — each keeps the translation captured at save time (the sidebar may therefore show a mix of languages). A `pending` card's retry uses the card's stored `translation_lang`, **not** the current setting, so a card dispatched before a language change is still filled in the language the user expected when they saved it.

### 4.7 Sync and merge
Two separate modules in the background worker sit on top of the storage repository (§4.5) and reach the cloud **only through the Node backend** (never Supabase directly). They are split because they differ in lifecycle and algorithm: a one-shot set reconciliation vs. a continuous operation stream.

**MergeService — one-shot, on first sign-in.** Reconciles the anonymous local set into the cloud account: uploads all local cards, skipping any `(platform, video_id, timestamp, phrase_text)` already present (dedup → AC-21), backstopped by a DB unique constraint (§6). It also **merges** the locally chosen settings (native language, hover-to-pause) into the profile via `PATCH /profile` **non-destructively**: a field already set in the cloud (e.g. from another device) is kept, and only unset profile fields are filled from local — so a language picked while anonymous is not lost and an existing cloud preference is not clobbered. The card upload is set-vs-set reconciliation with dedup only — **no conflict resolution** (target-stage, T-4); this is the seam where full merge grows. MVP merge does not archive on limit overflow (deferred, T-5).

**SyncEngine — continuous, steady state.** Keeps this device's local mutations and the cloud eventually consistent:
- *Save / delete:* the change is written to the local cache first — the confirmation is based on that write (non-blocking, SRS Reliability) — and recorded as an operation in a durable **outbox** in `chrome.storage.local`.
- *Flush:* a background task sends queued operations to Node (`POST /cards`, `DELETE /cards/:id`) and clears them on success; while offline they stay queued and retry on reconnect, so no local change is lost.
- *Coalescing:* operations are keyed by the card's client-generated id — a create followed by a delete of the same id while both are still pending cancel out and nothing is sent (covers save-then-delete while offline).
- *Ordering on reconnect:* the outbox is flushed **up** before hydrating **down**, so a delete made offline reaches the cloud before the cache is re-read — a deleted card cannot reappear via hydration.
- *Idempotency:* the client-generated id makes a retried create safe; deleting an already-absent card is treated as success.
- *Hydrate:* in steady state the cloud is authoritative; cards load via Node into the local cache.

**Profile / settings sync (not the card outbox).** The profile is a single small record, so it does **not** use the SyncEngine outbox — it is a last-write-wins sync of one record:
- *Down:* `GET /profile` on load / sign-in populates the Settings store and the subscription fields of the Auth store (§4.4).
- *Up:* a registered user's setting change is applied locally and written online via `PATCH /profile`.
- *Offline (registered):* settings editing **requires connectivity** — the settings controls are read-only when offline. We deliberately do not build offline settings durability (a buffered/dirty-flag sync) for MVP. Anonymous users' settings are local-only and stay editable offline.
- `subscription_status` flows **down only** (webhook-owned, §5) and is re-fetched via `GET /profile`; the client never writes it.

MVP intentionally omits multi-device offline merge / conflict resolution (target-stage, T-4); the single-device durability above is what the reliability NFR requires, and the MergeService seam is where multi-device merge later grows.

### 4.8 UI reference (prototype look-and-feel, carried into MVP)

The MVP preserves the prototype's validated visuals (DD-01, DD-02, DD-07). The screenshots below are the reference look for the two core surfaces; they are prototype captures, so exact copy and styling may be refined.

**These are prototype captures — MVP layers more onto the same surfaces and is not fully shown here.** Treat them as the look-and-feel baseline, not the complete MVP UI. On top of what is pictured, MVP adds: the sidebar's **"Current video only"** filter (§4.3), the **remaining-card counter** and **limit-reached notice**, the **"Create account / Sign in"** and **Upgrade** controls (DD-09, §4.1), the **settings panel** and **first-run language selector** (§4.1; SRS 4.10), and the phrase card's **auto-translation** with its **pending-translation indicator** (§4.6). Each of these is specified in its own section; the screenshots are only the visual starting point.

**Phrase card** — appears over the video when the user selects subtitle text; shows the selected phrase and the Play (replay), Save, and dismiss (✕) actions (§4.1).

![Phrase card overlay on selected subtitle text](dd/ui-card.png)

**Sidebar with saved cards** — the SayAgain panel docked in the YouTube right column; each card shows the phrase, its source video title, and the Play (replay) and delete (✕) actions (§4.3).

![Sidebar panel listing saved phrase cards](dd/ui-sidepanel-with-cards.png)

**In-page layout** — both surfaces in context: the panel docked above the recommendations (empty state) and the phrase card over the player.

![SayAgain panel and phrase card in the YouTube watch page](dd/ui.png)

---

## 5. Backend Design (Node.js 24)

A small Hono service — the single API the extension calls. Stateless; secrets via environment variables. Supabase sits behind it.

- **Auth** (`/auth/*`) — sign up / sign in / sign out / current session. Built on Supabase Auth server-side (Option 1, DD-05): Node calls Supabase Auth; the client never touches Supabase. The client holds an opaque session token and always sends it to Node.
- **Cards** (`/cards`, `/cards/:id`) — list / create / delete, plus the first-sign-in bulk upload. Node upserts the `videos` row (by `(platform, video_id)`) then writes the card. Per-user scoping is enforced on **every** query (`where user_id = <caller>`); authorization lives in application code (DD-05). Dedup on upload by `(user_id, platform, video_id, timestamp_seconds, phrase_text)` — `phrase_text` is part of the key so two distinct phrases captured from the same caption line (same timestamp, see §4.3) are not collapsed. The client-generated `id` and `created_at` (the original save time) are **supplied by the client and preserved as-is** — Node does not regenerate them — so a card keeps its identity and reverse-chronological order (AC-04) survives the first-sign-in upload.
- **Profile** (`/profile`) — the registered user's profile row, scoped to the caller (DD-05). The row is created on sign-up with `subscription_status = free`.
  - **`GET /profile`** — returns `native_language`, `hover_to_pause`, `subscription_status` and the derived card limit. This is the source for both the Settings store and the subscription fields of the Auth store (§4.4).
  - **`PATCH /profile`** — updates **only** the mutable settings (`native_language`, `hover_to_pause`). `subscription_status` is **not** client-writable — it is set only by the Stripe webhook — so the client cannot grant itself a subscription.
- **`POST /translate`** — body `{ text, targetLang }`. Calls the third-party translation API using the server-held key, applies a response cache, returns `{ translation }`.
- **`POST /webhooks/stripe`** — verifies the Stripe signature, **resolves the user**, maps the event to a subscription status, and writes it to that user's `profiles` row. User resolution depends on the event:
  - **`checkout.session.completed`** (first payment): the user is `session.client_reference_id` — the extension appends `?client_reference_id=<user_id>` when opening the Payment Link (DD-06). Node also stores `session.customer` as `stripe_customer_id` on that row.
  - **`customer.subscription.updated` / `.deleted`** (renewal, cancel): these carry no `client_reference_id`, so the user is found by the previously stored `stripe_customer_id`.

  Handling is **idempotent** (Stripe may redeliver an event) — status is written via upsert. See `dd/07-subscription-user-mapping.drawio`.

Deployment: any container/Node host (Railway / Fly / Render). HTTPS only.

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
| created_at | timestamptz | client-set save date; preserved on upload (keeps AC-04 order) |
| updated_at | timestamptz | |

Composite FK `(platform, video_id)` → `videos(platform, video_id)`. Unique constraint `(user_id, platform, video_id, timestamp_seconds, phrase_text)` → enforces dedup on upload (AC-21). Every column in the key is load-bearing: the user scopes the dedup, `(platform, video_id)` identifies the video, `timestamp_seconds` distinguishes the same phrase spoken at different moments, and `phrase_text` distinguishes different phrases captured at the same moment (one caption line = one timestamp, §4.3). Dedup is **exact** `phrase_text` equality (no trim/case-folding) — the re-uploaded local card carries the identical stored string, so an exact match is sufficient. Raw `phrase_text` is indexed directly in MVP; the migration to a hashed key for long phrases is deferred (`considerations.md` T-4).

**Relationships:** one `videos` row has many `cards` (1—N); one user has many `cards` (1—N). `cards` is the link that carries the phrase data, so users↔videos is effectively many-to-many *through* it (no separate join table). The card→video reference is the natural key `(platform, video_id)` (text), which keeps offline-created cards valid without a server round-trip — the active `VideoPlayerAdapter` stamps both on capture. `platform` defaults to `youtube` in MVP and is part of the key so a second platform (e.g. Bilibili via `VideoPlayerAdapter`) can coexist without a schema change (T-13). Local storage is denormalized (each card carries its video info); the Node backend normalizes into `videos` + `cards` on upload and re-joins on read.

**`profiles`**
| Column | Type | Notes |
|---|---|---|
| user_id | uuid PK FK → auth.users | row created on sign-up |
| native_language | text | settings sync; read/written via `/profile` (§5) |
| hover_to_pause | boolean | settings sync; read/written via `/profile` (§5) |
| subscription_status | text | `free` \| `active` \| `canceled`; server-managed (Stripe webhook only), not client-writable |
| stripe_customer_id | text | nullable; set from `session.customer` on first checkout (user mapped via `client_reference_id`); the key for matching later subscription events (§5) |

Card limit is derived: `active` → unlimited; otherwise 100. Per-user isolation is enforced in the Node backend (every query scoped to the caller); database RLS may be kept as a defense-in-depth backstop.

---

## 7. Key Flows

- **Capture + translation** — `dd/02-capture-translation-flow.drawio`: hover-pause → select (drag fix) → resolve timestamp (MutationObserver) → build card → request translation → render → Save → local write → (registered) sync.
- **Replay** — `dd/03-replay-flow.drawio`: same-video → `seekTo` directly; cross-video → full reload via `navigateTo` (YouTube's SPA router ignores synthetic navigation — `cross-video-navigation.md`). State survives because cards are persisted (local/cloud), so reload is acceptable.
- **Sign-in & local→cloud upload** — `dd/04-signin-sync-flow.drawio`.
- **Subscription** — `dd/05-subscription-stripe-flow.drawio` (happy path) and `dd/07-subscription-user-mapping.drawio` (how a payment is tied to a user): signed-in Upgrade → Payment Link with `client_reference_id` → Stripe → webhook → Node resolves the user (via `client_reference_id` on first payment, via `stripe_customer_id` on later events) and writes status → Supabase → extension re-fetches the profile and lifts the limit.

---

## 8. Cross-cutting Concerns

**Security**
- The translation API key and the Supabase service credentials live only on the Node backend; the extension never holds them (SRS Security).
- The opaque session token is stored in `chrome.storage.local`, owned by the background worker, never exposed to page JS, and sent only to the Node backend.
- Per-user isolation is enforced in the Node backend on every query (database RLS may remain as a defense-in-depth backstop).
- All user-generated content (phrase text, video titles) is rendered as **plain text, never HTML**, to prevent XSS into the YouTube page.
- HTTPS for all backend/Supabase traffic. Minimum browser permissions only.
- Privacy disclosure: selected phrase text is sent to a third-party translation service.

**Performance measurement**
- NFR boundaries (card ≤500 ms, same-video replay ≤1 s, translation ≤500 ms cached / ≤2 s fresh) are measured via the browser Performance API at event boundaries. **Lighthouse is not used** for MVP — it does not meaningfully apply to a `chrome-extension://` surface or to measuring our code on youtube.com (`lighthouse-future.md`).

**Offline / failure handling**
- Backend down → still capture & save with `translation_status = pending`; retry later.
- Supabase down → extension runs fully on the local cache; sync resumes on reconnect, no local loss.
- Subtitles not detected → sidebar shows "Subtitles not detected".

---

## 9. Known Risks & Open Questions

- **Translation language is always chosen by the user** — MVP does no browser/video language detection. On first phrase selection the user picks the translation language from the supported list, once. This deliberately sidesteps the same-language problem in `video-language-detection.md` (e.g. an English viewer on an English video getting an English-to-English translation). Auto-detecting the video's subtitle language remains a target-stage idea.
- **Ads on cross-video replay** (`replay-ad-interruption.md`): clicking a sidebar card from a *different* video may trigger a pre-roll. Same-video replay is smooth. Consider surfacing a small "from another video" hint. We do **not** control YouTube ad behavior.
- **Smooth SPA cross-video navigation is not achievable** from a content script (`isTrusted` gate). Full reload is the accepted MVP behavior.
- **Reka UI shadow-DOM behavior** — validate the Dialog focus trap on the real shadow-root mount early; fall back to DD-02's hand-rolled primitives if needed.

---

## 10. Deferred to Target

Out of MVP, with existing notes: full library page (`architecture-library-page.md`); spaced repetition + SM-2/FSRS (`srs-algorithm.md`); cram mode (`srs-cram-mode.md`); statistics; export; live transcript; IndexedDB migration (`storage-strategy.md`); multi-device offline merge & conflict resolution; 30-day archival/grace; Bilibili/other platforms (only the `VideoPlayerAdapter` boundary exists now); mobile/web clients (only the API-first boundary exists now); Lighthouse in CI (`lighthouse-future.md`); Safari.

---

## 11. Diagrams (`docs/mvp/dd/`)

| File | Type | Shows |
|---|---|---|
| `01-system-architecture.drawio` | Component | Extension, Supabase, Node backend, Stripe, Translation API, YouTube |
| `02-capture-translation-flow.drawio` | Flowchart | Hover→select→timestamp→translate→save→sync |
| `03-replay-flow.drawio` | Flowchart | Same-video seek vs cross-video reload |
| `04-signin-sync-flow.drawio` | Sequence | Sign-in and first-time local→cloud upload with dedup |
| `05-subscription-stripe-flow.drawio` | Sequence | Upgrade → Payment Link → webhook → status update |
| `06-data-model.drawio` | ER | `auth.users`, `videos`, `cards`, `profiles` |
| `07-subscription-user-mapping.drawio` | Flowchart | How a payment maps to a user: sign-in gate, `client_reference_id` on first payment, `stripe_customer_id` lookup on later events |
