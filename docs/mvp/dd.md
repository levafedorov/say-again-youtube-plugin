# DD — SayAgain MVP
**Updated:** 2026-06-13 | **Status:** Draft

---

## 1. Overview

This document describes the design for the **MVP stage** of SayAgain. It implements `docs/mvp/srs.md` and serves `docs/mvp/urs.md`. For business context see `docs/brs.md`.

The MVP keeps the prototype's validated frontend stack and adds: persistent storage, translation, accounts with cloud sync, and a Stripe-backed subscription. Several prototype findings in `docs/temp/` are promoted into this design and cited inline.

Diagrams are in `docs/mvp/dd/` (see §11).

---

## 2. Architecture Overview

Three cooperating parts:

1. **Browser extension** (WXT, Vue 3, Pinia) — runs in the user's browser. Captures phrases on YouTube, stores them, renders all UI, talks to Supabase and the backend.
2. **Supabase** — authentication, Postgres database (cards + profile/subscription), and Row-Level Security. The source of truth for registered users. Card CRUD goes directly extension → Supabase via `supabase-js` with the user's JWT (API-first; no extension-specific coupling — see `architecture-platform-abstraction.md`).
3. **Backend service** (Node.js 24) — handles only the operations that require server-held secrets: the translation proxy and the Stripe webhook. It does **not** sit in front of card CRUD.

```
Extension  ──(JWT, supabase-js)──▶  Supabase (Auth + Postgres + RLS)
    │                                      ▲
    ├──(POST /translate)──▶ Node backend ──┘ (writes subscription status)
    │                          │
    │                          ▼
    │                    Translation API
    │
    └──(open Payment Link)──▶ Stripe ──(webhook)──▶ Node backend ──▶ Supabase
```

See `dd/01-system-architecture.drawio`.

---

## 3. Technology Decisions

Each decision is numbered so we can review them one by one.

### DD-01 — Keep the prototype frontend stack
**Decision:** WXT (builder), Vue 3, Pinia (state). Unchanged from `docs/prototype/spec.md`.
**Rationale:** validated in the prototype; no reason to churn. WXT gives MV3 + Firefox builds from one codebase and the shadow-root UI helper we already rely on.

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

### DD-04 — Backend on Node.js 24 (with a challenge)
**Decision (chosen):** a minimal **Node.js 24** service (current active LTS, supported to Apr 2028) using a lightweight framework (**Hono** recommended — tiny, fast, portable). Two responsibilities: `POST /translate` and the Stripe webhook.
**Challenge to discuss in review:** the version is fine; the open question is whether MVP needs a *standalone* Node service at all. Supabase already provides auth, Postgres, an auto-generated REST API, and **Edge Functions** (Deno). Translation-proxy + Stripe-webhook could both be Edge Functions — zero extra hosting to operate.
- **Keep Node** if we want: freedom from Edge runtime limits (cold starts, execution caps), easier local testing, and a clean foundation for the future **API-first backend** that mobile/web clients will share (`architecture-platform-abstraction.md`).
- **Go Edge-only** if we want the smallest possible MVP ops surface.
This DD is written for the Node path per the stated preference, but the design is deliberately thin so switching to Edge Functions later costs little.

### DD-05 — Supabase for auth + data
**Decision:** Supabase Auth (email/password, JWT) and Postgres with Row-Level Security. Card CRUD happens extension → Supabase directly via `supabase-js`.
**Rationale:** fastest path to accounts + cross-device sync; RLS enforces per-user isolation at the database; the auto REST API satisfies the API-first boundary without bespoke server code.

### DD-06 — Stripe via hosted Payment Link
**Decision:** Upgrade opens a Stripe **Payment Link** (no in-extension card form). A Stripe webhook → Node → Supabase updates subscription status.
**Rationale:** matches the agreed MVP scope (validate willingness to pay without building full billing UI). No PCI surface in the extension.

### DD-07 — Styling via CSS Modules, injected into the shadow root
**Decision:** Component styles use **CSS Modules** (scoped, no global leakage). The compiled CSS is injected into the **shadow root** (via WXT's shadow-root UI), never `document.head`. No Tailwind/utility framework in MVP.
**Rationale:** Reka UI is unstyled, so we own styling. The UI surface is small (phrase card, sidebar, toggle, language selector, two small modals); CSS Modules keep styles local and readable without the overhead of configuring a utility framework to work inside a shadow boundary.

### DD-08 — Tree-shakeable icons
**Decision:** If icons are needed, use a per-icon ESM import set (e.g. `lucide-vue-next`); no icon fonts or barrel imports.
**Rationale:** the content script is injected into every YouTube page; only the icons actually used should reach the bundle (memory/UI-render NFRs).

### DD-09 — Account UX across three surfaces (the popup cannot auto-open)
**Decision:** Account features are split across three surfaces:
- **Sidebar** (on YouTube, fully under our control) — every message we need to show proactively: the card counter, the limit-reached notice, the account nudge, the **Upgrade** button (opens the Stripe Payment Link in a new tab — works without the popup), and a "Create account / Sign in" button that opens the auth page.
- **Popup** (toolbar icon) — the passive account hub the user opens deliberately: status, Sign out, Upgrade. When signed out it routes to the auth page.
- **Auth page** (`auth.html` in a new tab) — the one place the sign up / sign in forms live; on first sign-in it runs the local→cloud upload.
**Rationale:** browsers only open the popup on an explicit icon click — it cannot be shown automatically (e.g. on hitting the card limit), so anything proactive must live in the sidebar. The sign-in forms live on a single real extension page (reliable, full-size, never injected into the YouTube DOM), reached from both the sidebar and the popup, so the form is not duplicated. On Sign out, the local card cache is cleared and the on-page list empties; signing back in re-hydrates it from the cloud.

---

## 4. Frontend Design

### 4.1 Entrypoints (WXT)
- **Content script** (`youtube.com/watch*`) — capture, replay, sidebar phrase list, settings panel, first-run language prompt. Also hosts all **proactive** account messaging (see DD-09): card counter, limit-reached notice, account nudge, the Upgrade button, and a "Create account / Sign in" button. Mounts the shadow-root UI.
- **Background service worker** — owns the Supabase session/auth token, orchestrates sync (local ↔ cloud), routes translation requests to the backend, and brokers `chrome.storage` access. Keeping network + token logic here keeps secrets/tokens out of the page context.
- **Popup** (toolbar icon) — passive account hub the user opens themselves: signed-in email, subscription status, Sign out, Upgrade. When signed out, it routes to the auth page.
- **Auth page** (`auth.html`, a dedicated extension page opened in a new tab) — the single home for the sign up / sign in forms; on first sign-in it triggers the local→cloud upload (§4.7). Reachable from both the sidebar and the popup.

No `library.html` entrypoint — the library page is deferred (`architecture-library-page.md`).

### 4.2 VideoPlayerAdapter
A `VideoPlayerAdapter` interface isolates all YouTube-specific DOM/player logic from platform-agnostic business logic (`architecture-platform-abstraction.md`):

```ts
interface VideoPlayerAdapter {
  getCurrentTime(): number
  seekTo(timestamp: number): void
  getCurrentVideoInfo(): { videoId: string; videoTitle: string; videoUrl: string }
  navigateTo(videoUrl: string, timestamp: number): void
  getSubtitleContainer(): Element | null
}
```
MVP ships only the YouTube implementation. Everything above the adapter (stores, cards, sidebar, settings, sync) is platform-agnostic.

### 4.3 Capture subsystem
Promotes two prototype findings into the MVP design:

- **Subtitle text selection vs YouTube drag** (`youtube-subtitle-drag-investigation.md`): YouTube repositions the caption box via a JS `mousemove` handler and a native HTML5 `dragstart` ghost. To allow text selection we (1) block `mousemove` propagation in the capture phase while the button is held inside the caption area, (2) `preventDefault` on `dragstart` in the caption area, and (3) inject CSS overriding `user-select`/`cursor` on `.ytp-caption-segment` and `.caption-window`.
- **Accurate timestamps** (`timestamp-capture-improvement.md`): instead of the prototype's fixed `currentTime − 3s` offset, a `MutationObserver` records `video.currentTime` in a `WeakMap` keyed by each `.ytp-caption-segment` as it appears in the DOM. On selection we look up the segment's true appearance time; we fall back to the offset constant if no entry is found. This is an explicit MVP-stage upgrade.

### 4.4 State (Pinia)
- `usePhrasesStore` — in-memory list, reads/writes through the storage repository.
- `useSettingsStore` — native language, hover-to-pause.
- `useAuthStore` — session, user, subscription status / card limit.

### 4.5 Storage layer
A repository abstraction sits behind the stores so the persistence backend can change without touching UI:
- **Anonymous users:** `chrome.storage.local` is the store of record.
- **Registered users:** Supabase is the source of truth; `chrome.storage.local` is a **local cache** hydrated from the cloud, so the extension keeps working when offline (reliability NFR).
MVP uses `chrome.storage.local` for the local layer for everyone — the 100-card free cap fits well within quota. IndexedDB is a target-stage migration (`storage-strategy.md`).

### 4.6 Translation client
On phrase-card open, the client requests a translation via the background worker → `POST /translate`. Results are cached (in-memory + persisted with the card on save). If the backend is unavailable the card is saved with `translation_status = pending` and a retry fills it in later (SRS 4.6). The translation API **key is never in the client** — see §8.

### 4.7 Sync service
For registered users the background worker reconciles the local cache with Supabase:
- **First sign-in:** upload all local cards, skipping any `(video_url, timestamp)` already present (dedup → AC-21). Enforced additionally by a DB unique constraint (§6).
- **Steady state:** cloud is authoritative; cards hydrate from Supabase into the local cache on load.
MVP intentionally omits multi-device offline merge / conflict resolution (target-stage; the broader merge component is tracked separately).

---

## 5. Backend Design (Node.js 24)

A small Hono service. Stateless; secrets via environment variables.

- **`POST /translate`** — body `{ text, targetLang }`. Calls the third-party translation API using the server-held key, applies a response cache, returns `{ translation }`. Validates the caller's Supabase JWT.
- **`POST /webhooks/stripe`** — verifies the Stripe signature, maps the event (checkout completed / subscription updated / canceled) to a subscription status, and writes it to the user's row in Supabase using the service role key.

Card CRUD is **not** routed here — it goes extension → Supabase directly. This keeps the backend minimal and the API-first boundary clean.

Deployment: any container/Node host (Railway / Fly / Render). HTTPS only.

---

## 6. Data Model

Supabase Postgres. See `dd/06-data-model.drawio`.

**`cards`**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK → auth.users | RLS scopes rows to owner |
| phrase_text | text | rendered as plain text only |
| translation | text | nullable while pending |
| translation_status | text | `pending` \| `done` |
| video_id | text | |
| video_url | text | |
| video_title | text | |
| timestamp_seconds | numeric | |
| created_at | timestamptz | save date |
| updated_at | timestamptz | |

Unique constraint `(user_id, video_url, timestamp_seconds)` → enforces dedup on upload (AC-21).

**`profiles`**
| Column | Type | Notes |
|---|---|---|
| user_id | uuid PK FK → auth.users | |
| native_language | text | settings sync |
| hover_to_pause | boolean | settings sync |
| subscription_status | text | `free` \| `active` \| `canceled` |
| stripe_customer_id | text | nullable |

Card limit is derived: `active` → unlimited; otherwise 100. RLS policies: a user can read/write only rows where `user_id = auth.uid()`.

---

## 7. Key Flows

- **Capture + translation** — `dd/02-capture-translation-flow.drawio`: hover-pause → select (drag fix) → resolve timestamp (MutationObserver) → build card → request translation → render → Save → local write → (registered) sync.
- **Replay** — `dd/03-replay-flow.drawio`: same-video → `seekTo` directly; cross-video → full reload via `navigateTo` (YouTube's SPA router ignores synthetic navigation — `cross-video-navigation.md`). State survives because cards are persisted (local/cloud), so reload is acceptable.
- **Sign-in & local→cloud upload** — `dd/04-signin-sync-flow.drawio`.
- **Subscription** — `dd/05-subscription-stripe-flow.drawio`: Upgrade → Payment Link → Stripe → webhook → Node → Supabase status → extension lifts the limit.

---

## 8. Cross-cutting Concerns

**Security**
- Translation API key lives only on the backend; the extension never holds it (SRS Security).
- Supabase JWT / tokens stored in `chrome.storage.local`, owned by the background worker, never exposed to page JS.
- RLS isolates each user's cards at the database.
- All user-generated content (phrase text, video titles) is rendered as **plain text, never HTML**, to prevent XSS into the YouTube page.
- HTTPS for all backend/Supabase traffic. Minimum browser permissions only.
- Privacy disclosure: selected phrase text is sent to a third-party translation service.

**Performance measurement**
- NFR boundaries (card ≤500 ms, same-video replay ≤1 s, translation ≤500 ms cached / ≤2 s fresh) are measured with `performance.mark()` / `performance.measure()` at event boundaries. **Lighthouse is not used** for MVP — it does not meaningfully apply to a `chrome-extension://` surface or to measuring our code on youtube.com (`lighthouse-future.md`).

**Offline / failure handling**
- Backend down → still capture & save with `translation_status = pending`; retry later.
- Supabase down → extension runs fully on the local cache; sync resumes on reconnect, no local loss.
- Subtitles not detected → sidebar shows "Subtitles not detected".

---

## 9. Known Risks & Open Questions

- **Translation language is always chosen by the user** — MVP does no browser/video language detection. On first phrase selection the user picks the translation language from the supported list, once. This deliberately sidesteps the same-language problem in `video-language-detection.md` (e.g. an English viewer on an English video getting an English-to-English translation). Auto-detecting the video's subtitle language remains a target-stage idea.
- **Ads on cross-video replay** (`replay-ad-interruption.md`): clicking a sidebar card from a *different* video may trigger a pre-roll. Same-video replay is smooth. Consider surfacing a small "from another video" hint. We do **not** control YouTube ad behavior.
- **Smooth SPA cross-video navigation is not achievable** from a content script (`isTrusted` gate). Full reload is the accepted MVP behavior.
- **Reka UI shadow-DOM portalling** — confirm the portal-target wiring early; fall back to DD-02's hand-rolled primitives if needed.
- **Node vs Edge Functions** (DD-04) — confirm during review.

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
| `06-data-model.drawio` | ER | `auth.users`, `cards`, `profiles` |
