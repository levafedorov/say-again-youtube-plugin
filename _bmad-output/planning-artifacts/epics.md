---
stepsCompleted: ["step-01", "step-02", "step-03", "step-04"]
inputDocuments:
  - docs/mvp/urs.md
  - docs/mvp/srs.md
  - docs/mvp/dd.md
  - docs/mvp/dd/ui-card.png
  - docs/mvp/dd/ui-sidepanel-with-cards.png
  - docs/mvp/dd/ui.png
  - docs/mvp/dd/02-capture-translation-flow.drawio
  - docs/mvp/dd/03-replay-flow.drawio
  - docs/mvp/dd/04-signin-sync-flow.drawio
  - docs/mvp/dd/05-subscription-stripe-flow.drawio
redesignInputDocuments:
  - docs/mvp/urs.md (updated 2026-07-14 — UN-55…UN-59, redesign user stories)
  - docs/mvp/srs.md (updated 2026-07-14 — §4.1/§4.1a/§4.3/§4.6/§4.10/§4.12/§4.13, AC-49…AC-74)
  - docs/mvp/dd.md (updated 2026-07-14 — DD-14/15/16, §4.10 UX-DR-01…UX-DR-13)
  - docs/mvp/considerations.md (T-50…T-53 redesign deferrals)
  - docs/mvp/dd/MOCKUPS-MAP.md
  - docs/mvp/dd/minimal-design-*.html (11 clickable mockups)
---

# Say Again Youtube Plugin - Epic Breakdown

## Overview

This document provides the complete epic and story breakdown for Say Again Youtube Plugin, decomposing the requirements from the URS, SRS, and Design Document into implementable stories.

## Requirements Inventory

### Functional Requirements

FR1: The system shall detect text selection within YouTube subtitle elements and display a phrase card overlay within 500 ms.
FR2: The phrase card shall expose three actions: Replay, Save, and Dismiss.
FR3: The phrase card shall not obstruct YouTube video controls and shall be dismissible via a single outside click or Esc keypress.
FR4: When hover-to-pause is enabled, the system shall pause video playback within 300 ms of the cursor entering the subtitle area.
FR5: The system shall resume playback when the cursor leaves the subtitle area.
FR6: The system shall seek the YouTube player to the phrase timestamp (±1 second) and resume playback on Replay.
FR7: The system shall store each saved phrase together with its translation, source video, exact timestamp, save date, and translation status.
FR8: The system shall display saved cards in reverse-chronological order.
FR9: The system shall support permanent deletion of individual cards.
FR10: For anonymous and free registered users, the system shall display the remaining card count toward the 100-card limit.
FR11: The system shall block new saves and notify the user when the 100-card limit is reached.
FR12: The sidebar shall display saved phrase cards from all videos, with a "Current video only" toggle that filters by the video currently being watched and updates automatically on SPA navigation.
FR13: Translation shall appear on the phrase card at the moment of selection (before save), rendered in the user's configured native language, fetched via backend proxy and cached.
FR14: The translation shall be stored alongside the phrase when saved, so reopening a card shows it without a second API call.
FR15: If the translation service is unavailable at save time, the card shall be saved immediately with translation_status = pending; the system shall automatically retry and fill in the translation when the service is reachable, using the card's stored translation_lang.
FR16: Cards with translation_status = pending shall display a visual indicator until the translation is filled.
FR17: The extension shall be fully functional without an account, using local browser storage (chrome.storage.local).
FR18: The system shall provide sign-up and sign-in via email + password (with 6-digit OTP email confirmation) and Google OAuth (chrome.identity.launchWebAuthFlow).
FR19: The system shall support password reset via a 6-digit OTP recovery code emailed to the user.
FR20: Upon first sign-in, the system shall upload all local cards to the cloud account, skipping exact duplicates by (platform, video_id, timestamp_seconds, phrase_text). The client-generated id and created_at are preserved.
FR21: After sign-in, the cloud account is the source of truth; cards load from the cloud on sign-in and stay available offline via local cache.
FR22: A signed-in session shall persist across access-token expiry via transparent refresh; the user is signed out only on explicit Sign out or an unrecoverable refresh failure.
FR23: The system shall enforce a 100-card limit for anonymous and free registered users; subscribed users have unlimited storage.
FR24: An Upgrade action shall open a Stripe hosted Payment Link (requires a signed-in account; a signed-out user is routed to sign-in first). The Stripe webhook updates subscription status in Supabase.
FR25: A subscribed user shall be able to open the Stripe Customer Portal from the extension to manage or cancel the subscription; cancellation flows back through the same webhook.
FR26: When a subscription ends, the account reverts to the free tier; existing cards stay viewable and new saves are blocked while over the 100-card limit.
FR27: The settings panel (native language, hover-to-pause) shall be accessible from the YouTube sidebar; changes take effect immediately, persist across reloads, and sync to the cloud for registered users.
FR28: If no native language is configured, the system shall prompt the user on first phrase selection to choose from a searchable supported-language list before showing a translation.

### NonFunctional Requirements

NFR1: Phrase card overlay must appear within 500 ms of text selection.
NFR2: Hover-to-pause must pause the video within 300 ms of cursor entering the subtitle area.
NFR3: Same-video replay must complete (seek + playback begin) within 1 second.
NFR4: Translation must appear within 500 ms for a cached result and within 2 seconds for a fresh request; a loading indicator is shown while in flight.
NFR5: Content script memory footprint must not exceed 50 MB during a typical YouTube session.
NFR6: All sync and translation API calls must be non-blocking; no background network request may freeze the extension UI.
NFR7: The save confirmation must not be shown until the local cache write completes; cloud sync is fire-and-forget and must not block the confirmation.
NFR8: If cloud sync is unavailable the extension must continue to function fully on local storage; sync resumes automatically when connectivity is restored with no local changes lost.
NFR9: When a network-dependent action fails, the extension must surface a non-blocking message and preserve the user's data locally; an error must never block phrase capture or replay.
NFR10: If subtitle elements cannot be detected, the sidebar must display a "Subtitles not detected" message.
NFR11: The extension must handle YouTube DOM changes and SPA navigation without crashing; graceful degradation applies per the VideoPlayerAdapter failure contract.
NFR12: All existing phrase cards must remain accessible after an extension update; schema changes must be handled via ordered idempotent migrations without data loss.
NFR13: Auth tokens must be stored in chrome.storage.local, owned by the background worker, and never accessible to page JavaScript.
NFR14: All cloud data in transit must use HTTPS; the translation API key must never be in client-side code (backend proxy only).
NFR15: All user-generated content (phrase text, video titles) must be rendered as plain text, never as HTML, to prevent XSS.
NFR16: The extension must request only the minimum browser permissions necessary (including identity for Google OAuth).
NFR17: The user must be informed that selected phrase text is sent to a third-party translation service (privacy disclosure).
NFR18: The extension must function correctly on Chrome (MV3, desktop, minimum version 88) and Firefox (desktop, minimum version 109).

### Additional Requirements

- A-01: Use WXT as the extension builder targeting MV3 (Chrome) and Firefox from one codebase, with shadow-root UI helper; Vue 3 + Pinia + TypeScript for the extension package.
- A-02: Use Reka UI (v2.x) as unstyled headless primitives (Switch, language selector, confirmation dialog, first-run modal) for behavior and accessibility only; CSS Modules injected into the shadow root for all styling — no utility framework.
- A-03: No component in the shadow root may use Vue `<Teleport>` or any library portal. Overlays (phrase card, first-run prompt, delete confirmation) must be rendered inline inside the full-viewport shadow host using `position: fixed` with viewport coordinates.
- A-04: Monorepo with pnpm workspaces: packages/extension, packages/backend, packages/shared. Shared TypeScript types for the API contract; if the backend changes and the extension is not updated the compiler catches it.
- A-05: Node.js 24 + Hono backend service is the single API the extension calls. It handles all networked operations: auth, card sync, translation, Stripe webhook, billing-portal session creation.
- A-06: Request validation in the backend uses Zod 4 Mini (`zod/v4-mini`); schemas live in packages/shared and are imported by both packages. Types are derived from schemas — one definition for both runtime validation and static types.
- A-07: Translation via Google Cloud Translation API v2 (Basic) through the `@google-cloud/translate` SDK, called only from the backend TranslationProvider. A `translations` Postgres cache is checked before each vendor call; hits need no revalidation.
- A-08: Vitest is the sole test runner for both packages. Backend API endpoints: ~80% coverage. Pinia stores + pure composables: ~70% coverage. YouTube-DOM-dependent code: manual testing only. Vue components and E2E: skipped.
- A-09: The background service worker uses `chrome.alarms` for periodic wake-ups (~1 min when work is pending, longer heartbeat when idle) to flush the outbox and retry pending translations; MV3 lifecycle means no long-lived in-memory timers.
- A-10: If icons are needed, use per-icon ESM imports (e.g. lucide-vue-next); no icon fonts or barrel imports (bundle size / memory NFR).
- A-11: The capture subsystem derives the phrase timestamp from the **real spoken time** in YouTube's json3 timedtext track: a `world:MAIN` sniffer forwards the player's timedtext response body to the content script, which parses it and matches the selection to its words, then seeks to the spoken start minus a ~0.3 s head-start (no extra permission; falls back to `currentTime − 0.75 s` if the track is unavailable). Drag conflict resolution: block `mousemove` propagation in capture phase and `preventDefault` on `dragstart` inside the caption area; CSS overrides `user-select`/`cursor` on caption selectors.
- A-12: Local storage schema versioning via `schema_version` integer; on startup the background worker runs ordered idempotent migrations (vN → vN+1) before any store reads data.
- A-13: SyncEngine (continuous outbox in chrome.storage.local — coalescing, ordering, idempotency) for steady-state sync; MergeService (one-shot on first sign-in, set reconciliation + non-destructive settings merge) for the initial local→cloud upload.
- A-14: Google OAuth: extension gets the authorize URL from Node (`POST /auth/oauth/google`), runs it through `chrome.identity.launchWebAuthFlow`, and hands the returned tokens to the background worker. The background worker is the sole token owner; tokens never live in the page context.
- A-15: Stripe webhook user resolution: `client_reference_id` for first payment (`checkout.session.completed`); `stripe_customer_id` (stored on first checkout) for subsequent events.
- A-16: Backend error contract: one `{ error: { code, message } }` shape defined in `shared/`; code set: unauthenticated (401), validation_failed (400), limit_reached (403), not_found (404), translation_unavailable (503), service_unavailable (503), internal (500).
- A-17: Session token is a Supabase JWT verified locally on every request using `SUPABASE_JWT_SECRET` (HS256, checking sig + exp/aud) — no round-trip to Supabase Auth per request.
- A-18: The native-language list (Google Translation target languages subset) is defined once in packages/shared, ships in the bundle, and needs no network call. The picker is a searchable autocomplete over this fixed list.

### UX Design Requirements

No separate UX Design document exists for this project. The following UI/UX requirements are derived from the Design Document (dd.md §4.8, §4.9, DD-02, DD-03, DD-07, DD-09) and the visual artifacts in docs/mvp/dd/ (PNG screenshots + drawio flows):

UX-DR1: Phrase card overlay — dark background overlay; phrase text at top; three action buttons: "▶ Play" (dark/gray), "Save" (red/accent), "×" dismiss (right edge). Translation appears below the phrase text with a loading indicator while in flight; a pending indicator replaces it when translation is unavailable. Must not obstruct YouTube video controls. Inline shadow-root rendering (no teleport).
UX-DR2: Sidebar panel — docked in the YouTube right column above recommendations. Header: "SayAgain" label + sidebar-toggle button (▶) on the right. Cards in reverse-chronological order; each card: phrase text (bold, prominent) → source video title (truncated, secondary/gray) → "▶ Play" button (full-width) + "×" delete. Empty state: "Select a subtitle phrase to save it here." Includes "Current video only" toggle and remaining-card counter for free/anonymous users.
UX-DR3: Limit-reached notice — non-blocking, shown in the sidebar when the 100-card limit is hit; includes an Upgrade button that routes through sign-in if the user is not signed in, then opens the Stripe Payment Link in a new tab.
UX-DR4: "Create account / Sign in" nudge — shown in the sidebar for anonymous users; opens the auth page in a new tab.
UX-DR5: **[SUPERSEDED — the toolbar popup was removed in Story 3.6 (see dd.md DD-09).]** The passive account hub it described (signed-in email, subscription status, Sign out, and subscription control — Upgrade when free, "Manage subscription" → Stripe Customer Portal when subscribed) now lives in the **CardsPanel profile menu** (control-bar Cards button), with the auth page as the sole sign-in entry point. Original intent kept for history.
UX-DR6: Auth page (`auth.html`, dedicated extension page in a new tab) — hosts all auth forms: email sign-up / sign-in, "Continue with Google" button, "Forgot password?" flow, code-entry steps for both email confirmation and password recovery (6-digit code + new password for recovery). (The original "no form duplication between sidebar and popup" no longer applies — the popup was removed in Story 3.6; the auth page is the single auth-form surface.)
UX-DR7: Settings panel — accessible from the sidebar; contains native language (searchable autocomplete) and hover-to-pause (toggle Switch); changes take effect immediately. Offline read-only for registered users.
UX-DR8: First-run language prompt — shown on first phrase selection when no native language is set; presents the searchable language list before the phrase card displays a translation. The prompt appears after the card is built (phrase text is known) but before the translation request is sent.
UX-DR9: All errors and status messages (reconnecting, subtitles not detected, pending translation, unrecoverable sign-out prompt) are surfaced non-blocking in the sidebar — never as modal blockers for capture or replay.
UX-DR10: Pending-translation indicator — a visual badge on phrase cards with translation_status = pending; disappears automatically when the translation is filled in.
UX-DR11: Sidebar toggle — the ▶ button in the "SayAgain" header collapses/expands the sidebar panel. The sidebar open/closed state persists across SPA navigation within YouTube.
UX-DR12: Cross-video replay hint — when Replay is triggered for a card from a different video, the UI gives a brief indication that the page will reload (cross-video replay uses window.location.href full reload; a pre-roll ad may appear).

### FR Coverage Map

FR1: Epic 1 — детекция выбора текста в субтитрах → phrase card за 500 мс
FR2: Epic 1 — три действия на карточке: Replay, Save, Dismiss
FR3: Epic 1 — карточка не перекрывает элементы управления; закрывается кликом/Esc
FR4: Epic 1 — hover-to-pause: пауза за 300 мс при наведении на субтитры
FR5: Epic 1 — возобновление воспроизведения при уходе курсора
FR6: Epic 1 — replay: seek к timestamp ±1 с + возобновление
FR7: Epic 1 — сохранение фразы с переводом (placeholder), видео, timestamp, датой, статусом
FR8: Epic 1 — карточки в обратном хронологическом порядке
FR9: Epic 1 — постоянное удаление карточек
FR10: Epic 1 — счётчик оставшихся карточек для анонимных/free пользователей
FR11: Epic 1 — блокировка сохранения + уведомление при достижении лимита
FR12: Epic 1 — sidebar со всеми карточками + фильтр "current video only" (авто-обновление при SPA навигации)
FR13: Epic 2 — перевод на карточке при выборе (до сохранения), через backend proxy, кэш
FR14: Epic 2 — перевод сохраняется с карточкой; повторное открытие без второго API-запроса
FR15: Epic 2 — сохранение с translation_status=pending если сервис недоступен; авто-retry
FR16: Epic 2 — визуальный индикатор на карточках в состоянии pending
FR17: Epic 1 — полная функциональность без аккаунта (local storage)
FR18: Epic 3 — email+OTP signup/signin + Google OAuth
FR19: Epic 3 — сброс пароля через 6-значный OTP-код
FR20: Epic 3 — first-sign-in: выгрузка локальных карточек в облако (dedup, сохранение id + created_at)
FR21: Epic 3 — облако — источник истины после входа; офлайн-кэш в chrome.storage.local
FR22: Epic 3 — прозрачное обновление сессии; выход только при явном Sign out или неустранимой ошибке
FR23: Epic 1 (локальный pre-check) + Epic 4 (server-side 403 enforcement)
FR24: Epic 4 — Upgrade → Stripe Payment Link (нужен вход); webhook обновляет статус подписки
FR25: Epic 4 — Stripe Customer Portal для управления/отмены подписки; webhook обрабатывает результат
FR26: Epic 4 — окончание подписки → free tier; карточки видны, новые сохранения заблокированы
FR27: Epic 1 (hover-to-pause, локально) + Epic 2 (native language picker + settings panel) + Epic 3 (cloud sync via /profile)
FR28: Epic 2 — first-run prompt: выбор языка перевода до первого перевода

---

## Redesign Requirements Inventory (Epics 5–7)

Epics 1–4 (all done) delivered the functional MVP behind the **pre-redesign** UI: a docked right-column sidebar, a dark phrase-card overlay, and a toolbar popup (later removed in Story 3.6). The 2026-07 **minimalist redesign** re-skins those surfaces onto real YouTube and adds the rolling-subtitle feature. The redesign components and the subtitle mechanics were prototyped and validated on two exploratory branches (`redesign-ui-visual`, `spike/rolling-subtitles`) but are **not yet wired into the real content-script app**; Epics 5–7 implement that integration.

The redesign introduces **no new backend or data-model requirements** — DD-14 (slide-in cards panel) and DD-16 (rolling strip) are rendering / entry-point / capture-surface changes only; the cards/profile/translation APIs, the storage schema, sync/merge, auth, and subscription logic are all unchanged from Epics 1–4.

Source of truth: SRS §4.1/§4.1a/§4.3/§4.6/§4.10/§4.12/§4.13 and §6 (AC-49…AC-74), DD-14/DD-15/DD-16 and §4.10 (UX-DR-01…UX-DR-13), URS UN-55…UN-59, and the mockups (`dd/MOCKUPS-MAP.md` + `dd/minimal-design-*.html`).

### Redesign UX Design Requirements (UX-DR-01…UX-DR-13, DD §4.10)

- UX-DR-01: On-top-of-native principle — controls in the player control bar; capture popup inherits subtitle style; cards panel takes no permanent space.
- UX-DR-02: Cards panel = slide-in overlay — over the video (watch player) and over the recommendations (full page); opened from a control-bar Cards button with a count badge (DD-14).
- UX-DR-03: Two shadowing pills — **blue** capture-popup pill acts on the picked fragment; **white** control-bar pill shadows the whole current line. The mockup's voice/microphone button is **omitted** (T-52).
- UX-DR-04: Capture-popup restyle — Play again / Loop / Save + a muted Close; blue tint; ~330 px, wraps up to 3 lines; translation spinner → text.
- UX-DR-05: Instant hover labels under pills — styled label on hover, native `title` kept as a11y baseline. Below the button for mid-player surfaces (capture popup), **above** the button for bottom control-bar surfaces so the label stays within the player clip — **resolved by DD-15 (b), no portal**.
- UX-DR-06: First-capture hint — one-time soft-blue coach pill "Select a phrase to save it"; bobs; gone for good after first save / dismiss; no permanent UI at rest.
- UX-DR-07: Inline choose-language chip — with no language set the popup shows a quiet "Choose language" chip (not a blocking window); saved cards show "Set language to translate"; no dead-end.
- UX-DR-08: Player banner — top-center over-video notice (like YouTube's own): no-subtitles / limit / offline / saved; saved auto-hides ~2 s; no-subtitles is text-only.
- UX-DR-09: Cards-panel footer status — quiet always-on indicator (count / limit / no-subtitles / offline), priority limit → subtitles → offline; quiet Go Pro next to the count in the normal state (hidden at 0 cards).
- UX-DR-10: Settings / auth / upgrade restyle — settings as a centered in-page window over a dimmed background with a language sub-screen; auth and upgrade as standalone full pages.
- UX-DR-11: State color language — amber = attention/blocked, gray = passive info, green = success, blue = action/accent; warm-sand `#ecc79c` karaoke word pill; one shared wording across popup, footer, banner.
- UX-DR-12: Hover-to-pause default **On** — pairs with the first-capture hint so the moving subtitle can actually be selected.
- UX-DR-13: Rolling subtitle strip + karaoke — the plugin's own strip replaces the native line (current sharp, neighbors dimmed, scroll/click history, blue "back to now"), per-word karaoke on ASR / line-level on manual, capture directly from the strip. Anchoring/scroll mechanism and the never-worse-than-native fallback floor governed by DD-16.

### Redesign technical decisions

- DD-14: Cards panel is a slide-in overlay (inline, `position: fixed`, no teleport per DD-03), reserves no permanent layout space, opened from a control-bar Cards button with a count badge. No data-model / storage change.
- DD-15: **RESOLVED (Story 5.5) → option (b), inline, no portal.** The control-bar hover label is rendered **above** the button (`bottom: 100%`) instead of below-and-overflowing the player edge, so it stays within the player clip while DD-03's no-portal rule stays fully intact — no controlled-portal relaxation was needed. Applied to the live control-bar Cards button (`PlayerCardsControl`) and the control-bar pill component (`ControlBarPill`, wired in Epic 7); mid-player surfaces (the capture popup) keep the label **below** the button since they have room. The label is style-self-contained in the shadow host, non-interactive (`pointer-events: none`), and carries no focus / outside-click / cross-boundary aria — nothing that DD-03 guards against. *(The mockup literally drew the label spilling through the player's bottom edge like a portaled tooltip; the shipped inline-above reading is a small visual deviation for the product owner to confirm.)*
- DD-16: Rolling strip — the **layered fallback floor is load-bearing and fixed**: json3 (per-word karaoke) → DOM caption-appearance-time source (line-level strip + line highlight) → native captions (never blank/frozen); the native line is hidden **only while the strip has live data**. *(Shipped: layers 1 + 3; the middle DOM source is deferred (T-55) — the never-worse-than-native floor holds without it, json3 falls straight through to native. It's an enhancement, not a safety layer.)* The exact strip anchoring/scroll mechanism (under the header, scroll with the player, survival across seek / ads / fullscreen-theater-resize / live streams / auto-translated tracks / SPA nav) is **finalized from the subtitle spike outcome**; only the requirements-level behavior + fallback floor are fixed here. The spike outcome: render in our own overlay, hide native captions ONLY while our strip shows, go under the masthead via z-index — do NOT inject into the player DOM.

### Redesign-new / changed acceptance criteria (SRS §6)

- AC-15 (changed): at the 100-card limit the block is shown in three coordinated places — capture popup (Save dimmed + "You've saved 100 cards" + Go Pro), cards-panel footer (amber + Go Pro), and a player banner (amber + Go Pro); Play again and Loop stay active.
- AC-37 (changed host): settings open from the cards-panel header gear as a centered in-page window over a dimmed background.
- AC-48 (changed): first-run "Choose your language" window over the video; Close/Esc must not trap the user.
- AC-63: fresh install → hover-to-pause On by default.
- AC-64: first-capture hint appears once, dismissible, never returns after first save/dismiss, no permanent UI.
- AC-65: capture popup exposes Play again, Loop, Save, Dismiss; Loop repeats until stopped.
- AC-66/AC-67: with no language set the popup shows a "Choose language" chip and can still save; the deferred card shows "Set language to translate" and is filled once a language is chosen.
- AC-68: player banner states (no-subtitles / limit / offline / saved) with the correct colors; saved auto-hides ~2 s; no-subtitles is text-only.
- AC-69: cards panel slides in over the video (and over recommendations on a full page), takes no permanent space, opened/closed from a control-bar Cards button showing the card count.
- AC-70: cards-panel footer status priority limit → no-subtitles → offline.
- AC-71: instant styled hover labels under icon buttons (capture popup pill, control-bar pill, cards-panel header), `title` kept as a11y baseline.
- AC-72: upgrade page single primary CTA reflecting guest / free / Pro state.
- AC-73: rolling strip — current line sharp, neighbors dimmed, karaoke word highlight (line-level on manual), scroll/click history, "back to now" turning accent when scrolled off live; capture directly from the strip.
- AC-74: fallback floor — native line hidden only while the strip has live data; on a missing / non-json3 / absent track the native captions remain/return and the strip is never blank or frozen (never worse than native).

### Redesign deferrals (stay OUT — considerations T-50…T-53)

- T-50: Dashboard (opening cards from the YouTube home feed with no video playing) — OUT.
- T-51: Light/dark theme switching for page-level surfaces — OUT (surfaces over the dark video stay dark).
- T-52: Microphone / speak-aloud practice — OUT (the mockup's voice button is omitted from the pills; karaoke follows the video audio, not the user's voice).
- T-53: Automatic looping / auto-repeat with timing calibration — OUT (Loop and repeat ship as plain buttons only).

### Redesign requirement → epic coverage

- **Branch reconciliation** (single CapturePopup / ControlBarPill, spike scaffolding removed) → Epic 5 (Story 5.1)
- UX-DR-01 → Epic 5 (5.2, 5.3) + Epic 7
- UX-DR-02 / DD-14 / AC-69 → Epic 5 (5.2, 5.3)
- UX-DR-04 / AC-65 (Loop) / UN-58 → Epic 5 (5.4)
- UX-DR-05 / DD-15 / AC-71 → Epic 5 (5.5)
- UX-DR-09 / AC-70 / AC-61 / card states / AC-66-67 card side / AC-37 host → Epic 5 (5.3)
- AC-15 (three-place limit) → Epic 5 (5.3, 5.4) + Epic 6 (6.1)
- UX-DR-08 / AC-68 / UN-57 → Epic 6 (6.1)
- UX-DR-06 / UX-DR-12 / AC-63 / AC-64 / UN-55 → Epic 6 (6.2)
- UX-DR-07 / §4.1a / AC-48 / AC-66 / AC-67 / UN-56 → Epic 6 (6.3)
- UX-DR-10 (settings) / AC-37 / AC-38 / AC-39 → Epic 6 (6.4)
- UX-DR-10 (auth+upgrade) / AC-72 → Epic 6 (6.5)
- UX-DR-03 (white pill) / UX-DR-13 / DD-16 / AC-73 / AC-74 / UN-59 → Epic 7
- UX-DR-11 (state colors / warm-sand) → Epic 6 (6.1) + Epic 7 (7.2)

## Epic List

### Epic 1: Core Capture, Replay & Phrase Management
Users can select subtitle text from YouTube, replay phrases at their original moment, save them to a local collection, and manage that collection — entirely without an account or backend.
**FRs covered:** FR1, FR2, FR3, FR4, FR5, FR6, FR7, FR8, FR9, FR10, FR11, FR12, FR17, FR23 (local pre-check), FR27 (hover-to-pause, local storage)

### Epic 2: Instant Translation
Users see an automatic translation of any captured phrase in their native language the moment the phrase card opens, with offline resilience and automatic retry for cards saved while the service was unavailable.
**FRs covered:** FR13, FR14, FR15, FR16, FR27 (native language setting + full settings panel), FR28

### Epic 3: Account Creation & Cloud Sync
Users can create an account and have their phrase collection synced to the cloud and available across all devices, with transparent session management and graceful offline fallback.
**FRs covered:** FR18, FR19, FR20, FR21, FR22, FR27 (cloud settings sync via /profile)

### Epic 4: Subscription & Card Limit Upgrade
Users can upgrade to a paid subscription to remove the 100-card limit and manage or cancel their subscription independently without contacting support.
**FRs covered:** FR23 (server-side enforcement), FR24, FR25, FR26

### Epic 5: Redesign Mount — Control Bar, Cards Panel & Capture Popup
The everyday capture-and-manage loop (built in Epics 1–4) now wears the minimalist redesign on real YouTube: the two exploratory branches are reconciled into one clean content-script mount and a single component set, the controls live in the player control bar, the saved-cards surface becomes a slide-in panel that takes no permanent space, and the capture popup is the restyled blue pill (with Loop) wired to the real translate/save pipeline.
**Requirements covered:** branch reconciliation; UX-DR-01, UX-DR-02, UX-DR-04, UX-DR-05, UX-DR-09; DD-14, DD-15 (open); AC-15 (popup+footer), AC-37 (host), AC-58, AC-61, AC-65, AC-66/67 (card side), AC-69, AC-70, AC-71; UN-58.

### Epic 6: Player Notices, Onboarding & Configuration Surfaces
The over-video informational and onboarding surfaces plus the restyled standalone pages: player notice banners in the shared color language, the one-time first-capture hint (with hover-to-pause now On by default), the first-run language window and inline choose-language recovery, the settings window with its language sub-screen, and the restyled auth and upgrade full pages.
**Requirements covered:** UX-DR-06, UX-DR-07, UX-DR-08, UX-DR-10, UX-DR-11 (banner), UX-DR-12; SRS §4.1a, §4.10, §4.12; AC-15 (banner), AC-48, AC-63, AC-64, AC-66, AC-67, AC-68, AC-72; DD-09 (surfaces); UN-55, UN-56, UN-57.

### Epic 7: Rolling Subtitles, Karaoke & Capture-from-Strip
The plugin's own rolling subtitle strip replaces the native caption line — current line sharp, neighbors dimmed, per-word karaoke following the audio, scroll-back history with a "back to now" control, and capture directly from the strip — all on the mandatory 3-layer fallback floor that is never worse than native, rendered in our own overlay under the masthead without injecting into the player DOM.
**Requirements covered:** UX-DR-03 (white pill), UX-DR-11 (warm-sand), UX-DR-13; DD-16; SRS §4.13; AC-01 (strip), AC-73, AC-74; UN-59.

---

## Epic 1: Core Capture, Replay & Phrase Management

Users can select subtitle text from YouTube, replay phrases at their original moment, save them to a local collection, and manage that collection — entirely without an account or backend.

### Story 1.1: Project Foundation & Extension Skeleton

As a developer,
I want the pnpm monorepo set up with WXT + Vue 3 + Pinia + TypeScript for the extension and an empty Hono skeleton for the backend,
So that the team has a build-verified, shadow-root-mounted foundation on YouTube from which to implement all features.

**Acceptance Criteria:**

**Given** the repository is cloned,
**When** `pnpm install` is run,
**Then** all packages install without errors and the workspace resolves packages/extension, packages/backend, and packages/shared correctly.

**Given** the extension package is built (`pnpm --filter extension build`),
**When** the artifact is loaded in Chrome (MV3) and Firefox,
**Then** the extension loads without errors and the shadow-root UI host is mounted on `youtube.com/watch*` pages.

**Given** the shadow-root UI host is mounted,
**When** the YouTube page DOM is inspected,
**Then** no extension styles leak into the YouTube page's global styles.

**Given** the extension injects a content script,
**When** the user navigates between YouTube videos via SPA navigation,
**Then** the content script detects the URL change and re-initializes correctly without requiring a full page reload.

**Given** the backend package skeleton exists,
**When** `pnpm --filter backend dev` is run,
**Then** the Hono app starts without errors (no routes needed at this stage).

**Given** any icon is used in the extension,
**When** the bundle is built,
**Then** only explicitly imported icons are included (per-icon ESM imports; no barrel imports or icon fonts).

---

### Story 1.2: Subtitle Detection & Phrase Card

As a language learner,
I want to select text from YouTube subtitle elements and see a phrase card overlay appear with my selected phrase and Replay, Save, and Dismiss actions,
So that I can take action on a phrase without disrupting video playback.

**Acceptance Criteria:**

**Given** a YouTube video is playing with subtitles enabled,
**When** I select text within a subtitle element,
**Then** a phrase card overlay appears within 500 ms containing the selected text rendered as plain text.

**Given** the phrase card is visible,
**Then** it shows three actions: "▶ Play" (dark/gray), "Save" (red/accent), and "×" dismiss; it does not obstruct the YouTube video controls.

**Given** the phrase card is visible,
**When** I click anywhere outside the card or press Esc,
**Then** the card is dismissed without saving anything and the video continues.

**Given** YouTube's native drag behavior on subtitle elements,
**When** I try to select subtitle text,
**Then** `mousemove` propagation is blocked in capture phase while the mouse button is held inside the caption area, `dragstart` is prevented inside the caption area, and CSS overrides `user-select` and `cursor` on caption segments — so text selection works reliably.

**Given** a new caption line appears in the YouTube subtitle DOM,
**When** the MutationObserver fires,
**Then** `video.currentTime` is recorded in a WeakMap keyed by that caption element.

**Given** the user selects text from a subtitle line,
**When** the phrase card is built,
**Then** the timestamp is the recorded appearance time of the caption line containing the first selected word, minus a head-start offset of approximately 0.5–1 second; if no recorded time exists, the fallback is `currentTime − offset`.

**Given** subtitles are not available or not enabled on the current video,
**When** the content script initializes,
**Then** no phrase card ever triggers and the sidebar shows "Subtitles not detected."

**Given** a YouTube DOM change occurs (layout update or caption container absent),
**When** the VideoPlayerAdapter probes for the subtitle container,
**Then** it returns `null` rather than throwing, and the extension enters graceful degradation mode for capture only — the sidebar and saved cards remain functional.

---

### Story 1.3: Replay from Phrase Card

As a language learner,
I want to press "▶ Play" on the phrase card so the video jumps back to the exact moment the phrase was spoken and plays it again,
So that I can hear the phrase in its natural spoken context.

**Acceptance Criteria:**

**Given** the phrase card is showing for a phrase from the current video,
**When** I press "▶ Play",
**Then** the video seeks to the phrase timestamp (within ±1 second) and resumes playback; the total time from button press to playback beginning is within 1 second.

**Given** Replay is triggered,
**When** the seek completes,
**Then** the video plays from the seeked position without re-downloading or buffering independently of YouTube's player.

**Given** the VideoPlayerAdapter cannot locate the YouTube player element,
**When** Replay is pressed,
**Then** the extension shows a brief non-blocking error message and does not crash or produce an uncaught error.

---

### Story 1.4: Save Phrase to Local Storage

As a language learner,
I want to press Save on the phrase card so the phrase is stored in local browser storage with its source video, exact timestamp, and save date,
So that my phrase collection persists across page reloads and browser restarts.

**Acceptance Criteria:**

**Given** the phrase card is showing,
**When** I press Save,
**Then** the phrase is written to `chrome.storage.local`; the save confirmation is shown only after the write completes successfully, never before.

**Given** a phrase is saved,
**Then** the stored record contains: `id` (client-generated UUID), `phrase_text` (plain text), `platform` (`youtube`), `video_id`, `video_title`, `video_url`, `timestamp_seconds`, `created_at` (client-set save time), `translation` (null), `translation_status` (`pending`), `translation_lang` (null).

**Given** `chrome.storage.local` contains any data,
**Then** the payload carries a `schema_version` integer; on extension startup the background worker compares it to the current build version and runs any pending ordered idempotent migration steps (vN → vN+1) before the Pinia stores read any data.

**Given** the browser is restarted or YouTube is reloaded,
**When** the extension initializes,
**Then** all previously saved phrases are loaded from `chrome.storage.local` into the Phrases Pinia store with no data loss.

**Given** phrase text or video title is displayed anywhere in the UI,
**Then** it is rendered as plain text only, never injected as HTML, preventing XSS into the YouTube page.

---

### Story 1.5: Sidebar — Phrase List & Interactions

As a language learner,
I want to open a sidebar panel while watching YouTube to see my saved phrases in reverse-chronological order, replay any of them, delete ones I no longer want, and filter to the current video,
So that I can manage my collection without leaving YouTube.

**Acceptance Criteria:**

**Given** the extension is loaded on a YouTube watch page,
**When** I click the "▶" toggle button in the "SayAgain" header,
**Then** the sidebar panel opens or closes; the open/closed state is persisted in `chrome.storage.local` and restored on the next page load or SPA navigation.

**Given** no phrases are saved,
**When** the sidebar is open,
**Then** it shows the empty state message: "Select a subtitle phrase to save it here."

**Given** phrases are saved,
**When** the sidebar is open,
**Then** cards appear in reverse-chronological order (most recent first); each card shows: phrase text (bold, plain text), source video title (truncated, secondary style), a "▶ Play" button, and a "×" delete button.

**Given** the sidebar is open,
**When** I press "▶ Play" on a card captured from the current video,
**Then** the video seeks to the phrase timestamp (within ±1 second) and resumes playback within 1 second.

**Given** the sidebar is open,
**When** I press "▶ Play" on a card from a different video,
**Then** the UI gives a brief indication that the page will reload, then navigates to that video at the correct timestamp via `window.location.href` (full page reload).

**Given** the sidebar is open,
**When** I press "×" on a card,
**Then** the card is permanently deleted from `chrome.storage.local` and immediately removed from the list.

**Given** the "Current video only" toggle is ON,
**When** the sidebar is open,
**Then** only cards captured from the currently playing video are shown.

**Given** "Current video only" is ON and the user navigates to a different YouTube video via SPA navigation,
**When** the URL changes,
**Then** the sidebar list automatically updates to show only cards for the new video, without a page reload.

---

### Story 1.6: Hover-to-Pause & Settings Panel

As a language learner,
I want to toggle hover-to-pause on or off from a settings panel accessible in the sidebar,
So that I can control whether hovering over subtitles automatically pauses the video.

**Acceptance Criteria:**

**Given** the sidebar is open,
**When** I open the settings panel,
**Then** it is accessible without leaving YouTube and shows a hover-to-pause toggle (Reka UI Switch); the default value is OFF.

**Given** hover-to-pause is OFF,
**When** the cursor enters the subtitle area,
**Then** the video continues playing without pausing.

**Given** hover-to-pause is ON,
**When** the cursor enters the subtitle area,
**Then** the video pauses within 300 ms.

**Given** hover-to-pause is ON and the video is paused by hover,
**When** the cursor leaves the subtitle area,
**Then** the video resumes from exactly the paused position.

**Given** I toggle hover-to-pause in settings,
**When** the toggle changes state,
**Then** the new behavior takes effect immediately without a page reload.

**Given** hover-to-pause is toggled,
**Then** the setting is written to `chrome.storage.local` and restored correctly after page reloads and browser restarts.

---

### Story 1.7: Card Limit Enforcement & Remaining Count Display

As a language learner,
I want to see how many phrase cards I have left before reaching the 100-card limit and be clearly notified when I reach it,
So that I understand my collection capacity and am not surprised when saving is blocked.

**Acceptance Criteria:**

**Given** fewer than 100 cards are saved,
**When** the sidebar is open,
**Then** it displays the count of remaining cards toward the 100-card limit.

**Given** a card is saved or deleted,
**When** the action completes,
**Then** the remaining count in the sidebar updates immediately.

**Given** exactly 100 cards are saved,
**When** I press Save on the phrase card,
**Then** a client-side pre-check runs before any write attempt, the save is blocked, and a limit-reached notice is shown; no card is written to storage.

**Given** the 100-card limit is reached,
**Then** all existing cards remain fully accessible: they can be viewed, replayed, and deleted.

**Given** 100 cards are saved and I delete one,
**When** the deletion completes,
**Then** the count drops to 99 and the next Save attempt is permitted.

---

## Epic 2: Instant Translation

Users see an automatic translation of any captured phrase in their native language the moment the phrase card opens, with offline resilience and automatic retry for cards saved while the service was unavailable.

### Story 2.1: Backend Service Foundation & `/translate` Endpoint

As a language learner,
I want a translation of my selected phrase to be available from the extension,
So that I can understand the phrase's meaning without leaving the video.

**Acceptance Criteria:**

**Given** all required environment variables are set (`SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`, `GCP_PROJECT_ID`),
**When** the backend starts,
**Then** the Hono service starts successfully and `POST /translate` is reachable.

**Given** a required environment variable is missing,
**When** the backend starts,
**Then** the process exits immediately with a clear error message naming the missing variable.

**Given** a valid request body `{ text, targetLang }` where `targetLang` is in the shared supported-language list and no cache entry exists,
**When** `POST /translate` is called,
**Then** the backend calls Google Cloud Translation v2, stores the result in the `translations` Postgres table keyed by `(target_lang, sha256(text))`, and returns `{ translation }` within 2 seconds.

**Given** a valid request with a `(text, targetLang)` pair already present in the `translations` cache,
**When** `POST /translate` is called,
**Then** the cached result is returned without calling Google's API, within 500 ms.

**Given** `text` exceeds the Zod-capped maximum length, or `targetLang` is not in the shared supported-language list,
**When** `POST /translate` is called,
**Then** the backend returns `{ error: { code: "validation_failed", message: "..." } }` with HTTP 400.

**Given** the Google Cloud Translation API is unavailable (timeout, 5xx, or rate limit),
**When** `POST /translate` is called,
**Then** the backend returns `{ error: { code: "translation_unavailable", message: "..." } }` with HTTP 503; the result is not cached and the backend does not retry the vendor itself.

**Given** any request body fails Zod validation,
**Then** the response always uses the shared error shape `{ error: { code, message } }` — no internal error details are leaked to the client.

**Given** the shared/ package is imported by both the extension and the backend,
**When** TypeScript compilation runs for both packages,
**Then** both compile without errors; the supported-language list and error code set are defined once in shared/ and reused by both sides.

---

### Story 2.2: Translation on Phrase Card

As a language learner,
I want to see an automatic translation of any selected phrase on the phrase card as soon as it opens,
So that I understand the phrase's meaning before deciding whether to save it.

**Acceptance Criteria:**

**Given** the phrase card opens after subtitle text selection and a native language is configured,
**When** the card renders,
**Then** a loading indicator is shown immediately while the translation request is in flight; the request is sent from the content script via the background worker to `POST /translate`.

**Given** `POST /translate` returns successfully,
**When** the response arrives,
**Then** the translation appears on the phrase card within 2 seconds of selection (within 500 ms when the result was cached); the loading indicator is replaced by the translation text.

**Given** I press Save on the phrase card after the translation has loaded,
**When** the card is written to `chrome.storage.local`,
**Then** the stored record has `translation` = the fetched text, `translation_status` = `"done"`, `translation_lang` = the configured native language at save time.

**Given** I press Save while the translation is still in flight,
**When** the card is written to `chrome.storage.local`,
**Then** the stored record has `translation` = null, `translation_status` = `"pending"`, `translation_lang` = the configured native language at save time; the in-flight request is not awaited before confirming the save.

**Given** a saved card is opened or visible in the sidebar,
**When** the sidebar renders that card,
**Then** the stored translation is shown without making another API call.

**Given** any translation or sync network call is in flight,
**Then** it is non-blocking and never freezes the extension UI or delays phrase capture.

---

### Story 2.3: Pending Translation & Auto-Retry

As a language learner,
I want my phrases to be saved immediately even if translation is temporarily unavailable, and have the translation filled in automatically once the service is reachable again,
So that a service outage never blocks my capture workflow.

**Acceptance Criteria:**

**Given** `POST /translate` returns `translation_unavailable` (503),
**When** I press Save on the phrase card,
**Then** the card is saved immediately to `chrome.storage.local` with `translation_status` = `"pending"` and `translation_lang` = the native language configured at save time; the save is confirmed without waiting for translation.

**Given** one or more cards have `translation_status` = `"pending"`,
**When** the background worker wakes up via `chrome.alarms`,
**Then** it retries `POST /translate` for each pending card using that card's stored `translation_lang` — not the current native language setting.

**Given** a retry for a pending card succeeds,
**When** the translation is received,
**Then** the card in `chrome.storage.local` is updated (`translation` = result, `translation_status` = `"done"`) and the pending indicator for that card disappears from the sidebar in real time.

**Given** retries keep failing due to a persistent outage,
**Then** the background worker applies exponential backoff with a capped number of attempts; the endpoint is not hammered during prolonged unavailability.

**Given** the MV3 browser terminates the background service worker while retries are queued,
**When** the worker is revived by the next `chrome.alarms` wake-up,
**Then** it rebuilds the retry work queue from `chrome.storage.local` (all `pending` cards) — no pending work is lost due to worker termination.

**Given** cards with `translation_status` = `"pending"` are visible in the sidebar,
**Then** each shows a distinct visual pending indicator.
**And** when a translation is filled in automatically, the indicator disappears without a page reload or manual refresh.

---

### Story 2.4: Native Language Settings & First-Run Prompt

As a language learner,
I want to set my native language once in settings and be prompted to choose it on my very first phrase selection if I haven't set it yet,
So that all translations appear in the language I understand without any manual configuration each time.

**Acceptance Criteria:**

**Given** the settings panel is open,
**When** I view the native language field,
**Then** it shows a searchable autocomplete input; I can type to filter the fixed supported-language list sourced from shared/; only languages the backend can translate to are offered.

**Given** I select a native language in settings,
**When** the selection is confirmed,
**Then** it is saved to `chrome.storage.local` immediately and all subsequent translation requests use this language.

**Given** no native language is configured and I select subtitle text,
**When** the phrase card would normally trigger a translation request,
**Then** the first-run language prompt appears instead — the phrase text is captured and the card is built, but the translation request is not sent yet.

**Given** the first-run prompt is showing,
**When** I select a language and confirm,
**Then** the language is saved to settings, the translation request is sent with the selected language, and the phrase card displays the translation normally.

**Given** the native language list is shown in settings or the first-run prompt,
**Then** no network request is made to retrieve it — it is bundled from shared/ and available offline and at first run.

**Given** I change the native language in settings after saving cards,
**When** I capture a new phrase,
**Then** the new phrase card shows a translation in the updated language.
**And** already-saved cards keep the translation captured at their save time and are not re-translated; the sidebar may show translations in different languages across cards.

---

### Story 2.5: Keyboard Event Isolation for Picker Inputs

As a language learner,
I want typing in the native language picker to not trigger YouTube keyboard shortcuts,
So that searching for a language (e.g. "c" for Chinese) doesn't accidentally toggle captions or pause the video.

**Acceptance Criteria:**

**Given** the native language picker (in settings or the first-run prompt) is open and focused,
**When** I type any character into the search input,
**Then** YouTube's global keyboard shortcuts (c = captions, k = play/pause, f = fullscreen, etc.) are not triggered — only the picker reacts to the keypress.

**Given** the picker is open,
**When** I press arrow keys (↑↓) or Enter to navigate the list,
**Then** Reka's keyboard navigation works normally and YouTube receives no keydown event.

**Given** the picker is open,
**When** I press Escape,
**Then** the picker closes (or the prompt dismisses per existing AC 7) and YouTube does not receive the Escape keydown.

**Given** any other SayAgain text input is focused (future stories),
**Then** the same isolation applies — no SayAgain input should leak keypresses to the YouTube page.

---

### Story 2.6: Hover-to-Pause Active When Any SayAgain Overlay Is Open

As a language learner,
I want the video to stay paused while I interact with the native language picker or first-run prompt,
So that the video doesn't play under my hands while I'm typing or choosing a language.

**Acceptance Criteria:**

**Given** hover-to-pause is enabled and the first-run language prompt is open,
**When** my cursor moves off the subtitle area to interact with the prompt,
**Then** the video remains paused — hover-to-pause does not release just because the cursor left the subtitle element.

**Given** hover-to-pause is enabled and the native language picker (in settings) is open,
**When** my cursor is anywhere in the picker or settings panel,
**Then** the video is paused for the duration the picker is open and resumes only when the picker closes and the cursor leaves the subtitle area.

**Given** hover-to-pause is enabled and I close the picker/prompt without ever hovering back onto a subtitle,
**Then** the video resumes normally — hover-to-pause does not get stuck in a paused state.

**Given** hover-to-pause is disabled,
**Then** opening the picker or prompt has no effect on playback — no regression.

---

## Epic 3: Account Creation & Cloud Sync

Users can create an account and have their phrase collection synced to the cloud and available across all devices, with transparent session management and graceful offline fallback.

### Story 3.1: Auth Infrastructure & Email Sign-Up / Sign-In

As a language learner,
I want to create an account with my email and password and sign in to it,
So that my phrase collection can be stored in the cloud and survive browser changes.

**Acceptance Criteria:**

**Given** the auth page is open,
**When** I fill in email + password and submit sign-up,
**Then** `POST /auth/signup` is called, Supabase sends a confirmation email with a 6-digit OTP code, and the auth page transitions to the code-entry step.

**Given** the code-entry step is shown,
**When** I enter the correct 6-digit code and confirm,
**Then** `POST /auth/confirm-email` calls `verifyOtp(type=signup)` on Supabase, the account is activated, a session is created, and the auth page hands the session tokens to the background worker via `chrome.runtime` messaging.

**Given** an account that has not yet confirmed its email,
**When** `POST /auth/signin` is called with its credentials,
**Then** the backend returns `401 unauthenticated` — the unconfirmed account cannot sign in.

**Given** a confirmed account,
**When** I sign in via `POST /auth/signin`,
**Then** session tokens are stored in `chrome.storage.local` by the background worker only; no token is stored in any page-accessible JavaScript context.

**Given** a signed-in session,
**When** any API call is made to the backend,
**Then** the JWT is verified locally using `SUPABASE_JWT_SECRET` (HS256, checking signature, `exp`, and `aud` claims) — no round-trip to Supabase Auth is made per request.

**Given** a new email/password account is first provisioned,
**When** sign-up completes,
**Then** a `profiles` row is created for that user with `subscription_status = "free"`.

**Given** the auth page or popup,
**When** I sign out,
**Then** `POST /auth/signout` is called and the session is ended server-side.

---

### Story 3.2: Google OAuth Sign-In

As a language learner,
I want to sign in with my Google account,
So that I don't have to create and remember another password.

**Acceptance Criteria:**

**Given** the auth page is open,
**When** I click "Continue with Google",
**Then** the extension calls `POST /auth/oauth/google` to obtain the Supabase authorize URL, then runs it through `chrome.identity.launchWebAuthFlow` with the extension's `chromiumapp.org` redirect URL.

**Given** the OAuth flow completes successfully,
**When** Supabase returns session tokens in the redirect fragment,
**Then** the auth page extracts the tokens and hands them to the background worker via `chrome.runtime` messaging — the same path as email sign-in; the background worker stores them in `chrome.storage.local`.

**Given** Google sign-in succeeds,
**Then** no email confirmation step is required (Google accounts arrive pre-verified).

**Given** a first-time Google sign-in creating a new account,
**When** the session is established,
**Then** a `profiles` row is created for that user with `subscription_status = "free"`.

**Given** the extension runs in both Chrome and Firefox,
**When** `launchWebAuthFlow` completes the redirect to the `chromiumapp.org` URL,
**Then** the OAuth flow succeeds in both browsers and the session is established correctly.

---

### Story 3.3: Password Reset

As a language learner,
I want to reset my password if I forget it,
So that I can regain access to my account and phrase collection without losing them.

**Acceptance Criteria:**

**Given** the auth page sign-in form,
**When** I click "Forgot password?",
**Then** an email entry field is shown.

**Given** I submit my email address,
**When** `POST /auth/password-reset` is called,
**Then** Supabase sends a recovery email containing a 6-digit code (using the `{{ .Token }}` email template — a code, not a redirect link).

**Given** I receive the recovery code,
**When** I enter it along with a new password on the auth page and submit,
**Then** `POST /auth/password-update` calls `verifyOtp(type=recovery)` to obtain a recovery session, then `updateUser` to set the new password.

**Given** the new password is set,
**When** I sign in with email + new password,
**Then** sign-in succeeds.

**Given** an incorrect or expired recovery code is submitted,
**When** `POST /auth/password-update` is called,
**Then** the backend returns `401 unauthenticated` and the auth page shows an appropriate error message.

---

### Story 3.4: Cloud Card Storage & Cards API

As a language learner,
I want my saved phrases to be stored in the cloud so they are available on any device and never lost if I change browsers,
So that my collection is truly persistent and cross-device.

**Acceptance Criteria:**

**Given** Supabase is provisioned,
**Then** the `videos`, `cards`, and `profiles` tables exist with the schema from DD §6, including the unique constraint `(user_id, platform, video_id, timestamp_seconds, phrase_text)` on `cards`.

**Given** a signed-in user saves a phrase and the extension is online,
**When** the SyncEngine flushes the outbox,
**Then** `POST /cards` is called; the backend upserts the `videos` row by `(platform, video_id)` then inserts the card; retrying the same request with the same card ID does not create a duplicate.

**Given** a signed-in user deletes a phrase and the extension is online,
**When** the outbox is flushed,
**Then** `DELETE /cards/:id` is called; deleting a card that no longer exists on the server is treated as success (idempotent).

**Given** a save and a delete of the same card ID are both pending in the outbox while offline,
**When** the outbox coalesces them,
**Then** neither operation is sent to the backend.

**Given** the outbox contains pending writes and a hydration is also due,
**When** the SyncEngine processes them,
**Then** queued writes are sent to the backend before the local cache is re-hydrated, so a card deleted offline cannot reappear via hydration.

**Given** the backend or network is unavailable,
**When** the extension is used,
**Then** writes are queued in the outbox in `chrome.storage.local` and the UI continues on the local cache; when connectivity is restored, the outbox is flushed automatically.

**Given** a signed-in user opens the extension,
**When** the extension loads,
**Then** `GET /cards` hydrates the local cache from the cloud and the sidebar reflects the cloud state.

**Given** any query to the cards or profile API,
**Then** the backend scopes every query to the authenticated caller's `user_id`; no cross-user data is ever returned.

---

### Story 3.5: First Sign-In Local→Cloud Upload

As a language learner,
I want my locally saved phrases to be uploaded to my new account the first time I sign in,
So that I don't lose the phrases I saved before creating an account.

**Acceptance Criteria:**

**Given** I sign in for the first time (after OTP confirmation for email/password, or immediately after Google OAuth),
**When** the background worker receives the session tokens,
**Then** MergeService runs once: it reads all local cards from `chrome.storage.local` and calls `POST /cards/bulk` with the full local collection (capped at the 100-card free limit).

**Given** `POST /cards/bulk` is called,
**When** the backend processes the upload,
**Then** cards that do not already exist in the cloud by `(user_id, platform, video_id, timestamp_seconds, phrase_text)` are inserted; exact duplicates are skipped silently.

**Given** a card is uploaded via bulk,
**When** the backend stores it,
**Then** the client-supplied `id` (UUID) and `created_at` (original save time) are preserved as-is — not regenerated by the server — so the card retains its identity and reverse-chronological order.

**Given** MergeService completes and hydration runs,
**When** the sidebar renders,
**Then** the merged collection contains no duplicate cards.

**Given** local settings (`native_language`, `hover_to_pause`) are present at sign-in,
**When** MergeService calls `PATCH /profile` for settings merge,
**Then** only profile fields that are currently unset (null) in the cloud are filled from local values; any setting already set in the cloud is left unchanged.

**Given** MergeService has already run once for this account,
**When** the user signs out and signs back in,
**Then** MergeService does not run again for subsequent sign-ins.

---

### Story 3.6: Sidebar Auth Entry Point & Session Management

As a language learner,
I want to see my account status in the sidebar and stay signed in seamlessly across token expiry,
So that I don't have to re-enter my credentials while my session is valid.

**Design notes:**
- The extension popup entrypoint is removed entirely. The sidebar header becomes the sole auth entry point.
- Sidebar header has three states based on session + subscription:
  1. **Not signed in** — text link "Sign in / Sign up" opens `auth.html` in a new tab.
  2. **Signed in, free** — profile icon; dropdown: "Sign out", "Go Pro" (stub, Epic 4).
  3. **Subscribed (pro)** — distinct icon; dropdown: "Sign out".
- Sidebar reads session via `auth/get-session` message to the background worker (pull model: on open, after sign-out, after `session-established`). The sidebar never reads `chrome.storage.local` directly (NFR13).

**Acceptance Criteria:**

**Given** I open the sidebar while not signed in,
**Then** the header shows a "Sign in / Sign up" text link; clicking it opens `auth.html` in a new tab.

**Given** I open the sidebar while signed in on a free account,
**Then** the header shows a profile icon; clicking it opens a dropdown with "Sign out" and a disabled "Go Pro" button (Epic 4).

**Given** I open the sidebar while signed in on a pro account,
**Then** the header shows a distinct pro icon; clicking it opens a dropdown with "Sign out" only.

**Given** I click "Sign out" in the dropdown,
**When** sign-out completes,
**Then** `POST /auth/signout` is called, the local card cache is cleared from `chrome.storage.local`, the sidebar empties, and the header reverts to "Sign in / Sign up".

**Given** a signed-in session and an API call returns `401`,
**When** the background worker handles it,
**Then** it calls `POST /auth/refresh` through Node, gets a new access token, and retries the original request exactly once.

**Given** multiple concurrent API calls all return `401` simultaneously,
**When** the background worker handles them,
**Then** exactly one refresh request is sent; all other calls wait for that refresh to complete before retrying — multiple parallel refresh requests are never made.

**Given** a retried request returns `401` again after a successful token refresh,
**Then** the token is not refreshed a second time; this is treated as a definitive auth failure and triggers sign-out: cache cleared, sidebar empties, a non-blocking sign-in prompt appears.

**Given** `POST /auth/refresh` fails because the network is down or the backend is unreachable,
**Then** the extension does NOT sign the user out; it continues on the local cache and retries the refresh when connectivity is restored.

**Given** the refresh token is definitively rejected (revoked or expired),
**When** the unrecoverable failure is detected,
**Then** the extension signs the user out exactly as an explicit Sign out does: local cache cleared, sidebar empties, non-blocking sign-in prompt shown.

---

### Story 3.7: Cloud Settings Sync

As a language learner,
I want my native language and hover-to-pause settings to be synced to the cloud so they apply on every device I sign in from,
So that I don't have to reconfigure the extension each time I switch devices.

**Acceptance Criteria:**

**Given** a user signs in,
**When** the extension calls `GET /profile`,
**Then** the Settings Pinia store is populated with `native_language` and `hover_to_pause`, and the Auth store is populated with `subscription_status` and the derived card limit.

**Given** the last successful `GET /profile` response,
**When** the extension is offline or the backend is unavailable,
**Then** settings and subscription status remain readable from the value cached in `chrome.storage.local`; the extension does not show unknown or blank state.

**Given** I change `native_language` or `hover_to_pause` while signed in and online,
**When** the change is applied locally,
**Then** `PATCH /profile` is called immediately and the cloud profile is updated.

**Given** I try to change a setting while offline (registered user),
**Then** the settings controls are read-only and the UI indicates that editing is unavailable while offline.

**Given** the `profiles` table,
**Then** `subscription_status` is never written by `PATCH /profile` from the client; it is updated only by the Stripe webhook (Story 4.1).

**Given** `GET /profile` or `PATCH /profile` is called,
**Then** the backend scopes the operation to the authenticated caller's `user_id`; no other user's profile is accessible.

---

## Epic 4: Subscription & Card Limit Upgrade

Users can upgrade to a paid subscription to remove the 100-card limit and manage or cancel their subscription independently without contacting support.

### Story 4.1: Stripe Webhook & Subscription Status

As a language learner,
I want my subscription status to be updated automatically after I complete payment,
So that my card limit is lifted without any manual action on my part.

**Acceptance Criteria:**

**Given** `POST /webhooks/stripe` is called with an invalid Stripe signature,
**Then** the backend returns HTTP 400 and takes no action.

**Given** `POST /webhooks/stripe` receives a valid `checkout.session.completed` event,
**When** the handler runs,
**Then** the user is resolved via `session.client_reference_id`, their `profiles` row is updated to `subscription_status = "active"`, and `session.customer` is stored as `stripe_customer_id` on that row.

**Given** `POST /webhooks/stripe` receives a valid `customer.subscription.updated` or `customer.subscription.deleted` event,
**When** the handler runs,
**Then** the user is resolved via `stripe_customer_id` looked up from `profiles`, and the status mapping is applied: `active` / `trialing` → `"active"`; `past_due` / `unpaid` → `"active"` (access is not cut during Stripe dunning retries); `canceled` / `incomplete_expired` → `"canceled"`; `incomplete` → no-op.

**Given** the same Stripe event is delivered more than once,
**When** the webhook handler processes it again,
**Then** the result is identical to the first processing — the `profiles` update is an upsert and is idempotent.

**Given** a transient backend failure occurs while processing a webhook,
**When** the handler returns,
**Then** it returns HTTP 5xx so Stripe schedules a redelivery.

**Given** the webhook receives an unhandled Stripe event type,
**When** the handler processes it,
**Then** it returns HTTP 200 to acknowledge receipt without taking any action.

---

### Story 4.2: Upgrade Flow

As a language learner,
I want to be able to upgrade to a paid subscription from the sidebar so I can save unlimited phrases,
So that the card limit doesn't block my learning habit.

**Acceptance Criteria:**

**Given** the sidebar is open and the user is anonymous or on the free tier with fewer than 100 cards,
**Then** the remaining card count toward the 100-card limit and an Upgrade button are both visible in the sidebar.

**Given** the sidebar is open and the user has reached the 100-card limit,
**Then** a limit-reached notice is shown with an Upgrade button; the Save action on the phrase card is blocked.

**Given** the sidebar shows the Upgrade button and the user is signed in,
**When** I click Upgrade,
**Then** a new tab opens with the Stripe Payment Link URL appended with `?client_reference_id=<user_id>`.

**Given** the sidebar shows the Upgrade button and the user is NOT signed in,
**When** I click Upgrade,
**Then** the auth page opens in a new tab; after successful sign-in the Payment Link with the correct `client_reference_id` opens in a new tab.

**Given** a signed-in free user at the 100-card limit calls `POST /cards`,
**When** the backend processes the request,
**Then** it returns `{ error: { code: "limit_reached" } }` with HTTP 403 — the server-side backstop independent of the client pre-check.

**Given** the client receives a `limit_reached` (403) response,
**When** the extension handles it,
**Then** the limit-reached notice and Upgrade button are shown in the sidebar; no card is saved.

**Given** the Stripe webhook has updated `subscription_status` to `"active"` and the extension calls `GET /profile`,
**When** the Auth store is refreshed,
**Then** the active subscription is reflected, the card limit is removed, and the Upgrade button and limit-reached notice disappear from the sidebar.

**Given** the sidebar is open for an anonymous user,
**Then** a "Create account / Sign in" nudge is visible that opens the auth page in a new tab.

---

### Story 4.3: Subscription Management & Cancellation

As a language learner,
I want to manage or cancel my subscription directly from the extension without contacting support,
So that I am fully in control of my billing.

**Acceptance Criteria:**

**Given** the sidebar account dropdown is open and the user has `subscription_status = "active"`,
**Then** a "Manage subscription" item is shown in the dropdown (replacing the disabled "Go Pro" stub from Story 3.6); no popup exists — the sidebar is the sole account surface.

**Given** I click "Manage subscription",
**When** `POST /billing/portal` is called,
**Then** the backend creates a Stripe Customer Portal session using the caller's `stripe_customer_id` and returns a one-time URL; the extension opens it in a new tab.

**Given** a user who has never subscribed (no `stripe_customer_id`) triggers `POST /billing/portal`,
**Then** the backend returns `{ error: { code: "not_found" } }` with HTTP 404.

**Given** the user cancels their subscription in the Stripe Customer Portal,
**When** Stripe fires `customer.subscription.deleted` or `customer.subscription.updated` with a status mapping to `"canceled"`,
**Then** Story 4.1's webhook handler sets `subscription_status = "canceled"` on the user's `profiles` row.

**Given** `subscription_status` reverts to `"canceled"` and the extension next calls `GET /profile`,
**When** the Auth store is refreshed,
**Then** the free tier is reflected, the 100-card limit is re-applied, and the "Manage subscription" item is replaced by Upgrade in the sidebar account dropdown.

**Given** an account that had more than 100 cards while subscribed is downgraded to the free tier,
**Then** all existing cards remain fully viewable and replayable; new save attempts are blocked with the limit-reached notice once the card count exceeds 100.

**Given** the downgrade is applied,
**Then** no cards are automatically archived or deleted — card archival is a target-stage feature deferred from MVP.

---

## Epic 5: Redesign Mount — Control Bar, Cards Panel & Capture Popup

The everyday capture-and-manage loop (built in Epics 1–4) now wears the minimalist redesign on real YouTube: the two exploratory branches are reconciled into one clean content-script mount and a single component set, the controls live in the player control bar, the saved-cards surface becomes a slide-in panel that takes no permanent space, and the capture popup is the restyled blue pill (with Loop) wired to the real translate/save pipeline.

> This epic re-skins existing behavior — capture, save, translate, replay, the card list, sign-in state, and the card limit are already implemented (Epics 1–4). No backend, data-model, storage, sync, auth, or subscription logic changes here. Capture in this epic works from the **native caption line**; capture from the rolling strip reuses the same capture popup in Epic 7 (Story 7.5).

### Story 5.1: Reconcile Exploratory Branches into One Clean Mount

As a developer,
I want the `redesign-ui-visual` UI work and the `spike/rolling-subtitles` work merged onto `redesign-integration` behind a single component set (one CapturePopup, one ControlBarPill) with the spike scaffolding removed,
So that every later redesign story builds on one clean, buildable content-script mount instead of two divergent prototypes.

**Acceptance Criteria:**

**Given** the two exploratory branches,
**When** they are reconciled onto `redesign-integration`,
**Then** the extension builds for Chrome (MV3) and Firefox and mounts its shadow-root UI on `youtube.com/watch*` with no duplicate or orphaned mounts.

**Given** the reconciled tree,
**Then** exactly **one** CapturePopup component and **one** ControlBarPill component exist; the visual-branch and spike-branch duplicates are removed and the surrounding surfaces import the single canonical component.

**Given** spike scaffolding (demo/state toggles, hardcoded transcript fixtures, standalone prototype entrypoints, mock data),
**When** the content script is built,
**Then** that scaffolding is deleted from the shipped extension; only production wiring to the real stores/adapters/background worker remains.

**Given** all Epic 1–4 behavior (capture, translate, save, replay, sync, auth, subscription enforcement),
**When** the reconciled build runs,
**Then** the prior acceptance behavior still holds — no functional regression is introduced by the merge.

**Given** the shadow-root mount,
**Then** styles stay scoped (no leak into the YouTube page) and overlays render inline per DD-03 (no `Teleport`/portal), with the single exception still under review in DD-15 (Story 5.5).

**Given** the reconciled content script and a YouTube SPA navigation between videos,
**When** the URL changes,
**Then** the UI re-initializes correctly without a full page reload (existing SPA-nav contract preserved).

---

### Story 5.2: Control-Bar Controls Mount & Cards Button

As a language learner,
I want a Cards button in YouTube's player control bar that shows how many cards I have and opens my cards panel,
So that I reach my collection from the player without any permanent extension chrome.

**Acceptance Criteria:**

**Given** a YouTube watch page,
**When** the content script mounts,
**Then** a **Cards button** is injected into the player control bar, carrying a **count badge** with the user's saved-card count.

**Given** cards are saved or deleted,
**When** the count changes,
**Then** the Cards button badge updates immediately.

**Given** the Cards button,
**When** it is clicked,
**Then** the cards panel opens; clicking it again (or the panel's Close) closes the panel.

**Given** a wide player width,
**Then** the plugin controls sit in the right cluster near the native buttons (autoplay, CC, settings, theater, fullscreen); at a narrow player width (~≤520 px) they move to the top-left corner of the player, per `minimal-design-mockup-responsive.html`.

**Given** YouTube re-renders or resizes the control bar (fullscreen / theater / resize) or the user navigates via SPA,
**When** the layout changes,
**Then** the Cards button persists or is re-injected and its count stays correct without a page reload.

**Given** the redesign injects controls into the native control bar,
**Then** the exact injection point and the handling of the hover-label overflow (DD-15) are aligned with the finalized subtitle-spike outcome (DD-16 / §Control-bar controls placement); this story establishes the injection harness the "back to now" and whole-line pill (Epic 7) also use.

---

### Story 5.3: Slide-In Cards Panel — Container, Header, Footer & Card States

As a language learner,
I want my saved cards in a panel that slides in over the video (or over the page recommendations on a full watch page) and gives its space back when closed,
So that I can browse, filter, replay, and delete cards without the plugin taking permanent room.

**Acceptance Criteria:**

**Given** the Cards button is clicked on the watch player,
**When** the panel opens,
**Then** it slides in from the right **over the video**, reserves **no permanent layout space**, and slides out on close (DD-14, UX-DR-02).

**Given** a full watch page (not fullscreen player),
**When** the panel opens,
**Then** it slides in from the **page's right edge over the recommendations** (`minimal-design-fullpage-mockup.html`).

**Given** the panel is open,
**Then** its header contains: the **Current-video-only** filter, **Settings** (gear), **Account** (Sign-in link / avatar dropdown per DD-09), and **Close**.

**Given** cards exist,
**When** the panel renders,
**Then** cards appear in reverse-chronological order; clicking a card seeks to its timestamp and plays it (same-video) or navigates to it (cross-video, full reload); a delete control removes a card permanently.

**Given** the Current-video-only filter is ON and the user navigates to a different video via SPA navigation,
**When** the URL changes,
**Then** the list auto-updates to show only cards for the new video without a page reload.

**Given** a card whose translation was deferred because no language was set,
**Then** it shows **"Set language to translate"** and is filled with a translation once a language is chosen (pairs with the choose-language chip, Story 6.3).

**Given** the panel footer,
**Then** it shows a status line with fixed priority **limit → no-subtitles → offline**; in the normal ("auto") state it shows the card count with a quiet **Go Pro** next to it (hidden at 0 cards).

**Given** anonymous or free registered users,
**Then** the footer shows the remaining cards toward the 100-card limit and the count updates as cards are saved or deleted.

---

### Story 5.4: Redesigned Capture Popup Wired to Translate & Save (with Loop)

As a language learner,
I want the restyled blue capture popup to appear when I select subtitle text, showing my phrase, its live translation, and Play again / Loop / Save / Dismiss actions,
So that I can act on a phrase in the new design using the real translation and save pipeline.

**Acceptance Criteria:**

**Given** a YouTube video with subtitles and I select text in the native caption line,
**When** the selection completes,
**Then** the **blue-tinted capture-popup pill** opens within 500 ms showing the selected phrase as plain text.

**Given** the capture popup is open and a native language is set,
**When** it renders,
**Then** the translation area shows a loading spinner and is replaced by the translation text within 2 s (within 500 ms when cached), fetched via the background worker → real `POST /translate`.

**Given** the capture popup,
**Then** it exposes four actions — **Play again** (replay), **Loop**, **Save**, and a muted **Dismiss/Close** — with no text labels on the icon buttons beyond the hover labels (Story 5.5); the mockup's voice/microphone button is **omitted** (T-52).

**Given** a long phrase and/or translation,
**Then** the popup wraps up to **3 lines at a fixed ~330 px width**, does not obstruct YouTube video controls, and is dismissed on a single click outside it or on Esc.

**Given** I press **Save**,
**When** the write runs,
**Then** the card is saved through the existing local-first + sync pipeline (translation stored if already loaded, else `translation_status = pending`), and the save confirmation is shown only after the local write completes.

**Given** I press **Loop**,
**When** the action runs,
**Then** the phrase replays repeatedly (seek + play) until I stop it; Loop is a plain-button repeat with **no** automatic looping or timing calibration (T-53).

**Given** the 100-card limit is reached,
**When** the popup is shown,
**Then** **Save is dimmed** with a quiet "You've saved 100 cards" line + Go Pro, while **Play again and Loop stay active** (part of the coordinated three-place limit display, AC-15).

**Given** no native language is set,
**Then** in place of the translation the popup shows a quiet **"Choose language"** chip and the user can still Save (full first-run / recovery behavior in Story 6.3).

---

### Story 5.5: Instant Hover Labels & DD-15 Portal Decision

As a language learner,
I want an instant styled label under each icon button when I hover,
So that I learn what a control does without waiting for the slow native tooltip.

**Acceptance Criteria:**

**Given** an icon button in the capture-popup pill, the control-bar pill, or the cards-panel header,
**When** I hover it,
**Then** a styled label appears **instantly** next to the button — **below** for mid-player surfaces (the capture popup) and **above** for bottom control-bar surfaces so it stays within the player clip (DD-15 (b), no portal) — with the native `title` tooltip retained as the accessibility baseline (UX-DR-05, AC-71).

**Given** the bottom control-bar pill's label must overflow the player,
**When** DD-15 is resolved via a small prototype,
**Then** one of two mechanisms is chosen and documented: **(a)** a narrowly-relaxed **controlled portal** for this one non-interactive, style-self-contained label (it carries no focus, no outside-click, no cross-boundary `aria` id references — the reasons DD-03 exists do not apply), or **(b)** an **inline** rendering positioned to read without escaping the player clip.

**Given** the chosen mechanism,
**Then** the control-bar label renders correctly over the player edge without breaking shadow-root style scoping, focus management, or outside-click behavior elsewhere in the UI.

**Given** DD-15 is currently marked "decision needed",
**Then** this story carries that open decision to resolution; until resolved the control-bar hover label's rendering mechanism is treated as unfinalized. *(Open decision surfaced for the reviewer.)*

---

## Epic 6: Player Notices, Onboarding & Configuration Surfaces

The over-video informational and onboarding surfaces plus the restyled standalone pages: player notice banners in the shared color language, the one-time first-capture hint (with hover-to-pause now On by default), the first-run language window and inline choose-language recovery, the settings window with its language sub-screen, and the restyled auth and upgrade full pages.

> The auth flows (Epic 3) and the upgrade / billing logic (Epic 4) are unchanged — Story 6.5 is a presentation restyle only. The settings values and their cloud sync (Epic 2 / 3.7) are unchanged — Story 6.4 restyles the surface.

### Story 6.1: Player Notice Banners

As a language learner,
I want a short banner over the video when something needs my attention or a save succeeds,
So that I always know the state of capture without opening anything.

**Acceptance Criteria:**

**Given** the shared state color language (UX-DR-11),
**When** a banner is shown top-center over the player (styled like YouTube's own notices),
**Then** each state uses its color: **no-subtitles = amber** (blocks capture, stays until subtitles are available, **text-only — no "turn on CC" button**), **limit-reached = amber + Go Pro**, **offline = gray** (may auto-clear on reconnect), **saved = green**.

**Given** a successful save,
**When** the card is written,
**Then** the green **"Saved"** banner appears and **auto-hides after ~2 s**.

**Given** this video has no detectable subtitles,
**When** the content script probes for captions,
**Then** the no-subtitles state is surfaced in **both** the player banner ("No subtitles here — turn on subtitles to save phrases") **and** the cards-panel footer ("No subtitles here"), and capture is blocked.

**Given** the 100-card limit is reached,
**Then** the limit is shown coordinated in **three places** — the capture popup, the cards-panel footer, and a player banner — all amber + Go Pro, using the shared wording ("one language") across popup, footer, and banner (AC-15).

**Given** the extension goes offline and later reconnects,
**When** connectivity changes,
**Then** the gray offline banner appears while offline and may auto-clear on reconnect.

---

### Story 6.2: First-Capture Hint & Hover-to-Pause Default On

As a first-time language learner,
I want a one-time hint inviting me to select a phrase from the subtitles, and the video to pause when I hover subtitles by default,
So that I discover the core capture gesture and the moving subtitle can actually be selected.

**Acceptance Criteria:**

**Given** first playback with no prior save,
**When** the video plays,
**Then** a one-time **soft-blue coach pill "Select a phrase to save it"** with a text-caret icon and an arrow toward the subtitle appears and gently bobs.

**Given** the first-capture hint,
**When** the user makes their first save **or** dismisses it (X),
**Then** it disappears **permanently**, never reappears, and leaves **no permanent UI** at rest (AC-64).

**Given** a fresh install,
**Then** hover-to-pause is **On by default** (changed from the pre-redesign Off default) (AC-63, UX-DR-12).

**Given** hover-to-pause is On,
**When** the cursor enters the subtitle area,
**Then** the video pauses (existing hover-to-pause behavior) so the moving subtitle can be selected; turning it off in settings restores non-pausing behavior.

---

### Story 6.3: First-Run Language Window & Inline Choose-Language Recovery

As a language learner who hasn't set a translation language,
I want to be asked once on my first selection, and if I skip it, an inline way to choose later without being trapped,
So that I set my language smoothly and never hit a dead-end.

**Acceptance Criteria:**

**Given** no native language is set and I select a phrase for the first time,
**When** the capture would normally trigger a translation,
**Then** a **"Choose your language" window** opens over the video instead — a searchable list (type to filter), each language in its native script + English name with a check on the current one, offering only translatable languages — before any translation is shown (AC-48).

**Given** I pick a language in the first-run window and confirm,
**When** the selection is saved,
**Then** the capture popup shows the translation in that language, and subsequent selections open the capture popup directly.

**Given** the first-run window,
**When** I Close it or press Esc,
**Then** I am **not trapped**: the capture popup still opens and lets me save (AC-48, §4.1a).

**Given** no language is set and the first-run window was skipped,
**When** I select a phrase,
**Then** the capture popup shows a quiet **"Choose language"** chip in place of the translation; tapping it opens the language picker; I can still Save the card (AC-66).

**Given** a card was saved before a language was set,
**Then** the cards panel shows **"Set language to translate"** on it, and it is filled with a translation once the language is chosen (AC-67).

---

### Story 6.4: Settings Window Restyle

As a language learner,
I want settings as a centered in-page window over a dimmed background, opened from the cards-panel gear, with a language sub-screen,
So that I can configure the extension while watching without leaving YouTube.

**Acceptance Criteria:**

**Given** the cards-panel header gear,
**When** I click it,
**Then** settings open as a **centered in-page window over a dimmed background** (AC-37).

**Given** the settings window,
**Then** it contains the **native-language** picker and a **Pause-on-hover** toggle; choosing a language opens a **language sub-screen inside the window** with a back arrow (search + filter, native script + English name, check on current, only translatable languages).

**Given** I change a setting,
**When** the change is applied,
**Then** it takes effect immediately without a page reload (AC-38) and persists across reloads and browser restarts (AC-39).

**Given** a registered user who is offline,
**When** the settings window is open,
**Then** the controls are **read-only** (dimmed) with a footer note "Not synced · Settings work when you're online"; anonymous users' local settings stay editable offline (existing 3.7 behavior, restyled).

---

### Story 6.5: Restyled Auth & Upgrade Full Pages

As a language learner,
I want the auth and upgrade experiences as standalone full pages in the new style,
So that signing in and upgrading feel like a coherent part of the redesigned product.

**Acceptance Criteria:**

**Given** `auth.html`,
**When** it opens in a new tab,
**Then** it is a **standalone full page** in the redesign style hosting all existing states — sign in / sign up / Continue with Google / Forgot password? / email-code / reset (code + new password) / success — with **no functional change** to the Epic 3 flows.

**Given** the upgrade page,
**When** it opens,
**Then** it is a **standalone full page** with a **single primary CTA** reflecting three account states: **guest → "Sign in and get Pro"** (routes to auth first), **free → "Get Pro"** (opens the Stripe Payment Link), **Pro → "Pro is active" + "Manage subscription"** (opens the Stripe Customer Portal) — presentation only, no new billing logic (Epic 4 unchanged) (AC-72).

**Given** the upgrade page copy,
**Then** the **$3/month price** and the **"What you get with Pro"** copy are treated as **[PLACEHOLDER]** pending a product decision, must be finalized before release, and must **not** read as gating cloud storage (which is available to free registered users too). *(Open decisions surfaced for the reviewer: price and the cloud-storage wording.)*

---

## Epic 7: Rolling Subtitles, Karaoke & Capture-from-Strip

The plugin's own rolling subtitle strip replaces the native caption line — current line sharp, neighbors dimmed, per-word karaoke following the audio, scroll-back history with a "back to now" control, and capture directly from the strip — all on the mandatory 3-layer fallback floor that is never worse than native, rendered in our own overlay under the masthead without injecting into the player DOM.

> Timing data already exists in memory (the json3 parse behind today's replay head-start, DD 4.3 / A-11). The risk is lifecycle/layout and the missing-track case, not the timing math. The **exact strip anchoring/scroll mechanism is finalized from the subtitle spike outcome** (DD-16); the requirements-level behavior and the 3-layer fallback floor are fixed. Spike outcome (per DD-16): render in our own overlay, hide native captions **only while our strip shows**, place the strip **under the masthead via z-index**, and **do NOT inject into the player DOM**.

### Story 7.1: Rolling Subtitle Strip Rendering & Anchoring

As a language learner,
I want the subtitles shown as a readable strip in place of the native line,
So that I can follow along and pick any phrase from it.

**Acceptance Criteria:**

**Given** live json3 caption data for the current video,
**When** the strip renders,
**Then** the plugin shows its **own rolling strip** — the current line sharp, neighbor lines dimmed — and the native caption line is hidden **only while the strip has live data**.

**Given** the strip,
**Then** it renders in the **plugin's own shadow-root overlay host** — inserted as a child of `#movie_player` in the caption layer but **never mutating YouTube's own nodes** (our host + shadow only), which is what "not injected into the player DOM" means per the endorsed spike outcome — and sits **under the YouTube masthead via z-index** (caption-layer z-index 20: over the video, under the chrome/menus), per DD-16. *(Implemented: the host rides the player into fullscreen and scrolls under the masthead natively because it lives inside the player.)*

**Given** lifecycle/layout events — seek, ads, fullscreen / theater / resize, live streams, auto-translated tracks, and SPA navigation,
**When** any of them occur,
**Then** the strip survives (repositions / re-initializes) without crashing or freezing, per the anchoring/scroll mechanism finalized from the subtitle spike. *(Mechanism source: spike outcome, DD-16.)*

**Given** a YouTube SPA navigation to a new video,
**When** the URL changes,
**Then** the strip re-initializes for the new video and does not show the previous video's lines.

---

### Story 7.2: Karaoke Word-Highlight & Transcript Store

As a language learner,
I want the current word highlighted as it is spoken,
So that I can follow the audio word by word.

**Acceptance Criteria:**

**Given** auto-generated (ASR / json3 per-word) captions,
**When** playback advances,
**Then** the current word is highlighted with a **warm-sand `#ecc79c` pill** as it is spoken (UX-DR-11, UX-DR-13).

**Given** manual captions where per-word timing is unavailable,
**When** playback advances,
**Then** the highlight degrades to a **line-level** highlight (AC-73).

**Given** the transcript store,
**When** the user navigates to a new video,
**Then** it **drops the previous video's words** and **caps the scroll-back history buffer**, keeping the content script within the **≤50 MB** budget on a 1-hour video with **no visible jank** (performance NFR).

---

### Story 7.3: Three-Layer Fallback Floor (Never Worse Than Native)

As a language learner,
I want the strip to never leave me worse off than the native captions,
So that a missing or unusual caption track never gives me a blank or frozen strip.

**Acceptance Criteria:**

**Given** the layered floor **json3 (per-word karaoke) → DOM caption-appearance-time source (line-level strip + line highlight) → native captions**,
**When** the strip initializes,
**Then** the highest available layer is used. *(Implemented: Layer 1 (json3) and Layer 3 (native) ship; the middle **Layer 2 (DOM caption-appearance-time source) is deferred — T-55**. The never-worse-than-native guarantee is fully intact without it: without json3 the floor falls straight through to native, so the strip simply doesn't draw and the viewer keeps YouTube's own captions. Layer 2 is an enhancement — our line-level strip on non-json3 tracks — not a safety layer.)*

**Given** a miss — the caption track was not observed, is not json3, or the video has no captions,
**When** the strip cannot get live data,
**Then** the native caption line is **kept or restored** and the strip is **never shown blank or frozen** (AC-74).

**Given** a video with no captions at all,
**When** capture is attempted,
**Then** capture is blocked and the **"no subtitles" player notice** (Story 6.1, §4.12) covers it.

**Given** the strip regains live data (e.g. after a seek or a track finally loads),
**When** data becomes available,
**Then** the native line is re-hidden and the strip resumes — the switch between layers never leaves both hidden or both shown.

---

### Story 7.4: History Scroll / Click & "Back to Now"

As a language learner,
I want to scroll or click back through earlier lines and easily return to the live line,
So that I can re-read what was said without losing my place.

**Acceptance Criteria:**

**Given** the rolling strip,
**When** I scroll or click an earlier (dimmed) line,
**Then** I move through the history buffer; clicking a line seeks the player to that line's moment.

**Given** I have scrolled off the live line,
**When** the strip is no longer on "now",
**Then** a **"back to now"** control turns to the **blue accent color** (not amber) and, when used, returns the strip to the live line.

**Given** the redesign's low-harm power-feature stance on scroll discovery,
**Then** the only affordances added are the **dimmed neighbor lines** and **click-a-line-to-seek** — no extra chrome (chevrons / coach text) is added for scrolling.

---

### Story 7.5: Capture-from-Strip & White Control-Bar Pill

As a language learner,
I want to select a phrase from the strip exactly as from the native line, and to act on the whole current line from the control bar,
So that the strip is a first-class capture surface.

**Acceptance Criteria:**

**Given** the rolling strip,
**When** I select a phrase from it,
**Then** the **capture popup (Story 5.4) opens exactly as it does from the native caption line**, floating over the strip, with the **blue pill acting on the picked fragment** (AC-01, AC-73).

**Given** the **white control-bar pill**,
**When** I use it,
**Then** it acts on the **whole current line** (as distinct from the blue fragment pill) (UX-DR-03).

**Given** selection from the strip,
**Then** the same drag-vs-selection handling and timestamp resolution as native-line capture apply, so capture works reliably from the strip.

**Given** the mockup's voice/microphone button,
**Then** it is **omitted** from the pills (T-52).
