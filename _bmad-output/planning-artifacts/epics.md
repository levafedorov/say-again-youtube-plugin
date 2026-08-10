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
  - docs/mvp/srs.md (updated 2026-07-14 — §4.1/§4.1a/§4.3/§4.8/§4.10/§4.12/§4.13, AC-49…AC-74)
  - docs/mvp/dd.md (updated 2026-07-14 — DD-14/15/16, §4.10 UX-DR-01…UX-DR-13)
  - docs/mvp/considerations.md (T-50…T-53 redesign deferrals)
  - docs/mvp/ux.md (UX-DR definitions + mockup map; absorbed dd/MOCKUPS-MAP.md on 2026-07-23)
  - docs/mvp/dd/minimal-design-*.html (13 clickable mockups)
---

# Say Again Youtube Plugin - Epic Breakdown

**Updated:** 2026-08-07

## Overview

This document provides the complete epic and story breakdown for Say Again Youtube Plugin, decomposing the requirements from the URS, SRS, and Design Document into implementable stories.

## Requirements Inventory

Per DEV_RULES §2, this document **defines no requirements — it cites them**. Definition sites:

> The ranges below are a convenience, not an authority: the definition site is. They move
> every time an epic adds ids, and this block has gone stale three separate ways already —
> `FR1–FR30`, `NFR1–NFR19` and `A-01…A-18` all outlived their registers while the per-epic
> bullets below cited the newer ids quite happily, so the document contradicted itself.
> **Re-read the ceilings out of the definition sites when adding ids, and check the whole
> block rather than the one line you came for** — three of these are parallel claims, and
> the failure mode is repairing one and leaving its neighbours. Last checked against the
> registers 2026-08-09 — all five ceilings, not only the one that had moved: FR43, NFR21,
> A-24, UX-DR-24 and the historical UX-DR12 were each re-read out of their definition site,
> and NFR was the only one that had gone stale (NFR21, added by the translation-cost batch).

- **FR1–FR43** — `docs/mvp/srs.md` §7 (Functional Requirement Register).
- **NFR1–NFR21** — `docs/mvp/srs.md` §5 (Non-functional Requirements).
- **A-01…A-24** (additional/derived requirements) — `docs/mvp/srs.md` §8 (Additional Requirements Register).
- **AC-xx** (acceptance criteria) — `docs/mvp/srs.md` §6.
- **UX-DR1…UX-DR12** (pre-redesign, historical) and **UX-DR-01…UX-DR-24** (redesign) — `docs/mvp/ux.md`.
- **UN-xx** (user needs) — `docs/mvp/urs.md`.
- **DD-xx** (design decisions) — `docs/mvp/dd.md`.
- **T-xx** (trade-offs/deferrals) — `docs/mvp/considerations.md`.

### FR Coverage Map

FR1: Epic 1 — subtitle text-selection detection → phrase card within 500 ms
FR2: Epic 1 — three card actions: Replay, Save, Dismiss
FR3: Epic 1 — card does not obstruct player controls; dismissed by click/Esc
FR4: Epic 1 — hover-to-pause: pause within 300 ms when hovering subtitles
FR5: Epic 1 — playback resumes when the cursor leaves
FR6: Epic 1 — replay: seek to timestamp ±1 s + resume
FR7: Epic 1 — save phrase with translation (placeholder), video, timestamp, date, status
FR8: Epic 1 — cards in reverse-chronological order
FR9: Epic 1 — permanent card deletion
FR10: Epic 1 — remaining-card counter for anonymous/free users
FR11: Epic 1 — save blocked + notice when the limit is reached
FR12: Epic 1 — sidebar with all cards + "current video only" filter (auto-update on SPA navigation)
FR13: Epic 2 — translation on the card at selection (before save), via backend proxy, cached
FR14: Epic 2 — translation stored with the card; reopening needs no second API call
FR15: Epic 2 — save with translation_status=pending when the service is unavailable; auto-retry
FR16: Epic 2 — visual indicator on cards in the pending state
FR17: Epic 1 — full functionality without an account (local storage)
FR18: Epic 3 — email+OTP signup/signin + Google OAuth
FR19: Epic 3 — password reset via 6-digit OTP code
FR20: Epic 3 — first sign-in: local cards uploaded to the cloud (dedup, id + created_at preserved)
FR21: Epic 3 — cloud is the source of truth after sign-in; offline cache in chrome.storage.local
FR22: Epic 3 — transparent session refresh; sign-out only on explicit Sign out or an unrecoverable failure
FR23: Epic 1 (local pre-check) + Epic 4 (server-side 403 enforcement)
FR24: Epic 4 — Upgrade → Stripe Payment Link (sign-in required); webhook updates subscription status
FR25: Epic 4 — Stripe Customer Portal for managing/cancelling the subscription; webhook handles the result
FR26: Epic 4 — subscription ends → free tier; cards stay visible, new saves blocked
FR27: Epic 1 (hover-to-pause, local) + Epic 2 (native language picker + settings panel) + Epic 3 (cloud sync via /profile)
FR28: Epic 2 — first-run prompt: pick the translation language before the first translation
FR29: Epic 8 — deck replay reopens the capture popup as a prefilled card replica (same and cross video, no translate call)
FR30: Epic 8 — in-card per-word karaoke during capture-popup fragment replay/loop
FR31: Epic 10 — gate the UI mount on a per-surface YouTube-settled signal (readyState fallback + 5 s backstop); a settled surface survives same-surface SPA remounts; the no-player notice waits for a settle grace
FR32: Epic 10 — suppress all subtitle interaction while an ad plays (no selection, no hover-hold, same-video card replay defers) without closing an already-open capture popup
FR33: Epic 11 — route in-page navigation from the platform's own "navigation finished" announcement, behind a navigation-source seam, with a permanently-armed URL watchdog (~3 s) as the fallback
FR34: Epic 11 — cross-video deck replay from a watch page is an in-page navigation via the platform's own router; falls back to a full page load when the router refuses or there is no player (the dashboard deck)
FR35: Epic 12 — every card carries SRS state (due, interval, easiness, repetitions, last-rating time) in the shared card contract; existing cards migrate with defaults and become due immediately; SM-2 behind a swappable scheduler
FR36: Epic 12 — the due queue is every card due at or before now, oldest-due first (ties: oldest save first), computed locally; a new save is due immediately; a delete destroys its SRS state
FR37: Epic 12 — the review session launches from the cards-panel header: start screen (due count + session-size stepper) or "all caught up", progress, abort, and a closing summary of total + rating distribution
FR38: Epic 12 — the review card plays the moment on open; before reveal only media + progress + "Show answer", after reveal phrase + translation + "video · timestamp" + four interval-labelled ratings; degrades to phrase text only
FR39: Epic 12 — the review card owns an embedded YouTube player via the backend-served relay page inside our shadow host: loads, seeks, plays once then pauses, offers Play again and Loop, pauses the host page's player, and needs no navigation between cards
FR40: Epic 12 — a rating writes locally first and queues a `review` outbox op to `POST /cards/:id/review`; the backend applies it only if its timestamp is newer, and hydration merges SRS state by the same rule instead of overwriting

---

## Redesign Requirements Inventory (Epics 5–7)

> **Historical — the redesign shipped.** Epics 5–7 are all `done`, both exploratory branches were merged and deleted in the 2026-07-23 reconstruction, and the redesigned surfaces are what users install: they are in `1.0.1` on the Chrome Web Store. This section is kept, in the past tense, because it is the only place that records **what the redesign was scoped to change and what it deliberately did not** — and the "no backend, no data-model, no storage/sync/auth/subscription change" fence below is still the reason those areas can be reasoned about without re-reading three epics.

Epics 1–4 (all done) delivered the functional MVP behind the **pre-redesign** UI: a docked right-column sidebar, a dark phrase-card overlay, and a toolbar popup (removed in Story 3.6; the sidebar itself was deleted 2026-07-22 under T-56). The 2026-07 **minimalist redesign** re-skinned those surfaces onto real YouTube and added the rolling-subtitle feature. The redesign components and the subtitle mechanics were first prototyped and validated on two exploratory branches (`redesign-ui-visual`, `spike/rolling-subtitles`); Epics 5–7 wired that work into the real content-script app, which is where it lives today.

The redesign introduces **no new backend or data-model requirements** — DD-14 (slide-in cards panel) and DD-16 (rolling strip) are rendering / entry-point / capture-surface changes only; the cards/profile/translation APIs, the storage schema, sync/merge, auth, and subscription logic are all unchanged from Epics 1–4.

Source of truth: SRS §4.1/§4.1a/§4.3/§4.8/§4.10/§4.12/§4.13 and §6 (AC-49…AC-74), DD-14/DD-15/DD-16 (`dd.md`), UX-DR-01…UX-DR-13 (`docs/mvp/ux.md` §1), URS UN-55…UN-59, and the mockups (`docs/mvp/ux.md` §3 + `dd/minimal-design-*.html`).

### Redesign UX Design Requirements

**UX-DR-01…UX-DR-13 are defined in `docs/mvp/ux.md` §1** (on-top-of-native principle; slide-in cards panel; two shadowing pills; capture-popup restyle; instant hover labels; first-capture hint; inline choose-language chip; player banner; footer status; settings/auth/upgrade restyle; state color language; hover-to-pause default On; rolling strip + karaoke).

### Redesign technical decisions

**DD-14, DD-15, DD-16 are defined in `docs/mvp/dd.md`.** In brief, for navigation only: DD-14 — the cards panel is a slide-in overlay (no permanent layout space, no data-model change); DD-15 — control-bar hover label **resolved (Story 5.5) to option (b): inline, rendered above the button, no portal** — DD-03's no-portal rule stays intact; DD-16 — rolling strip with the load-bearing 3-layer fallback floor (json3 → DOM appearance-time source (deferred, T-55) → native captions), rendered in our own overlay, native captions hidden only while the strip has live data, never injecting into the player DOM.

### Redesign-new / changed acceptance criteria

**Defined in `docs/mvp/srs.md` §6.** The redesign changed AC-15 (three-place limit display), AC-37 (settings host), AC-48 (first-run language window) and added AC-63…AC-74.

### Redesign deferrals (stay OUT — considerations T-52…T-53)

Defined in `docs/mvp/considerations.md`: T-52 (microphone / speak-aloud practice — the mockup's voice button is omitted from the pills), T-53 (automatic looping / timing calibration — Loop ships as a plain button). *(T-50 (dashboard) and T-51 (theme) were closed 2026-07-23 and became Epic 9.)*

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

### Epic 8: Strip Legibility & Deck Replay Deepening
Post-redesign polish that deepens the practice loop: the strip's history/upcoming lines become fully legible over bright video (solid black plates, text-only dimming), playing a saved card from the deck reopens the capture popup as a prefilled replica of that card at its moment — same and cross video, without a new translate call — and the in-card phrase gains the same warm-sand karaoke speak-along cue during loop/replay.
**Requirements covered:** UX-DR-14, UX-DR-15, UX-DR-16; FR29, FR30; DD-17; SRS §4.2, §4.13; AC-75, AC-76, AC-77, AC-78; T-59; UN-06, UN-58, UN-59.

### Epic 9: Theme Following & Dashboard
The extension's page-level surfaces automatically match YouTube's light/dark theme (no toggle of our own), and the cards collection becomes reachable from YouTube pages with no video open — a right-edge tab with a compact count slides the cards panel in over the home feed, search, or a channel page.
**Requirements covered:** UN-60, UN-61; UX-DR-17, UX-DR-18; DD-18, DD-19; SRS §4.14, §4.15; AC-79, AC-80, AC-81, AC-82, AC-83.
*(Numbered Epic 9 — this theme + dashboard track was originally drafted as Epic 8, renumbered when the parallel subtitle-polish track claimed Epic 8 the same week.)*

### Epic 10: Quiet Load & Ad Quiescence
The extension stops fighting YouTube's own timing: its surfaces appear only after YouTube's UI for the page has settled (no early flash-in, no blink on navigation, no stuck "no subtitles" notice), and while an ad is playing all subtitle interaction is disabled (native captions are not selectable, the capture popup can't open from them, hover-to-pause doesn't hold, and same-video card replay waits for the ad to end).
**Requirements covered:** UN-62, UN-63; UX-DR-19, UX-DR-20; DD-20, DD-21; SRS §4.16; FR31, FR32; AC-84, AC-85, AC-86, AC-87, AC-88; T-60. Extends DD-17 (ad/hydration resilience) from the single deck-replay case to a general boundary.

### Epic 11: Native SPA Navigation Trigger with Poll Fallback
In-page navigation is routed from YouTube's own `yt-navigate-finish` announcement instead of being inferred from a once-a-second URL poll, behind a navigation-source seam, with the poll kept armed as a watchdog. Cross-video deck replay from a watch page becomes a real in-page navigation that lands on the card's moment.
**Requirements covered:** UN-62; DD-22, DD-23; SRS §4.2, §4.16; FR33, FR34; AC-77, AC-89, AC-90; T-10, T-61.

### Epic 12: Spaced Repetition Review
The saved cards become a learning loop. Every card carries its own review schedule, and a session launched from the cards panel plays each card's moment, asks the learner to recall it, and reschedules it from their answer. Scope is the **session only** — statistics, export and the library page stay deferred (T-8, T-63). The scheduling algorithm is SM-2 behind a swappable interface (DD-25, T-62) so FSRS can replace it later without a destructive migration.
**Requirements covered:** UN-10, UN-23, UN-25, UN-64; UX-DR-21, UX-DR-22; DD-24, DD-25, DD-26, DD-27; SRS §4.17; FR35, FR36, FR37, FR38, FR39, FR40; NFR20; A-19, A-20, A-21; AC-16, AC-17, AC-18, AC-41, AC-43, AC-91, AC-92, AC-93, AC-94, AC-95, AC-96; T-62, T-63, T-64, T-65; CON-05.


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

*(Implemented differently — 2026-06-19 course change: the MutationObserver/WeakMap appearance-time mechanism above was replaced by parsing the real spoken time from YouTube's json3 timedtext track, with `currentTime − 0.75 s` as the fallback. See srs.md A-11 and dd.md §4.3.)*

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
**Then** `POST /auth/confirm-email` calls `verifyOtp(type=signup)` on Supabase, the account is activated, a session is created, and the auth page hands the session tokens to the background worker via `chrome.runtime` messaging. *(Implemented differently: `verifyOtp` is called with `type: 'email'` — the Supabase JS type for OTP sign-up confirmation. See considerations T-40, dd.md DD-05.)*

**Given** an account that has not yet confirmed its email,
**When** `POST /auth/signin` is called with its credentials,
**Then** the backend returns `401 unauthenticated` — the unconfirmed account cannot sign in.

**Given** a confirmed account,
**When** I sign in via `POST /auth/signin`,
**Then** session tokens are stored in `chrome.storage.local` by the background worker only; no token is stored in any page-accessible JavaScript context.

**Given** a signed-in session,
**When** any API call is made to the backend,
**Then** the JWT is verified locally using `SUPABASE_JWT_SECRET` (HS256, checking signature, `exp`, and `aud` claims) — no round-trip to Supabase Auth is made per request. *(Implemented differently: the project uses asymmetric signing keys — verification is against the JWKS endpoint (`SUPABASE_JWKS_URL`), not an HS256 shared secret. See srs.md A-17, considerations T-38.)*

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
**Then** only profile fields that are currently unset (null) in the cloud are filled from local values; any setting already set in the cloud is left unchanged. *(Implemented differently: the merge goes through a dedicated `POST /profile/merge` route, not `PATCH /profile` — fill-empty merging and plain overwrite never share one route. See considerations T-44, dd.md §5.3.)*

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

> **Account-surface note (corrected twice — read this before editing the ACs below).** This story was originally written against the toolbar **popup**, which Story 3.6 removed; the ACs were rewritten for the **sidebar**. The sidebar was then itself deleted on 2026-07-22 under T-56. The account surface that actually ships is the **cards-panel account menu** — the avatar menu in the slide-in panel's **header** (`packages/extension/src/components/redesign/CardsPanel.vue:105-115`; the avatar is at `:87` and its dropdown at `:89`, inside the header block — not the footer, which starts at `:204` and holds the card count and the Go-Pro button). The ACs below name that surface. If it moves again, correct them here rather than adding a third layer of "formerly known as". **The correction was made for Story 4.3 only, and the rest of this file is deliberately left alone:** every other `sidebar` here — Story 4.2's "upgrade to a paid subscription from the sidebar" a few lines above, and some forty more across Epics 1–4 — names that same deleted surface. Those stories are **records of what was built and reviewed at the time**, not descriptions of what ships today, and rewriting them would falsify the record rather than repair it. Story 4.3 is corrected because it was written against the wrong surface *twice* and its ACs would otherwise point an implementer at a component that no longer exists; the others are simply old — and now say so, instead of looking like an oversight in a maintained file.

**Acceptance Criteria:**

**Given** the cards-panel account menu is open and the user has `subscription_status = "active"`,
**Then** a "Manage subscription" item is shown in the menu (replacing the disabled "Go Pro" stub from Story 3.6).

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
**Then** the free tier is reflected, the 100-card limit is re-applied, and the "Manage subscription" item is replaced by Upgrade in the cards-panel account menu.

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
**Then** this story carries that open decision to resolution; until resolved the control-bar hover label's rendering mechanism is treated as unfinalized. *(Open decision surfaced for the reviewer. Resolved by this story, 2026-07-16: option (b) — inline, above the button on the control bar, below in the narrow placement; see dd.md DD-15.)*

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

---

## Epic 8: Strip Legibility & Deck Replay Deepening

Post-redesign polish that deepens the practice loop. The strip's history/upcoming lines become fully legible over bright video (solid black plates, text-only dimming — UX-DR-14, AC-75). Playing a saved card from the deck reopens the capture popup as a prefilled replica of that card at its moment — same and cross video, with the stored translation and no new translate call (FR29, UX-DR-15, DD-17, T-59, AC-76/AC-77). And the in-card phrase gains the same warm-sand karaoke speak-along cue during loop/replay (FR30, UX-DR-16, AC-78).

### Story 8.1: Solid Subtitle Plates

As a language learner,
I want the history and upcoming subtitle lines to sit on solid black plates,
So that the strip stays readable over bright video scenes.

**Acceptance Criteria:**

**Given** the rolling strip with a live transcript,
**When** I look at a non-current (history/upcoming) line,
**Then** it sits on a **fully opaque black plate** — no element-level transparency — while the text alone dims with distance on the existing curve, and the current line remains visually distinct (AC-75, UX-DR-14).

**Given** the strip's existing interactions,
**When** I use karaoke, drag-selection, line click/seek, wheel history scroll, hover-to-pause, and "back to now",
**Then** they all behave exactly as before (regression: AC-73, AC-74 stay intact).

---

### Story 8.2: Deck Replay Opens the Card Replica

As a language learner,
I want playing a saved card to bring back the full capture card at its moment,
So that I can re-practice a phrase with its translation without re-capturing or re-translating it.

**Acceptance Criteria:**

**Given** a saved card from the video I am watching,
**When** I click it in the cards panel,
**Then** the fragment replays once **and** the capture popup opens prefilled with the card's phrase and stored translation in the saved (green-check) state, with **no translate request** (AC-76, FR29, UX-DR-15).

**Given** a saved card from a different video,
**When** I click it in the cards panel,
**Then** the page navigates to that video at the card's moment and, after load, the same prefilled popup opens automatically and the fragment plays once, with **no translate request**; the handoff is **one-shot** — a subsequent plain reload does not reopen the card (AC-77, DD-17).

**Given** the reopened card replica,
**When** I use Play again / Loop / Close / Esc,
**Then** all normal capture-popup rules apply, and Save shows the already-saved state so no duplicate card can be created (UX-DR-15).

**Given** a card whose stored translation is still pending (null),
**When** its replica opens,
**Then** the normal translate flow runs instead (spinner → text / error) (FR29 edge; §4.6 pending path).

**Given** a card whose stored `translation_lang` differs from my current native language,
**When** its replica opens,
**Then** the stored translation is shown as-is with no API call (T-59).

---

### Story 8.3: In-Card Sand Karaoke During Loop/Replay

As a language learner,
I want the phrase inside the capture card to light up word-by-word while the fragment plays,
So that I know exactly what to speak along, like in the subtitles.

**Acceptance Criteria:**

**Given** an open capture popup on a per-word (ASR) transcript,
**When** Play again or Loop runs,
**Then** the word being spoken is highlighted inside the popup with the **warm-sand karaoke pill** (UX-DR-11 colors), advancing word-by-word (AC-78, FR30, UX-DR-16).

**Given** the loop's silent gap (the shadowing beat),
**When** the fragment is not audibly playing but the loop is still running,
**Then** the highlight rests on the phrase's last word; when fragment playback is not active at all — including after a replay's end-of-fragment pause — no highlight is shown (AC-78).

**Given** a line-level transcript, an unmatched phrase, or display words that cannot be paired one-to-one with timed words,
**When** the popup is open,
**Then** the plain phrase is shown with no highlight — a misaligned highlight is never shown (AC-78 degrade).

**Given** a deck-replica card (Story 8.2) opened before the destination video's transcript has arrived,
**When** the per-word transcript becomes available,
**Then** the in-card karaoke starts working automatically; until then the card degrades gracefully (plain phrase).

---

## Epic 9: Theme Following & Dashboard

The extension's page-level surfaces automatically match YouTube's light/dark theme, and the cards collection becomes reachable from YouTube pages with no video open. Closes redesign deferrals T-50/T-51 (considerations.md, closed 2026-07-23).

> No backend, data-model, or sync changes. Story 9.1 is styles + one observer composable; Story 9.2 adds a second thin content-script surface reusing the existing presentational CardsPanel. 9.2 builds on 9.1 (dashboard surfaces are born themed), so the stories are serialized.

### Story 9.1: Theme Follows YouTube

As a language learner,
I want the extension's page-level surfaces to match the light/dark theme I use on YouTube,
So that the plugin looks native instead of clashing with the page.

**Acceptance Criteria:**

**Given** YouTube in light mode (no `dark` attribute on the page root),
**When** I open the cards panel,
**Then** it renders in the light palette (per the `fullpage-mockup`/`dashboard` mockup light values) with the accent unchanged (AC-79).

**Given** YouTube in dark mode,
**When** I open the cards panel,
**Then** it renders in the dark palette exactly as before this story — no visual regression.

**Given** the cards panel (or settings on the dashboard) is open,
**When** I flip YouTube's theme in YouTube's own menu,
**Then** the open surface re-colors live — no remount, reload, or flicker of the wrong theme on first paint (AC-79).

**Given** the over-video surfaces (rolling strip, capture popup, control-bar pills/Cards button, in-player deck, player banner, first-capture hint, first-run language window, settings window on a watch page) and the auth/upgrade tab pages,
**When** YouTube is in light mode,
**Then** they stay dark (AC-80).

**Given** the extension's stylesheets,
**Then** all theme-dependent colors are defined once in a shared token block (`--sa-*`, DD-18) and components consume only tokens — no per-component palette duplication remains in the themed surfaces.

**Given** the extension's settings storage,
**Then** no theme preference is stored anywhere — the theme is derived from YouTube's page state alone (DD-18).

---

### Story 9.2: Dashboard — Cards Deck from No-Video Pages

As a language learner,
I want a visible way into my saved cards on YouTube pages where no video is open,
So that I can review my collection without first opening some video.

**Acceptance Criteria:**

**Given** a `www.youtube.com` page without a watch player (home feed, search results, a channel page),
**When** the content script mounts,
**Then** a right-edge tab appears at mid-height — cards icon + compact count, accent-blue in both themes, present even at 0 cards (no number rendered at 0) (AC-81).

**Given** a watch page, a Shorts page, an embed, or a non-`www` YouTube subdomain,
**Then** no dashboard tab appears (the watch page keeps its control-bar Cards button; the others get nothing) (AC-81, DD-19).

**Given** the saved-card count,
**Then** the tab shows it compactly — exact below 1 000, `1.2k` for 1 000–9 999, `15k` for 10 000–999 999, `1.2m` from 1 000 000 — while the panel and the control-bar badge keep the full number (AC-82).

**Given** the tab,
**When** I click it,
**Then** the cards panel slides in from the page's right edge over the feed — the same panel as the watch page, minus the "Current video only" filter — and closes from its X (or the tab) (AC-83).

**Given** the panel is open on the dashboard,
**When** I click a saved card,
**Then** the browser navigates to that card's video at its timestamp and plays it (existing cross-video `navigateTo` path) (AC-83).

**Given** the panel header's gear,
**When** I click it on a dashboard page,
**Then** the settings window opens centered over the page, fully functional without a player, themed per YouTube (AC-83, AC-79).

**Given** the dashboard panel's open state,
**When** I reload or navigate among no-video pages,
**Then** the open/closed state persists (its own device-local key, independent of the watch-page panel state) (AC-83, DD-19).

**Given** account actions in the panel (sign in, Go Pro, manage subscription, sign out),
**When** used from the dashboard,
**Then** they behave exactly as on the watch page — same flows, same failure notices.

---

## Epic 10: Quiet Load & Ad Quiescence

The extension's own surfaces appear only after YouTube's UI for the page has settled, and while an ad plays all subtitle interaction is disabled. Generalizes the ad/hydration resilience DD-17 introduced for the single deck-replay case into a shared mount-readiness boundary (DD-20) and an ad-quiescence boundary for the capture pipeline (DD-21).

> No backend, data-model, or sync changes. Story 10.1 adds the readiness boundary and fixes two concrete flickers; Story 10.2 adds the ad-quiescence guards to the native-caption capture pipeline. 10.2 branches off 10.1 (they touch nearby seams in `App.vue` and the adapter), so the stories are serialized.

### Story 10.1: YouTube-Settled Mount Boundary

As a language learner,
I want the extension's on-screen parts to appear only after YouTube's page has loaded and settled,
So that the plugin feels like part of the page instead of flashing in early and then jumping or disappearing.

**Acceptance Criteria:**

**Given** a `/watch` page whose video player has not yet appeared,
**When** the content script runs,
**Then** no SayAgain surface is attached to the page until the player root appears (or the readyState/timeout backstop), so nothing flashes in before the player (AC-84, DD-20).

**Given** a no-video `www.youtube.com` page whose masthead has not yet rendered,
**When** the content script runs,
**Then** the dashboard tab is not attached until YouTube's masthead is rendered with content (or the backstop), and it appears within 5 seconds regardless (AC-84, DD-20).

**Given** a watch page that mounts with no player present,
**When** ~4 seconds pass with still no player,
**Then** "Subtitles not detected." is shown — and if a player appears afterward the notice clears itself; it never sticks for the session (AC-85, DD-20).

**Given** I move between two no-video pages (home → search → a channel),
**When** each navigation happens,
**Then** the right-edge dashboard tab stays mounted the whole time (no teardown, no blink); a watch page whose URL only churns during hydration (same `?v=`) also keeps its app mounted (no deck-replica flicker), and only a navigation to a **different** video does the full per-video remount (AC-86, DD-20, DD-19).

**Given** an unrecognized YouTube layout where neither signal ever appears,
**Then** the UI still mounts at `document.readyState = 'complete'` or the 5-second hard ceiling — the extension never fails to appear (AC-84, T-60, NFR11).

### Story 10.2: No Subtitle Interaction During Ads

As a language learner,
I want the extension to leave the subtitles alone while an ad is playing,
So that I never capture ad wording or fight the ad.

**Acceptance Criteria:**

**Given** an ad is playing,
**When** I move the cursor over the subtitle area and try to drag-select,
**Then** the text is not selectable (no text cursor) and no capture popup opens; when the ad ends, selection and capture work normally again (AC-87, DD-21).

**Given** an ad is playing and hover-to-pause is enabled,
**When** I hover over the subtitle area,
**Then** the ad is not held paused (AC-87, DD-21).

**Given** a capture popup I opened from real content just before a mid-roll ad begins,
**When** the ad starts,
**Then** the popup stays open — my in-progress work is not torn away (AC-87, DD-21).

**Given** an ad is playing on the currently-open video,
**When** I press Play on a saved card for that same video,
**Then** the seek is deferred until the ad ends and then the fragment plays; cross-video card play is unaffected (it already lands after any pre-roll, AC-77) (AC-88, DD-21, DD-17).

**Given** an ad is playing,
**When** I open the Cards button / cards panel,
**Then** they remain usable for viewing saved cards — only interaction with the player and its subtitles is suppressed (AC-87, DD-21).

### Story 10.3: Same-Video Hydration Churn Does Not Rebuild the App

As a language learner,
I want the extension to stop flickering when a video finishes loading,
So that a card opened from the deck on the new video appears once and stays, instead of blinking out and back in.

> Follow-up completing the DD-20 boundary for watch pages — no new spec ids; it revises the watch clause of AC-86 and DD-20. While YouTube hydrates a watch page it churns the URL several times on the SAME video; rebuilding the whole app on each churn made the auto-opened deck replica (DD-17) flicker out/in/out. The mount now skips the rebuild when `?v=` is unchanged.

**Acceptance Criteria:**

**Given** I open a saved card from the deck for a different video, so the page fully reloads onto that video and the replica opens,
**When** YouTube churns the watch URL while hydrating (same `?v=`, e.g. dropping `?t=` / adding tracking params) — and even if a mid-roll ad starts,
**Then** the app is not rebuilt: the replica stays visible the whole time (no out/in/out flicker) and the shadow host is the same element (AC-86, DD-20, DD-17).

**Given** I navigate to a genuinely different video (`?v=` changes),
**Then** the full per-video remount still happens (the stores reset) exactly as before (AC-86, DD-19).

## Epic 11: Native SPA Navigation Trigger with Poll Fallback

**Goal:** Route in-page navigation from YouTube's own `yt-navigate-finish` event instead of
inferring it from a once-a-second URL poll, behind a navigation-source seam — and keep the
poll permanently armed as a watchdog so navigation still works if that event ever disappears.

**Why now:** the poll was never a navigation signal, only a proxy for one. It fires on every
cosmetic URL rewrite YouTube performs while hydrating a watch page and is up to a second late,
which is the root cause the Epic 10 guards (dashboard→dashboard, same-`?v=`) were built to
paper over. A spike on live YouTube (2026-07-24) confirmed the event is catchable from the
isolated world, fires exactly once per real navigation, and is silent on churn. It also makes
SPA navigation deterministically drivable in e2e for the first time, which closes the
"not automatable" gap on AC-86.

**Spec ids:** new FR33, FR34, AC-89, AC-90, DD-22, DD-23, T-61; revised UN-62, SRS §4.2, §4.16,
DD-11/DD-17/DD-19/DD-20, and T-10 (revised — resolved for the watch page by DD-23); reuses AC-77.
No backend, storage, schema, or manifest change. Canary coverage of the event itself is
deliberately deferred (DW-58).

### Story 11.1: Navigation Trigger Seam — Native Event with Watchdog Fallback

As a language learner,
I want the extension to notice instantly and exactly once when I switch to another video,
So that it never lags behind the page and never flickers while a page finishes loading.

**Acceptance Criteria:**

**Given** I click a recommendation and YouTube switches video without reloading the page,
**When** YouTube announces the finished navigation,
**Then** the extension re-mounts for the new video once, right away — and the URL watchdog
noticing the same change a moment later does nothing (AC-89, DD-22).

**Given** YouTube is still hydrating a watch page and keeps rewriting the URL on the SAME video,
**When** those rewrites happen,
**Then** nothing is torn down or rebuilt: YouTube announces no navigation, and the same-`?v=`
guard absorbs whatever the watchdog reports (AC-86, AC-89, DD-22).

**Given** a build of YouTube that no longer fires the navigation announcement,
**When** I navigate between pages,
**Then** the extension still follows me — the destination surface mounts within about three
seconds — and one warning line is written to the browser console (AC-89, DD-22, T-61).

**Given** any of the above,
**When** the extension decides to mount,
**Then** the readiness gate still applies (AC-84) and a different video still does the full
per-video remount that resets the stores (AC-86, DD-19, DD-20).

### Story 11.2: Synthetic SPA Navigation in E2E; Coverage Truth Restored

As the team,
We want automated tests to drive real in-page navigation,
So that the no-blink and no-remount promises are proven by CI instead of by hand.

**Acceptance Criteria:**

**Given** the e2e harness,
**When** a spec simulates a YouTube in-page navigation (URL change + the navigation event),
**Then** the extension re-mounts for the new video with no page load, and the deck tab survives
a no-video → no-video navigation without blinking (AC-86, AC-89) — the case previously recorded
as impossible to automate.

**Given** a simulated navigation where the event is deliberately NOT fired,
**When** only the URL changes,
**Then** the destination still mounts through the watchdog, proving the fallback path in CI
(AC-89, DD-22).

### Story 11.3: Cross-Video Deck Replay Navigates In-Page

As a language learner,
I want playing a card for another video to take me straight there,
So that jumping to a saved moment feels like moving inside YouTube instead of restarting the page.

> Reported by Lev while reviewing Epic 11: deck navigation still refreshed the page.
> That was by design (T-10) — Epic 11 changed how the extension NOTICES navigation, not
> how it TRIGGERS one. Re-testing the premise on live YouTube showed T-10 was wrong: its
> "isTrusted gate" conclusion came from synthetic history calls, but YouTube's router
> listens for a `yt-navigate` event, which an isolated-world content script CAN send.

**Acceptance Criteria:**

**Given** I am watching a video and press Play on a saved card for a different video,
**When** the jump happens,
**Then** the page does not reload — no white flash, no cold start — and the card reopens
at its moment on the destination, exactly as before (AC-90, AC-77, DD-23).

**Given** YouTube's router does not accept the navigation request,
**When** I press Play on that card,
**Then** the previous full page load happens instead and I still arrive at the right
moment (AC-90, DD-23).

**Given** I press Play on a card from a page with no video open (the dashboard deck),
**Then** the destination page is loaded normally, because only a real page load makes
YouTube apply the saved moment from the address (AC-90, AC-83, DD-23).

### Story 11.4: The Deck Jump Begins At The Saved Moment

As a language learner,
I want the destination video to start at my saved moment,
So that a deck jump lands me where I saved instead of showing me the opening first.

> Reported by Lev after Story 11.3: "когда я нажимаю на карточку в колоде... видео
> начинает играть с самого начала а потом переносит меня на место сохранения." Removing
> the reload exposed this: YouTube starts every video at 0, and the DD-17 opener only
> places the position once the whole page has settled.

**Acceptance Criteria:**

**Given** I press Play on a saved card for another video from a watch page,
**When** the destination appears,
**Then** it begins at my saved moment — I do not watch its opening and get pulled
forward afterwards (AC-90, DD-23).

**Given** the destination shows a pre-roll ad first,
**When** the ad plays,
**Then** the ad is neither scrubbed nor interrupted, and the video still begins at my
moment once the ad ends (AC-90, AC-87, DD-21).

**Given** the destination is already playing past its opening — because I started
watching, or the moment was already placed,
**Then** the position is left alone: nothing yanks playback out from under me (AC-90).
---

## Epic 12: Spaced Repetition Review

> Adds the first new columns to `cards` since Epic 3 and the first **conditional** cloud write (DD-26).
> Story 12.1 lands the contract, the algorithm and the storage/DB shape with no UI; 12.2 (the session,
> over the local cards) and 12.3 (rating sync + conflict resolution) both branch off it and run **in
> parallel** on disjoint surfaces; 12.4 adds the embedded player last. The player design is settled by
> `docs/temp/review-embedded-player-feasibility.md`: YouTube refuses its embed when the parent document
> is youtube.com itself or a `chrome-extension://` page, so the card frames a **backend-served relay
> page** (DD-27). Story 12.2 is deliberately built to work with no player at all, so the fallback —
> text-only cards — costs nothing but reach.

**Spec ids:** new UN-64, SRS §4.17, FR35, FR36, FR37, FR38, FR39, FR40, NFR20, A-19, A-20, A-21,
AC-91, AC-92, AC-93, AC-94, AC-95, AC-96, DD-24, DD-25, DD-26, DD-27, UX-DR-21, UX-DR-22, T-62,
T-63, T-64, T-65; revised UN-10, UN-23, UN-25, AC-16, AC-17, AC-18, AC-41, AC-43; constrained by
CON-05. Adds the first new `cards` columns since Epic 3 and the first conditional cloud write.

### Story 12.1: Card SRS State & the Swappable Scheduler

As a language learner,
I want every card I save to carry its own review schedule,
So that the extension knows what to show me and when, on this device and in my account.

**Acceptance Criteria:**

**Given** a card saved by the current build,
**When** it is written to local storage and uploaded,
**Then** it carries `srs_due_at` (= its save moment), `srs_interval_days = 0`, `srs_ease = 2.5`, `srs_reps = 0` and `srs_reviewed_at = null`, in local storage and in the `cards` table alike (FR35, DD-24, A-20).

**Given** an extension that already holds cards from an earlier version,
**When** it updates and reads the card list for the first time,
**Then** the storage migration (v1 to v2) fills the five fields on every existing card without losing any other field, and every one of those cards is due immediately (FR35, NFR12).

**Given** a card and one of the four ratings,
**When** the scheduler is asked for the next state,
**Then** Again brings the card back within the same session and lowers the easiness factor; Hard grows the interval slowly; Good grows it as scheduled; Easy grows it faster than scheduled; the easiness factor never leaves the 1.3 to 2.5 range; and every rating writes a new due moment (AC-17, DD-25).

**Given** the review UI needs the four button captions,
**When** it asks the scheduler for a preview,
**Then** it receives the four resulting intervals and never computes a scheduling rule itself (A-19, DD-25).

**Given** a client built before this story,
**When** it posts a card with no SRS fields,
**Then** the backend still accepts it and stores the defaults — the contract change is not a breaking one (A-20).

### Story 12.2: The Review Session

As a language learner,
I want to press the review button and be taken through my due cards one at a time,
So that I actually remember the phrases I saved instead of just collecting them.

**Acceptance Criteria:**

**Given** cards are due,
**When** I open the cards panel on a watch page or on the dashboard,
**Then** the header shows a review icon with a badge carrying the due count, and pressing it opens a sheet **inside the panel's bounds** — not a full-page surface (AC-91, UX-DR-21).

**Given** nothing is due,
**Then** the icon carries no badge and opens an "all caught up" state that names when the next card returns; there is no way to start an empty session (AC-91).

**Given** the start screen with 12 cards due,
**When** I use the stepper,
**Then** the number is clamped to between 1 and 12, starts at the default session size (20, capped by the due count), and Start begins a session of exactly that many cards, taken oldest-due first (AC-41, AC-16, FR36).

**Given** a card is on screen and not yet revealed,
**Then** I see only the media half, "Listen and try to understand it", "Show answer", the progress track and the position counter — no phrase, no translation, no video title (AC-92).

**Given** I press "Show answer",
**Then** the phrase, its stored translation, "video · timestamp" and the four rating buttons appear, each labelled with the interval that rating produces (AC-92, DD-25).

**Given** I rate a card,
**Then** its new schedule is written to the card immediately, the next card appears within 300 ms, and Again brings that same card back before the session ends (AC-17, NFR20).

**Given** I have rated some cards and abort the session,
**Then** the session ends, the ratings already given are kept, and the cards panel is back (AC-96).

**Given** I finish the last card of the session,
**Then** a summary shows how many cards I reviewed and how many of each rating I gave (AC-43).

**Given** I save a new card and open review straight afterwards,
**Then** that card is already in the due queue (AC-93, FR36).

### Story 12.3: Rating Sync & Last-Write-Wins

As a language learner with an account,
I want the ratings I give to follow me to my other devices, even when I rated them offline,
So that my schedule is one schedule and not one per browser.

**Acceptance Criteria:**

**Given** I am signed in and rate a card,
**When** the network is available,
**Then** the rating is delivered to the backend and the stored card's schedule matches what I saw on screen (FR40).

**Given** I am offline and rate several cards,
**When** connectivity returns,
**Then** every rating is delivered automatically, with none lost and none applied twice (AC-93, NFR8).

**Given** the same card was rated on another device more recently than on this one,
**When** my older rating reaches the backend,
**Then** the backend keeps the newer stored schedule and my request still succeeds (AC-94, DD-26).

**Given** I rated a card here and the cloud copy is older,
**When** a hydration pass refreshes the local card list from the cloud,
**Then** my newer schedule survives — the cloud copy does not overwrite it — while cards deleted in the cloud still disappear locally as before (AC-94, DD-26).

**Given** I rate a card and then delete it before the rating has been sent,
**Then** nothing about that card is sent to the backend and the deletion still is (DD-26).

**Given** a free account already holding 100 cards,
**When** I rate a card,
**Then** the rating is accepted — rating an existing card is not a save and never hits the card limit (FR40, AC-15 unaffected).

### Story 12.4: The Review Card's Own Player

As a language learner,
I want each review card to play its own moment right there in the panel,
So that one session can mix cards from different videos without ever reloading my YouTube page.

> The relay page (DD-27) is what makes this possible at all — see the feasibility note. If it is
> unreachable, every criterion below falls through to the text-only floor rather than failing.

**Acceptance Criteria:**

**Given** a review card opens,
**Then** its moment starts playing by itself in the card's own player, seeked to the saved timestamp, and I can replay or loop it before revealing (AC-16, FR39).

**Given** the next card is from a different video,
**When** I rate the current one,
**Then** the next moment plays in the same card with no page navigation and no reload (AC-95, UN-64).

**Given** a session is running,
**Then** the host page's own video is paused for its duration, so I never hear two soundtracks at once (AC-95).

**Given** the card's video is unavailable, refuses embedding, the relay or the player does not become ready in time, or I am offline,
**Then** the card shows the phrase as text with a quiet "Video unavailable — text only" line, and reveal and rating still work exactly as before (AC-18, UX-DR-22, DD-27).
