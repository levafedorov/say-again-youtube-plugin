# SRS — SayAgain MVP
**Updated:** 2026-08-10 | **Status:** Approved

---

## 1. Scope

This document defines the system requirements for the **MVP stage** of SayAgain. It is a subset of `docs/target/srs.md`. For business objectives see `docs/brs.md`; for MVP user needs and stories see `docs/mvp/urs.md`; for UX requirements (UX-DR ids) and the mockup map see `docs/mvp/ux.md`.

Feature, constraint, and acceptance-criteria IDs are inherited from `docs/target/srs.md` for traceability. Gaps in the sequence are deferred features. MVP-specific acceptance criteria are numbered from AC-49.

**In scope**
- Phrase capture from YouTube subtitles with instant translation at the moment of selection, via a **capture popup** over the video
- Replay of captured phrases using YouTube's existing player; on-demand **Loop** (plain-button repeat) of a phrase / the current line
- Persistent phrase storage (local for anonymous users, cloud for registered users)
- **Cards panel** — a slide-in saved-cards surface with a "current video only" filter, opened from a control-bar Cards button
- **Player notices** — over-the-video banners for save / no-subtitles / limit / offline states
- **First-capture hint** — a one-time invitation to the core capture gesture
- **Rolling subtitle strip with karaoke word-highlight**, capture directly from the strip, with a never-worse-than-native fallback floor (see §4.13)
- Hover-to-pause (default **On**) and native-language settings
- Restyled settings, authentication, and upgrade surfaces (settings as an in-page window with a language sub-screen; auth and upgrade as standalone full pages)
- Optional account creation and cloud sync (Supabase)
- Subscription via Stripe to lift the 100-card limit
- **Dashboard** — entry into the cards panel from YouTube pages with no video open (home feed, search, channels), via a right-edge tab with a compact card count (see §4.14)
- **Theme following** — page-level surfaces automatically match YouTube's light/dark theme; over-video surfaces stay dark (see §4.15)
- **Spaced repetition review** — a review session launched from the cards panel: due count, session size, a listen-first card that plays its own moment, four ratings, and a session summary; SRS state lives on the card and syncs to the cloud (see §4.17)
- **Extension on/off switch** — a profile-wide enabled state, on by default, switched from the browser-toolbar action, clearing and restoring every YouTube surface with no page reload (see §4.18)
- **Anonymous product analytics** — a closed list of usage and reliability events carrying a device-local random id and no account data or page content, forwarded to the analytics vendor by our own backend, plus a one-question page shown on uninstall (see §4.19)

**Out of scope (deferred to later stages)**
- Full-screen library page, search, and video filter
- Context window / capture mode and post-replay behavior settings
- Review statistics, streaks and retention; export to CSV / Anki
- Cram mode and a configurable daily review limit (T-63)
- Live transcript panel
- Carrying local SRS state through the **first-sign-in bulk upload** onto a card that already exists in the cloud (T-64). Steady-state rating sync and last-write-wins conflict resolution **are** in scope (§4.17, FR40).
- 30-day archival / grace period after cancellation
- Safari support; mobile browsers; other video platforms

**Out of scope — deferred from the minimalist redesign pass** (see `considerations.md` T-52–T-53)
- Microphone / speak-aloud pronunciation practice (T-52)
- Automatic looping / auto-repeat with timing calibration — Loop and repeat ship as plain buttons only (T-53)

*(The dashboard (T-50) and theme switching (T-51) left this list on 2026-07-23 — now in scope: §4.14 / §4.15, AC-79…AC-83, Epic 9. Spaced repetition review left it on 2026-07-24 — now in scope: §4.17, AC-16…AC-18, AC-41, AC-43, AC-91…AC-96, FR35…FR40, Epic 12. T-8 narrows accordingly.)*

---

## 2. Constraints

| ID | Constraint |
|---|---|
| CON-01 | The extension must work on YouTube.com in Chrome (Manifest V3, desktop, **111 or later** — NFR18, DD-35) and Firefox (Manifest V3, desktop, 128 or later — NFR18, DD-33). Safari, Firefox for Android, and mobile browsers are out of scope for MVP. |
| CON-03 | Phrase capture requires the video to **carry** a subtitle or closed-caption track. The track does not have to be switched on: when one exists but captions are off, the system enables it itself (§4.13, "Caption activation"). A video with no caption track at all cannot be captured from. |
| CON-05 | The replay action must seek and play using YouTube's existing player; no re-downloading or buffering. The YouTube IFrame Player API is considered compliant. |
| CON-10 | The extension must not request browser permissions beyond those required for phrase capture, storage, sync, translation, and authentication (the `identity` permission is required for the Google OAuth web-auth flow; the `scripting` permission is required to deliver capture into a tab that was already open at install or update — §4.20, DD-34). No **host** permission beyond the YouTube match and our own backend origin, in any circumstance (NFR16). |
| CON-11 | All data transmitted between the extension and cloud services must be encrypted in transit. |
| CON-12 | On Firefox the host permissions (`*://*.youtube.com/*` and the backend origin) are **revocable by the user at any time** from `about:addons` — unlike Chrome, where they are permanent once granted at install. With them revoked the extension cannot function on the page and cannot report why, because nothing of ours is loaded to say so. Recognising and explaining that state is not in the MVP (DD-33). |
| CON-13 | Mozilla forbids an extension to *require* the `technicalAndInteraction` data-collection permission. Product analytics (§4.19) is therefore **opt-in on Firefox** and sends nothing until the user grants it — and sends nothing at all below Firefox 140, where the consent key is not understood (DD-33). |

---

## 3. Assumptions and Dependencies

**Assumptions**
- The user has a supported browser (Chrome 111+, or Firefox 128+ on desktop — NFR18, DD-35) with the extension installed and enabled, and on Firefox has not revoked its host permissions (CON-12).
- YouTube is accessible and the target video carries a subtitle or closed-caption track (the system switches it on itself — CON-03, §4.13).
- A Supabase project (auth + database) is provisioned.
- A translation API is available, accessed through a backend proxy.

**Dependencies**
- YouTube DOM and player API — subtitle detection, timestamp seeking, playback control.
- YouTube SPA navigation — handle URL changes without a full page reload.
- Browser extension storage API — `chrome.storage.local` for anonymous users and settings.
- Backend API service — a single backend the extension talks to for authentication, card sync, translation, and the Stripe webhook. It holds all server-side secrets (translation API key, store credentials).
- Supabase — backing store behind the backend service: authentication and cloud card storage for registered users. The extension does not call it directly.
- Stripe — subscription purchase via a hosted Payment Link, with a webhook updating subscription status through the backend service.

---

## 4. System Features

### 4.1 Phrase Capture

The system shall detect text selection within the subtitles (the native caption line or the plugin's rolling subtitle strip, §4.13) and display a **capture popup** over the video.

- The system shall trigger the capture popup within 500 ms of text selection in an active subtitle.
- The capture popup shall expose four actions: **Play again (replay), Loop, Save, and Dismiss**. Loop replays the phrase repeatedly until the user stops it.
- The capture popup's action pill shall be **tinted blue** to tie it visually to the highlighted selection (as distinct from the white control-bar pill that acts on the whole line, §4.13). No text labels are added to the icon buttons beyond the instant hover labels (UX-DR-05, `ux.md`).
- The capture popup shall wrap a long phrase and its translation up to **3 lines** at a fixed width (~330 px).
- The capture popup shall not obstruct YouTube video controls.
- The system shall dismiss the capture popup on a single click outside it or on Esc keypress.
- The capture popup floats over the plugin's rolling subtitle strip (§4.13); its exact anchoring is finalized from the subtitle spike outcome (see DD).
- When hover-to-pause is enabled, the system shall pause video playback when the cursor enters the subtitle area.
- The system shall resume playback when the cursor leaves the subtitle area.

**Inline choose-language chip (§4.1a — no language set)**
- If no native language is set, the capture popup shall still open on selection and let the user save; in place of the translation it shall show a quiet **"Choose language"** chip (not a blocking window). Tapping the chip opens the language picker; the card is saved and its translation filled once a language is chosen (pairs with the "Set language to translate" card state, §4.3).

**Instant hover labels**
- Icon buttons in the capture popup pill, the control-bar pill, and the cards-panel header shall show an **instant styled label on hover** — below the button for mid-player surfaces (capture popup), above the button for bottom control-bar surfaces (below again in the narrow placement) per DD-15 — with the native `title` tooltip kept as the accessibility baseline (UX-DR-05, `ux.md`).

**First-capture hint (onboarding)**
- On first playback, the system shall show a **one-time** first-capture hint — a soft blue coach pill "Select a phrase to save it" with a text-caret icon and an arrow toward the subtitle, gently bobbing — that invites the user to the core capture gesture.
- The hint shall disappear permanently after the user's first save or when dismissed, and shall add **no permanent UI** at rest.

### 4.2 Replay

The system shall seek and replay phrase moments using YouTube's existing player.

- The system shall seek the player to the phrase timestamp (±1 second) and resume playback.
- The system shall never re-download or buffer video content independently of YouTube's player.
- **Deck replay reopens the card replica (FR29).** Playing a saved card from the cards panel shall reopen the capture popup **prefilled from the stored card** — phrase, stored translation, saved (green-check) state — over the video at the card's moment, and play the saved fragment once. This holds for same-video replay and for cross-video replay (which keeps the full page reload); the stored translation is displayed with **no new translate request** (§4.6 stores the translation precisely so reopening needs no second API call; language-change behavior is T-59). A card whose stored translation is still pending falls back to the normal translate flow (AC-76, AC-77).
- The cross-video reopen handoff shall be **one-shot** (DD-17): a plain reload of a video shall never spontaneously reopen a card.
- The reopened card replica obeys all normal capture-popup rules (Play again / Loop / Close / Esc); its Save control shows the already-saved state, so a duplicate card cannot be created from it (UX-DR-15).

### 4.3 Cards Panel

The system shall persist and display saved cards in a **cards panel** accessible while watching YouTube.

**Data**
- The system shall store each saved phrase together with its translation, the source video, the exact moment it was spoken, the save date, and whether its translation is complete.
- The system shall display saved cards in reverse-chronological order.
- The system shall support permanent deletion of individual cards.
- For anonymous and free registered users, the system shall display the remaining card count toward the 100-card limit.
- The system shall block new saves and notify the user when the 100-card limit is reached.
- A card whose translation was deferred because no language was set shall show **"Set language to translate"** and be filled with a translation once a language is chosen (pairs with the inline choose-language chip in the capture popup, §4.1a).

**Cards panel**
- The cards panel is a **slide-in overlay that takes no permanent layout space**: it slides in over the video from the right while watching, and over the page recommendations from the page's right edge on a full watch page.
- The cards panel shall be opened and closed from a **Cards button in the player control bar**, which carries a **count badge** showing how many cards the user has.
- The cards panel header shall contain: the **"Current video only"** filter, **Settings** (gear), **Account** (Sign-in link / avatar dropdown, per DD-09), and **Close**.
- The cards panel shall display saved cards from all videos.
- The "Current video only" toggle shall filter the list to cards captured from the video currently being watched, and shall update automatically when the user navigates to a different video.
- The cards panel shall show a **footer status line** with a fixed priority: **limit → no-subtitles → offline**; in the normal ("auto") state it shows the card count and a quiet Go Pro (not shown at 0 cards). This footer is the quiet, always-on counterpart to the over-video player notices (§4.12).

### 4.6 Translation

The system shall automatically display a translation of the selected phrase when the capture popup opens.

- Translation shall appear in the capture popup at the moment of selection, before the user decides to save.
- Translation shall be rendered in the user's configured native language (see 4.10 Settings).
- Translation shall be fetched through the backend proxy and cached to avoid redundant requests.
- The translation shall be stored alongside the phrase when saved, so it is available in the cards panel without a second API call.
- If the translation service is unavailable at save time, the card shall be saved immediately and marked as awaiting translation. The system shall automatically retry and fill in the translation when the service becomes available.
- Cards awaiting translation shall display a visual indicator until the translation is filled.

### 4.7 Account and Sync

The system shall support optional account creation and cloud sync via Supabase.

- Account creation and sign-in shall be optional; the extension must be fully functional without an account, using local storage.
- The system shall provide sign-up and sign-in using Supabase authentication, with two methods: email + password, and Google OAuth.
- Email + password sign-up shall require email confirmation: the account is not active and cannot sign in until the user enters the code from the confirmation email. Google accounts arrive pre-verified and need no separate confirmation.
- The system shall let a user who forgot their password request a reset code by email and set a new password by entering that code. (Not applicable to Google-only accounts.)
- The system shall store phrase data in the cloud for registered users.
- Upon first sign-in, the system shall upload all local storage cards to the cloud account, skipping any card that already exists in the account (the same phrase from the same video moment). First-sign-in upload runs after the first *successful* sign-in (i.e. after email confirmation for email/password accounts).
- After sign-in, the cloud account is the source of truth; cards shall load from the cloud on supported devices, providing cross-device access.
- A signed-in session shall persist across access-token expiry: the system shall refresh it transparently, without asking the user to sign in again. The user is signed out only on explicit Sign out or when the session can no longer be refreshed.
- **SRS state syncs with the card** (§4.17, FR40): a rating is written to the local card first, then delivered to the backend as a review operation; conflicts are resolved by last-write-wins on the rating timestamp, applied identically on the server and during hydration (AC-94, DD-26). **Deferred:** carrying local SRS state through the *first-sign-in bulk upload* onto a card that already exists in the cloud — that card is skipped as before and its local schedule does not overwrite the cloud one (T-64).

### 4.8 Subscription and Tier Management

The system shall enforce tier-based card limits and manage subscription state via Stripe.

- The system shall enforce a 100-card limit for anonymous and registered free users.
- The system shall grant unlimited card storage to subscribed users.
- The system shall present an Upgrade action that opens a Stripe hosted Payment Link. Upgrading requires a signed-in account (the payment is tied to the account); a signed-out user is routed to sign-up / sign-in before the Payment Link opens.
- A Stripe webhook shall update the user's subscription status in Supabase upon successful payment.
- The system shall reflect an active subscription by removing the card limit for that account.
- The system shall let a subscribed user manage or cancel the subscription themselves by opening the payment provider's billing portal (Stripe Customer Portal) from the extension; no in-extension billing form is provided. A cancellation made there flows back through the same subscription webhook.
- When a subscription ends, the system shall revert the account to the free tier. Existing cards remain accessible; new saves are blocked while the account is over the 100-card limit.
- The **Upgrade** action shall be presented on a **standalone full-page upgrade screen** whose single primary CTA reflects the three account states: guest → "Sign in and get Pro" (routes to auth first); free → "Get Pro" (opens the Stripe Payment Link); Pro → "Pro is active" + "Manage subscription" (opens the Stripe Customer Portal). This is a presentation change only — no new billing logic; payment and management remain on external Stripe pages (unchanged).
  - `[PLACEHOLDER]` The upgrade page's price and its "What you get with Pro" copy are placeholders pending a product decision; they must be finalized before release and must not read as gating cloud storage, which is available to free registered users too.
- **Deferred:** archival of cards above 100 and the 30-day resubscription grace period are target-stage features and are not implemented in MVP.

### 4.10 Settings

The system shall expose a user-configurable settings surface accessible while watching a video.

- Settings shall be opened from the **cards panel header (gear)** while watching a video, presented as a **centered in-page window over a dimmed background**.
- Settings changes shall take effect immediately without requiring a page reload.
- Settings shall be persisted in browser extension storage and survive page reloads and browser restarts.
- For registered users, settings shall sync to the cloud alongside phrase data (read-only while offline).
- The system shall expose the following configurable options:

| Setting | Options | Default |
|---|---|---|
| Native language | Searchable supported-language list | None (prompt on first use) |
| Hover-to-pause | On / Off | **On** |

- The native language setting controls the target language for all translations displayed in the extension.
- The supported-language list is a fixed set defined by the system. Choosing a language opens a **language sub-screen inside the settings window** with a back arrow; the picker lets the user type to filter the list (the set of languages is long), shows each language in its native script plus its English name with a check on the current one, and shall only offer languages the system can translate to.
- If no native language is configured, the system shall prompt the user to choose it from the supported-language list on their first phrase selection, before the translation is shown (first-run "Choose your language" window over the video). There is no automatic detection or pre-filled suggestion in MVP.
- **Hover-to-pause defaults to On** so the moving subtitle can actually be selected; it pairs with the first-capture hint (§4.1), which teaches *why* while the default enables *how*.

### 4.12 Player Notices

The system shall show a **banner notice over the player** (top center, styled like YouTube's own notices) for these states, using the shared state color language (UX-DR-11, `ux.md`):

- **No subtitles** — amber; blocks capture; stays until subtitles are available. Text only, no "turn on CC" button. Shown **only once the answer is known** (a positive "this video has no caption tracks", or the caption-activation attempts exhausted); while it is still unknown the caption layer shows the neutral placeholder instead and this banner is held back (§4.13, NFR10).
- **Limit reached** — amber, with Go Pro.
- **Offline** — gray; may auto-clear on reconnect.
- **Saved** — green; auto-hides after ~2 s.

- The banner **complements** the cards-panel footer status (§4.3): the footer is a quiet always-on indicator; the banner is a visible over-video notice. The wording is shared across the capture popup, the footer, and the banner ("one language").

### 4.13 Rolling Subtitles & Karaoke

The system shall render its **own rolling subtitle strip** in place of the native caption line, with a per-word karaoke highlight following the spoken audio, and shall allow capture directly from the strip. The strip anchoring/scroll mechanism is **finalized and shipped — defined in DD-16** (own shadow host inside `#movie_player`, finalized from the spike outcome); the requirements below are surface-neutral.

- **Caption activation (UN-65).** The system shall **switch YouTube's captions on by itself** when the video carries a caption track and the viewer has not turned them on, and shall select the **auto-generated (ASR) track in the video's original language**, so a per-word transcript is available without the viewer touching the CC button (CON-03, DD-16). On a video with several audio tracks it shall prefer the ASR track matching the audio actually playing; on a video with no ASR track it shall enable the first/default track instead, which yields a line-level strip. It shall **not** touch caption state while an ad is showing (during an ad the player's caption state belongs to the ad, and changing it there would strand the real video on the ad's language), and it shall stop after a bounded number of attempts rather than retry indefinitely. The viewer stays in charge: turning captions **off** in YouTube's own control removes the strip as well, and does not get undone.
- **Rolling strip.** The current line shall be shown sharp; neighbor lines shall be dimmed. Every strip line shall sit on a **fully opaque black plate** (no element-level transparency), so the text stays legible over bright video; the dimming of neighbor lines applies to the **text only** (its alpha falls with distance from the viewed line), never to the plate (AC-75). The user shall be able to scroll or click through earlier lines (history) and a **"back to now"** control shall return to the live line. Discovering scroll is a low-harm power feature — the dimmed neighbors and click-a-line-to-seek are the only affordances; the "back to now" control turns to the blue accent color the moment the user scrolls off the live line.
- **Karaoke word-highlight.** On auto-generated (ASR) captions the current word shall be highlighted (warm-sand `#ecc79c` pill) as it is spoken. On manual captions, per-word timing may be unavailable; the system shall degrade to a **line-level** highlight.
- **Capture from the strip.** Selecting a phrase from the rolling strip shall open the capture popup exactly as selecting from the native caption line does (§4.1). The capture popup floats over the strip.
- **Whole-line shadowing.** A **white control-bar pill** shall act on the whole current line (as distinct from the blue capture-popup pill that acts on a picked fragment).
- **In-card karaoke during fragment playback.** While the capture popup's fragment is being replayed or looped (Play again / Loop, §4.1), the phrase **inside the popup** shall carry the same per-word warm-sand karaoke highlight as the strip, advancing with the audio as a speak-along cue (AC-78, UX-DR-16). Per-word (ASR) tracks only; whenever the phrase cannot be matched one-to-one to timed words, the popup shall show the plain phrase — a misaligned highlight shall never be shown.
- **Waiting state, not an accusation.** While the transcript for the current video has not arrived **and may still arrive**, the strip's place shall be held by a **neutral shimmering placeholder** rather than by any statement about the video. The placeholder shall not appear for waits shorter than ~400 ms, so a transcript that lands quickly is never announced. It shall give way to the "No subtitles here" wording only once the answer is actually known — the video has positively reported no caption tracks, or the caption-activation attempts of the bullet above have run out (NFR10, §4.12, DD-16). The placeholder is bound by every suppression rule the strip itself obeys: it shall never draw over an ad, in the miniplayer, on a live stream, while YouTube is hiding its own caption line, or when the viewer has captions switched off.
- **Fallback floor (never worse than native).** The native caption line shall be hidden **only while the strip has live data** for the current video. On any miss — the caption track was not observed, is not json3, or the video has no captions — the system shall keep or restore the native caption line and shall never show a blank or frozen strip. This layered floor (per-word karaoke → native captions) is the make-or-break condition validated by the subtitle feasibility study (`docs/temp/rolling-subtitles-feasibility.md`); the study's middle layer — a line-level strip from caption appearance time — is a **deferred enhancement, not a safety layer** (T-55, DD-16): without json3 the user simply sees YouTube's normal captions. A no-captions video is covered by the "no subtitles" player notice (§4.12).

### 4.14 Dashboard (cards entry with no video open)

The system shall provide an entry into the cards panel on YouTube pages where no video is open (UN-60), per `minimal-design-dashboard.html` and DD-19.

- **Where.** All `www.youtube.com` pages without a watch player — the home feed, search results, channel pages, subscription/feed pages. Excluded: `/watch` (the control-bar Cards button already serves it), `/shorts`, `/embed`, `/live`, and non-`www` subdomains (YouTube Music, Studio).
- **The tab.** A small tab sits at the vertical middle of the page's right edge: the cards icon over the **compact card count**. It is accent-blue with white content in **both** themes (the one deliberate non-theming surface on the page — it is the brand-colored entry point). The tab is shown even at 0 cards (discoverability; no number is rendered at 0), and remains visible behind the opened panel.
- **Compact count.** Below 1 000 — the exact number; 1 000–9 999 — one decimal plus `k`, with a trailing `.0` dropped (`1.2k`); 10 000–999 999 — rounded thousands (`15k`); 1 000 000 and up — one decimal plus `m` (`1.2m`). The compact form is used **only on the tab**; the panel itself and the watch-page control-bar badge keep the full number.
- **The panel.** Clicking the tab slides in the **same cards panel** as on the watch page (§4.3), from the page's right edge, full page height, over the feed content — with these differences: the **"Current video only" filter is absent** (no current video exists), the footer's no-subtitles status never applies, and **playing a card always navigates** to the card's video page at its timestamp (§4.2 cross-video behavior).
- **Settings.** The panel header's gear opens the settings window (§4.10) centered over the page — no player is required.
- **State.** The dashboard panel's open/closed state is device-local, persists across reloads and SPA navigation among no-video pages, and is the **same** state as the watch-page panel's — one switch, not two: opening it on either surface shows it already open on the other. *(Reversed 2026-08-01 by DD-30; the reversal reached AC-83 and not this line, and the two contradicted each other outright until 2026-08-07.)*

### 4.15 Theme following

The system shall render its **page-level surfaces** in the theme YouTube itself is using (UN-61), with **no user-facing theme setting** (DD-18).

- **Signal.** YouTube marks dark mode with the `dark` attribute on the page's root element. The system shall read it at mount and observe changes live: flipping YouTube's theme re-colors open extension surfaces immediately, without remount or reload.
- **What switches.** The cards panel (watch page and dashboard), the dashboard surface, and the settings window **when opened outside the player** (on the dashboard).
- **What stays dark.** Everything over the video: the rolling strip, capture popup, control-bar pills and Cards button, in-player deck, player banner, first-capture hint, first-run language window, and the settings window **when opened on the watch page** (it renders over the dark player, like YouTube's own player menus). The auth and upgrade tab pages also stay dark (they are standalone pages that cannot see YouTube's theme).
- **Exception.** The dashboard tab stays accent-blue in both themes (§4.14).

### 4.16 Mount readiness & ad quiescence

The system shall not paint its own surfaces before YouTube's own UI for that page has appeared, and shall suppress all subtitle interaction while an ad is playing (UN-62, UN-63, DD-20, DD-21).

- **Mount readiness (UN-62, DD-20).** The content script shall mount its shadow-root UI only after a per-surface **"settled" signal**, a bounded page fallback, or a hard timeout — whichever comes first:
  - On a `/watch` page the signal is the presence of the **video player root**; on a no-video page it is YouTube's **rendered masthead** (its own top chrome, hydrated with content — not a bare stub).
  - If the signal never appears (an unrecognized YouTube layout), the system shall fall back to the document's `readyState = 'complete'`; and past a **hard 5-second ceiling** it shall mount regardless. The extension must **never fail to appear** (NFR11).
  - Within one page-load a surface that has settled once **stays settled**: repeated SPA remounts of the same surface do not re-wait, so the UI never re-hides on navigation. Navigating between two no-video pages shall keep the dashboard surface mounted (no teardown, no blink); and a watch page whose URL merely churns during hydration — the **same** `?v=` video — shall keep its app mounted too (so an auto-opened deck replica does not flicker). Only a navigation to a **different** video shall do the full per-video remount (the load-bearing store reset, DD-19).
  - The "Subtitles not detected." player notice (§4.12) shall appear only **after** the page has settled and a further short grace with still no player, and shall clear by itself if a player later appears — it must never stick for the session.

- **Navigation detection (UN-62, DD-22).** The system shall detect in-page navigation from **the platform's own "navigation finished" announcement**, so that it reacts once per real navigation and not to cosmetic URL rewriting. It shall additionally keep a **URL-change watchdog** running at all times: if the platform's announcement does not arrive for a navigation the watchdog has observed, the system shall route that navigation anyway, within roughly **3 seconds**. Readiness (above) still gates the mount in both cases — the announcement means the page navigated, not that its player is usable.

- **Ad quiescence (UN-63, DD-21).** While the player is showing an ad (`ad-showing` / `ad-interrupting`), the system shall disable **every path that interacts with the subtitle area**: subtitle text is not selectable, a text selection cannot open the capture popup, hover-to-pause does not hold the ad paused, and playing a saved card for the **currently-open** video defers its seek until the ad ends. A capture popup **already open** when the ad begins is left open (no work is lost). Surfaces that merely display saved cards (the control-bar Cards button and the cards panel) remain usable — only interaction with the player and its subtitles is suppressed.

### 4.17 Spaced Repetition Review

The system shall schedule saved cards for spaced repetition and present them in a review session launched from the cards panel (UN-10, UN-23, UN-25, UN-64, DD-24…DD-27), per `minimal-design-review.html` and UX-DR-21 / UX-DR-22.

**Scheduling state**

- Every card shall carry its own SRS state — next due moment, current interval, easiness factor, repetition count, and the timestamp of the last rating (FR35, DD-24). The state is part of the card contract and syncs to the cloud with the card.
- The scheduling algorithm shall be **SM-2**, isolated behind a scheduler interface so a different algorithm (FSRS) can replace it later without changing the review UI, the card storage shape, or requiring a destructive migration (DD-25, A-19, T-62).
- A newly saved card enters the review queue **immediately** — its first due moment is its save moment. Permanently deleting a card destroys its SRS state with it.
- Cards that existed before this feature shipped shall be migrated with default state and become due immediately (FR35).

**The queue**

- The **due set** is every card whose next due moment is at or before now, ordered oldest-due first, ties broken by save date (oldest first) so a backlog drains in the order it built up (FR36).
- The due count shall be computed **locally**, from the local card cache, so it is correct offline.

**Session**

- The session shall be launched from a **review control in the cards-panel header** — an icon carrying a badge with the due count (UX-DR-21). It is present on both the watch page and the dashboard, and the whole review surface renders as a **sheet inside the cards-panel bounds**, never as a full-page takeover (AC-91).
- The **start screen** shall show the due count, a −/N/+ session-size stepper clamped to `[1, due]` and pre-filled with the default session size (20, capped by the due count), and Start (AC-41). *(A configurable daily review limit and the per-day cap of target AC-42 are deferred — T-63.)*
- When **nothing is due**, the control shall carry no badge and shall open an "all caught up" state naming when the next card returns; an empty session can never be started (AC-91).
- During the session the system shall show progress (a track and "n / N") and an abort control. Aborting shall keep every rating already given (AC-96).
- The session shall end when the chosen number of cards has been rated, and shall show a **summary**: total reviewed plus the count of each rating (AC-43).
- A review card transition must complete within 300 ms (NFR20).

**The card**

- **Before reveal** the card shall show only the media half playing the saved moment, the session progress, and **"Show answer"** — no phrase, no translation, no video title (AC-92).
- The media half shall play the card's moment through the review card's **own embedded YouTube IFrame player**, mounted via the backend-served relay page (DD-27, CON-05), so a session may mix cards from different videos with **no navigation and no page reload** (UN-64, AC-95). The host page's own player shall be paused while the session plays, so two audio streams never overlap.
- The moment is a **segment, not the rest of the video**: on card open it plays **once** and the player then **pauses**. **Play again** plays the segment once more and pauses again; **Loop** repeats it with a silent gap until switched off, and switching it off resumes rather than stranding the player paused. This is the same model as the capture popup, the strip pill and the deck (T-53) and shares their implementation, so the four surfaces cannot drift apart.
- The segment is the **saved phrase**, not the caption line it sat in: the phrase's spoken end is captured at save time (when per-word timing can place it) and stored on the card, because a card replayed from another video has no transcript to consult. A card saved without one — captured before the field existed, or from line-level captions — falls back to the project's shared end-of-segment seam and its captionless span (T-66).
- **After reveal** the card shall additionally show the phrase, its stored translation, "video · timestamp", and the four rating buttons **Again / Hard / Good / Easy**, each labelled with the interval that choice produces (AC-92).
- **Again** reschedules the card for re-review within the same session and lowers the easiness factor; **Hard** grows the interval slowly; **Good** grows it as scheduled; **Easy** grows it faster (AC-17).
- **Fallback floor.** If the video is unavailable (deleted, private, embedding refused), the relay or the player fails to become ready within its timeout, or the browser is offline, the card shall fall back to **phrase text only** with no playback; reveal and rating are unaffected (AC-18, UX-DR-22). A card that falls back mid-session shall not end the session.

**Sync (registered users)**

- A rating shall be applied to the local card **first**; the confirmation and the next card never wait on the network (NFR7).
- The rating shall then be queued in the outbox and sent to the backend as a **review** operation; while offline it stays queued and is retried on reconnect, so no rating is lost (AC-93, NFR8, FR40).
- **Conflict resolution is last-write-wins by rating timestamp**, applied identically on both sides: the backend stores an incoming rating only if it is newer than the stored one, and a hydration keeps the local SRS state of any card whose local rating is newer than the cloud's (AC-94, DD-26).
- Review shall work fully offline from the local cache: the queue, the schedule and the ratings are all computed and stored locally (UN-25, AC-93).

### 4.18 Extension on/off switch

The system shall carry a **profile-wide enabled state**, switched only from the browser-toolbar action, from which every SayAgain surface and the toolbar indicator are derived (UN-66, DD-31).

- The state shall default to **on**, so installing and enabling the extension starts it working on YouTube with no first click (AC-97).
- The **browser-toolbar action is the only control**. There is no on/off switch in the in-page settings window, and the state is not per tab, per video or per site — it is one state for the browser profile.
- Switching it off shall remove every SayAgain surface from **every open YouTube tab** — the rolling strip, the control-bar pill and Cards button, the cards panel and its edge tab, the capture popup, the player banners, the first-capture hint and the review sheet — **without reloading the page and without moving playback** (AC-98).
- While off, a YouTube page shall be YouTube's own: **no SayAgain stylesheet remains in the page**, YouTube's captions are visible and behave normally, and a page opened while off shall never show a SayAgain surface even momentarily (AC-98).
- Switching it back on shall restore the surface the tab's **current** URL deserves — even if the tab was navigated while it was off — with the cards panel in the open/closed state the user left it (AC-98). Both directions shall complete within **one second on a tab that has finished loading**; a tab still loading is served by the readiness gate of §4.16 instead.
- The action shall be **clickable from any tab, not only a YouTube one**: the click writes the state and never inspects the active tab, so clicking it from any page flips the switch and every open YouTube tab reacts identically (AC-98).
- The **toolbar action shall show the state**: off — an `OFF` badge over the extension icon plus a tooltip saying it is off; on — no badge and a tooltip saying it is on. The indicator shall be correct after a browser restart and after the background worker has been suspended and revived (AC-99, UX-DR-23).
- The state shall **persist across browser restarts** and shall be stored on the device only: it is not part of the user's cloud profile and is not synchronised between devices, because it is a property of this browser and not of the account (A-22).
- Switching it off shall **destroy nothing** — no sign-out, no card deleted, no setting reset — and signing out shall not switch it back on (AC-100).
- **Deliberate fence:** the background worker keeps running while off. Card sync, the outbox flush and translation retries continue, because "off" means the YouTube page is clean, not that the extension is uninstalled; stopping them would risk a saved card never reaching the cloud.

### 4.19 Anonymous product analytics

The system shall count how the product is used and how often it fails, in a form that carries **nothing about the person and nothing about what they watched** (UN-67, FR42, A-23, DD-32).

**The closed event list.** Exactly eleven events exist, and nothing that is not on this list is ever sent:

| Group | Events |
|---|---|
| Use | `session_started` |
| Capture | `phrase_selected`, `phrase_saved`, `phrase_replayed` |
| Review | `review_session_started`, `review_card_rated`, `review_session_completed`, `review_session_abandoned` |
| Reliability | `subtitles_unavailable`, `subtitle_conflict_detected`, `error_occurred` |

- The event names are a **closed union** in `packages/shared`; the client seam accepts nothing else and the backend rejects nothing else. Adding a twelfth event is a code change in one file, reviewed as one.
- `session_started` is a property of the person, not of the page: the extension remounts on every video change, so one is raised only when the last activity was more than 30 minutes ago (DD-32).
- `error_occurred` carries a `code` from a **fixed enumerated list** and never a message. Free text and `Error.message` are forbidden outright, because today's error text carries card ids and URLs.

**When each event fires, and what it carries.** A count whose firing rule is not written down is a number nobody can read: the difference between *"people replay their saved phrases"* and *"people replay the caption line under the video"* is not in the data, it is in this table. Each row states when the event is raised, **the case it must not be raised for**, and its properties — and the property lists are **exhaustive**, because anything not named for that event is dropped by the allowlist below. Every "must not" here is a miscount that was actually built and caught (DD-32).

| Event | When it fires — and when it must **not** | Properties |
|---|---|---|
| `session_started` | Once per **period of use**: when an event arrives from a surface-declaring context and the last recorded activity was more than 30 minutes ago. **Not once per page** — the extension remounts on every video change, so a ten-video evening is **one** session and not ten. A context that declares no surface cannot open one, so a background sync failure never looks like a person using SayAgain. | `surface` (`watch` \| `dashboard`), `days_since_install` |
| `phrase_selected` | When a person selects subtitle text and the capture popup opens — on YouTube's own caption line **and** on our rolling strip alike. **Not when a saved card is reopened from the deck**: the popup that appears there is a replica of a card that already exists, which is a **replay, not a selection**. | `source` (`native` \| `strip`), `word_count`, `has_per_word_timing`, `native_language_set` |
| `phrase_saved` | **Once per card that actually reaches storage**, raised where the local write succeeds rather than by the container that asked for it. **Not once per attempt**, **not again when the card later syncs to the cloud**, and **not once per card during the bulk upload at first sign-in** — that upload is one sign-in, not hundreds of saves. | `word_count`, `had_translation`, `translation_lang`, `precise_timing`, `deck_size_after` |
| `phrase_replayed` | Once per replay **a person starts**, naming the surface it came from. **Not for the review card's automatic first play** — that is the sheet opening, not somebody asking to hear it again. `strip_line` replays a **caption line rather than a saved phrase** and must stay distinguishable, so it can never inflate how often saved phrases are replayed. | `surface` (`capture_popup` \| `capture_loop` \| `deck_same_video` \| `deck_cross_video` \| `strip_line` \| `review_card`) |
| `review_session_started` | When a session **actually begins**. **Not when the start screen opens**, and **not when the sheet lands on "all caught up"** — nothing was reviewed in either case. | `cards_overdue_count`, `days_overdue` — the most overdue card in the queue, in **whole days floored** and floored at zero, so a card twelve hours late is `0` and not `1` (DD-32) — `session_size` |
| `review_card_rated` | Once per rating given, including a second rating of a card that came back inside the same session. The four real ratings, never three. Carries **no card id and no phrase**. | `rating` (`again` \| `hard` \| `good` \| `easy`), `reps`, `interval_days_after`, `position_in_session` |
| `review_session_completed` | When the summary is reached. The four-way breakdown travels as **four flat numbers, never a nested object** — a nested `tally` has no legal representation and would be dropped in full. `cards_rated` is **distinct cards finished**, not ratings given (DD-32). | `cards_rated`, `tally_again`, `tally_hard`, `tally_good`, `tally_easy` |
| `review_session_abandoned` | When a session ends **without** the summary being reached. **Closing the summary is not abandoning** — a sitting raises one of these two events and never both, or started ≫ completed with no way to tell why. Two known departures are named rather than hidden: a page **reload** aborts a session with no teardown and therefore raises nothing at all, and a rating still being written when the sheet is closed can raise the completion afterwards on a sitting already counted as abandoned (`DW-92`). | `cards_rated`, with the same meaning as above |
| `subtitles_unavailable` | On the **settled verdict** that a video has no usable subtitles — the state behind the "No subtitles here" notice. **Not the in-flight guess** while attempts are still running. | `reason` (`no_tracks` \| `attempts_exhausted`), `waited_ms` |
| `subtitle_conflict_detected` | **At most once per video** for `asr_track_mismatch` — several ASR tracks exist and none could be matched to the audio playing, so the captions drawn may not be the language spoken. **At most once per document** for `foreign_mutation` — the enabled flag reads on and our subtitle stylesheet is gone from the page, the signature of something outside the extension overriding us. The `kind` is **constructed on our side and never taken from the message that announced it**, because that channel is writable by any script on the page. **Not raised for our strip host going missing**: YouTube tears that subtree down on every ad and every navigation and our own observer re-attaches it, so it would fire constantly and mean nothing (T-67). | `kind` (`asr_track_mismatch` \| `foreign_mutation`) |
| `error_occurred` | On a real failure, carrying **a code and never a message**: the UI failing to mount, YouTube no longer announcing navigation, a save, a delete, an outbox enqueue, a sync pass or the sign-in merge failing, the review player dropping to text-only, a backend contract mismatch. **One code per reason** — the review player's several ways of failing are distinct codes, not one code carrying a reason string, or the distinction is unrecoverable. | `code`, from the closed list whose single definition site is `ANALYTICS_ERROR_CODES` in `packages/shared` and which is deliberately not copied here |

**The property allowlist is what enforces "no content".** A table in `packages/shared` names every property every event may carry. Anything not named there for *that* event is dropped **before the event leaves the calling context**, and dropped again by the backend on a route that is public and therefore cannot trust its caller. This — not the discipline of whoever adds the next event — is what makes the following true:

- No phrase text, no translation, no video title, no video id, no video URL, no page URL, no referrer.
- No email, no Supabase user id, no access token. (The ingest route is unauthenticated by design, so the request carries no token to leak.)
- No autocapture, no session recording, no page views, and nothing that reads the DOM — the extension's own shadow DOM renders the phrase text and the video title, so a blanket capture would exfiltrate precisely what the two lines above forbid.
- A string value longer than the shared length cap is dropped whatever its key, so a phrase pasted into an allowlisted enum field does not survive either.

**Identity is a device-local random id.** A random v4 UUID is minted once on this device and stored in its own local item. It is **not derived from the account** — not from the email, not from the Supabase user id, not from anything else about the person — it is **never linked to an account**, it is **not part of the cloud-synced settings record**, and it is **not cleared by signing out**: signing out is a statement about an account, and this id is not about an account.

**The environment stamp.** Every event carries an `environment` value (`dev` | `prod`), **stamped by the backend from its own configuration**. The client cannot set it, cannot influence it and cannot forge it — a stamp a caller can forge is not a separation. It exists because a free analytics organisation is limited to one project, so hand testing and real usage share one dataset and analytics events cannot be selectively deleted; splitting into two vendor projects later must then require no code change, only a different key on the production service.

**Transport.** Events reach the analytics vendor only through our own backend (A-23, FR42). Nothing analytics-related contacts a third party from the browser, no vendor SDK and no vendor key enters the extension bundle, and **no new browser permission or host is requested** — the built manifest's `permissions` and `host_permissions` are identical to the release before this feature. Whether analytics is configured at all is a **backend-only** state: the ingest route answers the same success either way, so the client cannot tell, does not branch on it and does not retry into a hole.

**The queue has exactly one writer.** The durable queue that holds events between raising and sending is written by the **background worker and by nothing else** (AC-110, DD-32). Every other context — a content script, the auth page — raises an event by sending the worker **one message**, and the worker appends it; from the worker itself the seam appends directly, because the worker *is* the writer. This is a requirement and not an implementation note: the storage it runs on offers no compare-and-set and the drain removes sent events **by position**, so a second writer holding a stale copy of the whole queue can put already-sent events back on disk to be sent again, or erase one just raised. The **session window is decided in that same single place**, driven by the shape of the message rather than by who sent it: a message that declares the surface it came from may open a session, a message that declares none cannot — which is what makes it structurally impossible for a background failure to look like a person using SayAgain.

**Delivery is lossy and at-least-once, and duplicates are removed by the vendor.** It is **lossy** by design — the queue cap, the seven-day age limit, an unconfigured backend and a vendor rejection all discard (T-68). It is **at-least-once** because the client drops a batch only on the backend's success answer, and that answer can be lost on the way back or arrive at a browser that is killed before it dequeues, so a batch already accepted is sent again. That resend is correct and is not prevented: dropping on an ambiguous answer would lose events in exactly the same window. What removes the double count is a **stable per-event identifier, minted when the event is created and stored on the queued event**, so a resend carries the identical value and the vendor discards it (AC-106, DD-32). The de-duplication is therefore the vendor's, and holds only as far as theirs does (T-70).

**Nothing here may ever be visible to the user.** Every failure path — the backend unreachable, the key wrong, the vendor rejecting the payload, the queue full — is silent and changes nothing about what the extension does. A save still saves and a replay still replays. Events survive the background worker being evicted — the browser **wakes the worker in order to deliver the message**, and the worker writes the event to storage before anything is sent. Eviction survival and page-teardown survival are not the same promise, and only the first is made: a page destroyed in the milliseconds between raising an event and the worker receiving the message loses that one event (AC-106). The queue that holds them is **bounded and lossy at the oldest end**, so telemetry can never grow into the user's storage quota to preserve itself (T-68).

**The goodbye page.** Removing the extension opens a page served by our own backend whose address carries the install id **in its fragment** (`#id=…`) and nothing else. A fragment is never sent to a server, so **opening that page never tells us which installation it was**: the install id reaches us only in the body of the answer, and only if the person chooses to answer. A request for `/goodbye.html` therefore carries no `id` at all. It asks **one** question about why, from a **closed set of answers**, thanks the person and stops. It has no email field, no free-text box and no identifying question anywhere — the closed answer set is the enforcement, not a courtesy: a route that cannot receive prose cannot receive a leak. It renders on a phone, and it carries its own Content-Security-Policy rather than the review relay's (UX-DR-24, AC-108).

**Deliberate fences, stated rather than left unsaid:**

- **There is no opt-out toggle in this stage.** What the user gets instead is complete disclosure — the store listing's data-disclosure answers and the privacy policy, both of which must name the event list, the random id and the recipient before this ships (`docs/store/listing.md`). A toggle is not obstructed by this design: one flag consulted inside the single client seam would switch every call site at once.
- **A code says what broke, never why.** Counting exists; diagnosis does not. An unanticipated failure mode needs a new code and a release before it can even be counted (`considerations.md` T-18).
- **The transport is lossy, and every number it produces is a floor.** A sustained outage silently shortens the record rather than delaying it, and nothing reports how much was dropped (T-68). It is **not** at-most-once: an accepted batch whose success answer was lost is sent again, and what keeps that from double-counting is the vendor matching the stable per-event identifier — not any receipt of our own.
- **A review session's end cannot be joined back to its own start.** No event carries a session identifier, so `review_session_completed` and `review_session_abandoned` stand alone: nothing joins them to the `review_session_started` that opened the same sitting, and `session_size` lives only on that start event. This is why the count on both end events is **distinct cards finished** rather than ratings given — it is the number nothing else can supply, whereas ratings given is already the sum of the four per-rating tallies on the same event (DD-32).
- **`sync_pass_failed` counts only a sync pass that *threw*, never the ordinary failed pass.** The commonest way a pass fails is the user being offline with something waiting to go to the cloud: every operation takes a network error, the pass reports itself as partially done and nothing throws. That case is deliberately **not** counted, because the sync alarm re-wakes the worker every minute while it lasts and each wake is a fresh worker — so the per-code error budget resets with it and bounds nothing, and a signed-in user on a train would fill the whole event queue with one code inside a few hours, dropping every real event to make room. Counting it properly needs the sync pass to report *why* it failed, which is a change to the sync contract rather than to instrumentation. Until then `error_occurred`'s sync figure reads far lower than the number of failed syncs, and must not be read as "how often sync fails".
- **CON-06 is satisfied by carrying no user data at all**, not by asking for consent: no phrase, no page, no account attribute and no identifier derived from the person is transmitted. Whether a purely random per-install identifier nonetheless requires a consent step in some jurisdiction is a legal call outside this document's scope, and is flagged for that decision in `docs/store/listing.md`.

### 4.20 Starting up in tabs that are already open

The system shall start working in the YouTube tabs a user **already has open** when the extension is installed or updated, without a page reload (UN-68, FR43, A-24, DD-34) — and shall refuse to install at all on a Chrome too old to run it (AC-112, DD-35).

- On **install** and on **update**, the extension shall inject its page code into every open tab whose address its content scripts match, so that within a couple of seconds of the user switching to such a tab the subtitle strip and the cards tab are present and a phrase can be captured — **the same as on a freshly opened video, and with no reload and no change to playback position** (AC-111).
- A tab that is **not** a YouTube tab shall be untouched, and no extension page (the auth page, the upgrade page) shall be affected.
- After an update there shall be **exactly one** SayAgain user interface in the page: the interface built by the previous version shall be removed together with everything it put into the page, so YouTube's own captions are never left hidden with nothing drawn over them (AC-111).
- The **default of the on/off switch does not change** — it stays on (§4.18, AC-97). The switch and this section answer different questions: a tab that never received the extension's page code has nothing in it that listens for the switch, so no default and no click could have reached it. Activating the tab is what gives the switch something to talk to.
- The extension shall declare the **minimum Chrome version it can actually run on**, so a browser below it shows *Not compatible* in place of the Install button rather than accepting an extension that would then do nothing. The declared floor is derived from the browser features the bundle uses, not chosen — **including the features its libraries use**, which are invisible to a reading of our own code and constrain the floor identically; the built bundles are therefore checked against the floor they declare, on both engines (NFR18, AC-112, DD-35).
- **Re-enabling the extension from the browser's own extensions page IS covered** — turning it off and back on there brings an already-open tab back without a reload, exactly as an install or an update does. *(Until 2026-08-07 this line was a deliberate fence claiming the opposite. It was wrong for a reason worth keeping: the product's own off switch being the toolbar (§4.18) does not stop a person reaching for the browser's, and the first person handed the build did. The trigger is no longer the install event but the first worker start of an **enable session**, which the browser's own session storage identifies — DD-34.)*
- **Second deliberate fence, and the one a real person is more likely to meet:** a tab that was **part-way through loading** at the moment of the install or update is **not** activated and stays inert until it is reloaded. Such a tab is skipped on purpose, because injecting into it can destroy the content script the browser had already placed there and leave the tab with nothing at all — and the browser reports no way to tell "started loading after the install", which the browser will serve, from "started loading before it", which it will not (DD-34). Skipping forgoes an improvement; injecting can take away a working page, so the uncertainty is resolved towards doing nothing.

---

## 5. Non-functional Requirements

This section is the **definition site for the NFR ids** cited across `epics.md`, the story files, and the design documents. NFR1–NFR18 carry the numbering established during epic planning; NFR19 was added by the redesign pass; NFR20 by the spaced-repetition-review pass (Epic 12); NFR21 by the translation-cost batch (DD-36).

### Performance
- **NFR1:** The capture popup must appear within 500 ms of text selection.
- **NFR2:** When hover-to-pause is enabled, the video must pause within 300 ms of the cursor entering the subtitle area.
- **NFR3:** Same-video replay must complete (seek + playback begin) within 1 second.
- **NFR4:** Translation must appear in the capture popup within 500 ms for a cached result and within 2 seconds for a fresh request. A loading indicator must be shown while the request is in flight.
- **NFR5:** The content script memory footprint must not exceed 50 MB during a typical YouTube session.
- **NFR6:** All sync and translation API calls must be non-blocking; no background network request may freeze the extension UI.
- **NFR19:** Steady-state karaoke highlighting (§4.13) must not introduce visible jank and must keep the content-script memory within the ≤50 MB budget (NFR5) on a long (1-hour) video.
- **NFR20:** A review card transition (§4.17) — rating accepted until the next card is on screen and its moment begins to load — must complete within 300 ms. Buffering of the embedded player's video is exempt, but a loading state must be shown immediately.

### Reliability
- **NFR7:** The save confirmation must not be shown until the local storage write (for anonymous users) or the local cache write completes successfully. Cloud sync is fire-and-forget and must not block the confirmation.
- **NFR8:** If cloud sync is unavailable, the extension must continue to function fully using local storage; sync resumes automatically when connectivity is restored, with no local changes lost.
- **NFR9:** When a network-dependent action fails, the extension must surface a non-blocking message and preserve the user's data locally; an error must never block phrase capture or replay. In particular, if the translation service is unavailable, the extension must still allow phrase capture and save; the translation is filled in automatically when the service recovers (§4.6, FR15).
- **NFR10:** The system must never assert that a video has no subtitles until it knows so. While a transcript has not arrived but may still arrive, the caption layer must show the **neutral waiting placeholder** (§4.13) and both the cards-panel footer and the player banner must withhold the "No subtitles here" wording. Once the answer is known — the video positively reports no caption tracks, or the caption-activation attempts run out — the system must surface it in **both** the cards-panel footer ("No subtitles here") **and** a player banner ("No subtitles here — turn on subtitles to save phrases", §4.12); it must not shimmer indefinitely either. The shared condition is what **holds both surfaces back**, so neither may accuse the video while the other is still waiting — that is the invariant, and it is one-directional. The two are not otherwise in lockstep: the banner carries its own short settle delay before it may appear at all, and it can be dismissed for the rest of that video, so it may lag the footer by a few seconds or be absent while the footer still shows the wording. Both are deliberate (a banner that flashes on every video is worse than a quiet one; a notice the viewer has closed must stay closed), and neither breaks the invariant above. *(Pre-redesign wording — "the sidebar must display a 'Subtitles not detected' message" — is superseded by these two surfaces; the "only when known" qualification was added after the message was found accusing videos that carried dozens of caption tracks.)*
- **NFR11:** The extension must handle YouTube DOM changes and SPA navigation without crashing; graceful degradation applies per the VideoPlayerAdapter failure contract (dd.md).
- **NFR12:** All existing phrase cards must remain accessible after an extension update; schema changes must be handled via ordered idempotent migrations without data loss.

### Security
- **NFR13:** User credentials and auth tokens must not be stored in plaintext. Auth tokens must be stored in `chrome.storage.local`, owned by the background worker, and never accessible to page JavaScript.
- **NFR14:** All cloud data in transit must use HTTPS. The translation API key must never be embedded in client-side code; translation calls must be proxied through the backend.
- **NFR15:** All user-generated content (phrase text, video titles) must be rendered as plain text, never as HTML, to prevent XSS injection into the YouTube page.
- **NFR16:** The extension must request only the minimum browser permissions necessary. Everything above `storage` and `alarms` is named with what forces it, so the list cannot grow unnoticed: `identity` for the Google OAuth web-auth flow (DD-05), and `scripting` to activate YouTube tabs that were already open at an install or update (§4.20, CON-10, DD-34). Neither carries a user-facing permission warning, which is what lets an update install itself without re-acceptance.
- **NFR17:** The user must be informed that selected phrase text is sent to a third-party translation service; this must be disclosed in the privacy policy.
- **NFR21:** The backend must bound what an unauthenticated caller can make us spend at the translation vendor. `POST /translate` must enforce a **daily character budget of our own**, counted against real vendor calls only (a cache hit costs nothing), shared across every backend instance and surviving a restart, and it must be impossible for concurrent requests at the edge of that budget to exceed it. Once the day's budget is spent the vendor must not be called; the request answers with the existing `translation_unavailable` contract, so the user-visible behaviour is the one NFR9 and FR15 already define — the card saves as `pending` and is filled by a later retry (AC-59). No new user-visible state is introduced by this requirement. The budget is configuration, not a constant in code, and the day boundary is UTC. *(Added 2026-08-09, DD-36. The endpoint had been public and paid since Story 2.1 with no bound on spend at all: the "vendor-side spend cap" this specification and the design document both named cannot be configured low enough to be one — DW-99.)*

### Compatibility
- **NFR18:** The extension must function correctly and identically on Chrome (MV3, desktop, minimum version **111**) and Firefox (**MV3**, desktop, minimum version **128**), with **two declared exceptions and no others**: product analytics is opt-in on Firefox and absent below Firefox 140 (CON-13), and Firefox's host permissions stay user-revocable after install (CON-12). Both are imposed by the platform, not chosen — neither is a feature difference a learner would meet in normal use. Safari, Firefox for Android, and mobile browsers are out of scope for MVP.
  *(**Corrected 2026-08-06, DD-35.** The Chrome floor previously read "minimum version 88" and was never declared in the manifest at all, so it was neither true nor enforced. 88 was the MV3 floor and predated the `world: "MAIN"` timedtext sniffer (§4.13), which Chrome honours in the `content_scripts` key only from **111** — below that the sniffer's script is not injected, so the extension installs, looks installed, and has no transcript to show on any video. The floor is 111 because of that one manifest key; DD-34's retro-injection needs only Chrome 95 and does not raise it. It is now declared as `minimum_chrome_version`, so a browser below it cannot install rather than installing and being inert. Chrome 88–110 is deliberately dropped — `considerations.md` T-73.)*
  *(**Corrected 2026-08-05, DD-33.** This requirement previously said "minimum version 109" and was stated as though it were being met. Neither half was true: no command in the repo produced a Firefox artifact at all, and 109 was a placeholder that predated the `world: "MAIN"` timedtext sniffer (§4.13) — which Gecko supports only from **128**, and without which there is no transcript, no rolling strip and no per-word capture. The floor is 128 because of that one constraint; the MV3 pin is what keeps `browser.action` present. Firefox 109–127 is deliberately dropped — see DD-33 and `considerations.md` T-72.)*
  - **Two Firefox-only differences are permitted and are not defects.** The store name is shortened for the Firefox listing only (AMO caps it at 45 characters), and product analytics (§4.19) does not send on Firefox until the user grants the `technicalAndInteraction` data-collection permission, which Mozilla forbids an extension to require. Everything a learner does — capture, strip, replay, deck, review, sync, sign-in, billing — behaves identically on both engines.

---

## 6. Acceptance Criteria

| ID | Criterion |
|---|---|
| AC-01 | Selecting text in an active subtitle (native caption line or rolling strip) triggers the capture popup within 500 ms. |
| AC-02 | Pressing Replay seeks the player to the phrase timestamp (±1 second) and resumes playback. |
| AC-03 | Pressing Save stores the phrase with its translation, source video, the exact moment it was spoken, and the save date. |
| AC-04 | The saved phrase list displays all saved cards in reverse-chronological order. |
| AC-05 | Clicking a saved card in the cards panel navigates to the video at the correct timestamp and plays it. |
| AC-06 | Deleting a phrase card removes it permanently from storage. |
| AC-07 | The capture popup does not block video controls and can be dismissed with a single click or Esc. |
| AC-13 | When hover-to-pause is enabled, hovering over the subtitle area pauses the video within 300 ms. |
| AC-14 | Moving the cursor away from the subtitle area resumes playback from the paused position. |
| AC-15 | When the 100-card limit is reached, the Save action is disabled and the limit is shown in three coordinated places — the capture popup (Save dimmed + quiet "You've saved 100 cards" + Go Pro), the cards-panel footer (amber + Go Pro), and a player banner (amber + Go Pro). Play again and Loop stay active. |
| AC-16 | A review session presents due cards oldest-due first and plays the source video moment automatically on card open. |
| AC-17 | The four ratings produce distinct scheduling outcomes: Again brings the card back inside the same session and lowers the easiness factor; Hard grows the interval slowly; Good grows it as scheduled; Easy grows it faster than scheduled. Every rating writes a new due moment onto the card. |
| AC-18 | If the source video is unavailable, embedding is refused, the player does not become ready within its timeout, or the browser is offline, the review card displays phrase text only without attempting playback; reveal and rating still work. |
| AC-20 | Signing in for the first time uploads all local storage cards to the user's cloud account. |
| AC-21 | First-sign-in upload skips cards that already exist in the account (the same phrase from the same video moment); no duplicates appear. |
| AC-37 | Settings are accessible from the cards-panel header (gear) while watching a video, opening as a centered in-page window over a dimmed background. |
| AC-38 | Settings changes take effect immediately without a page reload. |
| AC-39 | Settings persist across page reloads and browser restarts. |
| AC-41 | The review session start screen shows the number of cards due and a −/N/+ session-size stepper clamped to [1, due], pre-filled with the default session size (20, capped by the due count). *(Narrowed from target: a configurable daily review limit and the per-day cap of target AC-42 are deferred — T-63.)* |
| AC-43 | On session completion a summary shows the total number of cards reviewed and the count of each rating given (Again / Hard / Good / Easy). |
| AC-48 | On first phrase selection with no native language configured, the extension prompts the user to choose the translation language from the searchable supported list (type to filter), presented as a "Choose your language" window over the video, before the capture popup shows a translation. Close/Esc must not trap the user. No automatic detection or pre-fill. |
| AC-49 | The capture popup displays an automatic translation in the configured native language within 2 seconds of selection (within 500 ms when cached), with a loading indicator while in flight. |
| AC-50 | A user can sign up and sign in with Supabase authentication; after sign-in, cards load from the cloud account. |
| AC-51 | Subscribing via the Stripe Payment Link (while signed in) removes the 100-card limit for the account after the webhook confirms payment. A signed-out user invoking Upgrade is routed to sign-up / sign-in first. |
| AC-52 | A signed-in user stays signed in across token expiry without re-entering credentials; the extension signs the user out only on explicit Sign out or an unrecoverable session. |
| AC-53 | When a subscription ends, the account reverts to the free tier; existing cards remain viewable and new saves are blocked while over the 100-card limit. |
| AC-54 | A subscribed user can open the Stripe Customer Portal from the extension and cancel the subscription there; once the cancellation webhook is processed, the account reverts to the free tier per AC-53. |
| AC-55 | A user who signed up with email and password can request a password-reset code by email and set a new password by entering that code, after which they can sign in with the new password. |
| AC-56 | A user can sign up and sign in with Google; after sign-in, cards load from the cloud account exactly as for an email/password account. |
| AC-57 | An email/password sign-up cannot sign in until the code from the confirmation email is entered; the first-sign-in local→cloud upload runs only after that first confirmed sign-in. |
| AC-58 | The "Current video only" toggle filters the cards panel to cards from the current video and updates automatically when the user navigates to a different video. |
| AC-59 | A card saved while translation was unavailable (`pending`) shows a pending indicator and is automatically filled with a translation, in the language stored on the card, once the service is reachable again. |
| AC-60 | For a registered user, a settings change (native language, hover-to-pause) is persisted to the cloud and is reflected after signing in on another device. |
| AC-61 | For anonymous and free registered users, the cards panel displays the number of saved cards remaining before the 100-card limit, and the count updates as cards are saved or deleted. |
| AC-62 | When hover-to-pause is turned off in settings, hovering over the subtitle area does not pause the video; turning it on restores the pause-on-hover behavior. |
| AC-63 | On a fresh install, hover-to-pause is **On by default**. |
| AC-64 | The first-capture hint appears once on first playback, can be dismissed, and never reappears after the first save or dismissal; it leaves no permanent UI at rest. |
| AC-65 | The capture popup exposes Play again, Loop, Save, and Dismiss; Loop replays the phrase repeatedly until stopped. |
| AC-66 | With no native language set, the capture popup shows a "Choose language" chip in place of the translation; tapping it opens the language picker; the user can still save the card. |
| AC-67 | A card saved before a language was set shows "Set language to translate" and is filled with a translation once the language is chosen. |
| AC-68 | The player banner shows the no-subtitles / limit / offline / saved states with the correct color; the "saved" banner auto-hides after ~2 s; the no-subtitles banner is text-only (no "turn on CC" button). |
| AC-69 | The cards panel slides in over the video (and over page recommendations on a full watch page), takes no permanent layout space, and is opened/closed from a control-bar Cards button that shows the card count. |
| AC-70 | The cards-panel footer status follows the priority limit → no-subtitles → offline. |
| AC-71 | Icon buttons in the capture popup pill, the control-bar pill, and the cards-panel header show an instant styled label on hover — below the button on mid-player surfaces, above it on the bottom control bar (below in the narrow placement, DD-15) — with the native `title` tooltip kept as the accessibility baseline. |
| AC-72 | The upgrade page shows a single primary CTA that reflects guest / free / Pro state. |
| AC-73 | The rolling subtitle strip shows the current line sharp with dimmed neighbors, highlights the current word (line-level on manual captions) as it is spoken, lets the user scroll/click back through history, and offers a "back to now" control that turns to the accent color when scrolled off the live line. A phrase can be selected directly from the strip to open the capture popup. |
| AC-74 | The native caption line is hidden only while the strip has live data; when the caption track is missing, not json3, or absent, the native captions remain/return and the strip is never shown blank or frozen (never worse than native). |
| AC-75 | Non-current (history/upcoming) strip lines sit on a fully opaque black plate — computed background `rgb(0,0,0)` with no element-level opacity below 1 — while the dimming-with-distance look is preserved by fading the text alpha only; the current line stays visually distinct (sharp, larger, solid black). |
| AC-76 | Same video: clicking a saved card in the cards panel replays its fragment once and opens the capture popup prefilled with the card's phrase and stored translation in the saved (green-check) state, issuing no translate request. |
| AC-77 | Cross video: clicking a saved card navigates to the card's video at its moment; after the page loads — and after any pre-roll ad and YouTube's hydration remounts — the same prefilled popup opens automatically (and stays) and the fragment plays once, issuing no translate request; the handoff is one-shot — a subsequent plain reload of that video does not reopen the card. |
| AC-78 | While the capture popup's fragment is replayed or looped on a per-word (ASR) transcript, the word being spoken is highlighted inside the popup with the warm-sand karaoke pill, advancing word-by-word; during the loop's silent gap the pill rests on the phrase's last word (the shadowing beat); when fragment playback is not active — including after a replay's end-of-fragment pause — no highlight is shown; with no per-word match the plain phrase is shown and no highlight appears. |
| AC-79 | Page-level surfaces (cards panel, dashboard panel, settings opened on the dashboard) render light when YouTube's root element has no `dark` attribute and dark when it does; flipping YouTube's theme while a surface is open re-colors it live, with no remount, reload, or user-facing theme setting. |
| AC-80 | Over-video surfaces (rolling strip, capture popup, control-bar pills/Cards button, in-player deck, player banner, first-capture hint, first-run language window, and the settings window on a watch page) stay dark in both YouTube themes; the auth and upgrade tab pages stay dark. |
| AC-81 | On `www.youtube.com` **or bare `youtube.com`** pages without a watch player (home feed, search, channels, feeds — not `/watch`, and not `/shorts`, `/embed`, `/live`, **`/live_chat`, `/live_chat_replay`**, and not any other subdomain, `music.` and `m.` included), a right-edge tab shows the cards icon with the compact count, stays accent-blue in both themes, is present even at 0 cards (no number rendered at 0), and opens/closes the cards panel. |
| AC-82 | The compact count formats as: exact below 1 000; `1.2k` (one decimal, `.0` dropped) for 1 000–9 999; `15k` (rounded thousands) for 10 000–999 999; `1.2m` from 1 000 000. Compact is used only on the dashboard tab — the panel and the control-bar badge keep the full number. |
| AC-83 | The dashboard panel is the watch-page cards panel minus the "Current video only" filter; **playing a card from it produces the same arrival as playing one from the watch-page panel — the full cross-video behaviour of AC-77, not merely a navigation: the card's video opens at its moment, and after the page loads and any pre-roll ad the same prefilled popup opens by itself and the fragment plays once and then pauses, with no translate request**; the gear opens settings without a player; **the panel's open state is the SAME state as the watch-page panel's — one switch, not two: opening it on either surface shows it already open on the other, closing it on either closes it on both — and it persists across reloads and SPA navigation.** *(Reversed 2026-08-01, DD-30. This clause previously required the two to be **independent**, on the reasoning that a deck left open on a watch page must not surprise-open over the home feed. That reasoning rested on a false premise — the deck does not cover the player; on a watch page it occupies the right-hand column where YouTube lists suggested videos — so the harm it avoided was not real, and what remained was two switches for one thing.)* |
| AC-84 | While a YouTube page is still loading and its surface signal is not yet present, no SayAgain surface is attached to the page; the surface mounts once the per-surface signal appears (watch: player root; no-video: rendered masthead), or on `document.readyState = 'complete'`, or at a 5-second hard ceiling — whichever is first — so the UI always appears within 5 seconds and never before YouTube's own UI for that page. (UN-62, DD-20) |
| AC-85 | On a watch page that mounts with no player present yet, "Subtitles not detected." is shown only after a ~4-second settle grace still finds no player, and is cleared automatically if a player subsequently appears; it never persists for the rest of the session. (UN-62, DD-20) |
| AC-86 | Navigating between two `www.youtube.com` pages without a video keeps the dashboard right-edge tab mounted across the navigation (no teardown, no blink); a watch page whose URL only churns during hydration (same `?v=`) keeps its app mounted too (an auto-opened deck replica does not flicker); only a navigation to a **different** video does the full per-video remount. (UN-62, DD-20, DD-19) |
| AC-87 | While an ad is playing, subtitle text in the player is not selectable, a drag-selection over it does not open the capture popup, and hovering the subtitle area does not pause the video; when the ad ends all three behave normally again. A capture popup already open when the ad started remains open. (UN-63, DD-21) |
| AC-88 | While an ad is playing, pressing Play on a saved card for the currently-open video defers the seek until the ad ends and then plays the fragment; cross-video card play is unaffected (it already lands after any pre-roll ad, AC-77). (UN-63, DD-21, DD-17) |
| AC-89 | In-page navigation is driven by YouTube's own navigation announcement, so a real navigation is acted on once and same-video URL churn is not acted on at all. If that announcement stops arriving, navigation still works off the URL watchdog: the destination surface mounts within ~3 seconds and the extension logs one console warning per page. (UN-62, DD-22, FR33) |
| AC-90 | Playing a saved card for a different video **from a watch page** moves to that video without reloading the page — no white flash, no cold page start — and the destination **begins at the card's moment** instead of playing its opening and jumping forward a moment later. The card is reopened as before (AC-77). If YouTube's router does not accept the request, the previous full-reload behavior happens instead, with the same end state. Playing a card from a no-video page (the dashboard deck) continues to load the destination page normally, since only a real page load makes YouTube apply the `?t=` moment. (UN-62, DD-23, T-10, FR34) |
| AC-91 | The cards-panel header (watch page and dashboard) carries a review control — an icon with a badge showing the due count — that opens the review sheet **inside the panel's bounds**, never as a full-page surface. At zero due the badge is absent and the sheet opens on an "all caught up" state naming when the next card is due; an empty session cannot be started. (UN-10, UX-DR-21, DD-27) |
| AC-92 | Before reveal a review card shows only the media half, the session progress ("1 / 10") and "Show answer" — no phrase, translation or video title. After reveal it additionally shows the phrase, the stored translation, "video · timestamp" and the four rating buttons, each labelled with the interval that rating produces. (UX-DR-21, FR38) |
| AC-93 | A card saved during the session's own browsing is due immediately. With the network unavailable a session runs end-to-end from the local cache: ratings apply instantly, survive a page reload, and are delivered to the cloud automatically once connectivity returns — none is lost. (UN-25, FR40, NFR8) |
| AC-94 | When the same card carries conflicting SRS state locally and in the cloud, the state with the **newer rating timestamp** wins — the backend rejects an older incoming rating, and a hydration keeps the newer local state instead of overwriting it. (FR40, DD-26) |
| AC-95 | A review session plays each card's moment through the review card's own embedded player: consecutive cards from different videos play one after another with **no page navigation and no reload**, and the host page's own player is paused for the duration so audio never overlaps. (UN-64, CON-05, DD-27) |
| AC-96 | Aborting a session keeps every rating already given (those cards keep their new schedule) and returns to the cards panel; the session otherwise ends when the chosen number of cards has been rated. (FR37) |
| AC-97 | A freshly installed and enabled extension works on YouTube with no toolbar click: the enabled state defaults to on. (UN-66, §4.18, FR41) |
| AC-98 | One click on the browser-toolbar action clears every SayAgain surface from every open YouTube tab within a second, with no page reload and no change to playback position, and leaves no SayAgain stylesheet in the page — YouTube's own captions stay visible and behave normally; a YouTube page opened while off shows no SayAgain surface at any point. Clicking again restores, in every open tab, the surface that tab's **current** URL deserves — including a tab navigated while it was off — with the cards panel in the state the user left it. The click works from **any** tab: pressed while a non-YouTube page is in front, it flips the state just the same and the open YouTube tabs react identically. (UN-66, §4.18, FR41, DD-31) |
| AC-99 | The toolbar action shows the state: off — an `OFF` badge over the icon and a tooltip saying SayAgain is off; on — no badge and a tooltip saying it is on. The state and its indicator survive a full browser restart and a suspend/revive of the background worker. (UN-66, §4.18, UX-DR-23, DD-31) |
| AC-100 | Switching the extension off signs nobody out, deletes no card and resets no setting; switching it back on shows the same account and the same cards. Signing out does not switch it back on. (UN-66, §4.18, DD-31) |
| AC-101 | Only the eleven named events of §4.19 are ever sent, and each carries only the properties named for it in the shared allowlist table: a key not on that event's list is dropped before the event leaves the calling context, and dropped again by the backend. Nothing is autocaptured, no session is recorded, no page view is raised, and nothing reads the DOM. (UN-67, §4.19, FR42, DD-32) |
| AC-102 | No account data and no page content ever reaches the analytics vendor — no email, Supabase user id or access token; no phrase text, translation, video title, video id, video URL, page URL or referrer; and no free-text error message (`error_occurred` carries only a code from the closed list). This holds **even for a caller that tries to send them**: a call site passing a phrase, an `Error` or an unlisted key produces an event without it, not an event with it. A string value longer than the shared length cap is dropped whatever its key. (UN-67, §4.19, FR42, DD-32) |
| AC-103 | The install id is a random v4 UUID minted once on the device; it is identical on every later run, is not derivable from the email, the Supabase user id or anything else about the person, is **absent from the cloud-synced settings record**, and is **not cleared by signing out**. (UN-67, §4.19, FR42, DD-32) |
| AC-104 | The built `manifest.json` **requested** no permission and no host beyond the release before the analytics feature: a diff of `permissions` and `host_permissions` against the build before it showed no new entry. **A closed criterion, measured at that release** — not a standing prohibition. `scripting` was added afterwards, for §4.20 (CON-10, A-24, DD-34), which is why the wording is past tense: what the criterion was defending is that *analytics* cost no permission, and a later feature paying for its own is a different question with its own criterion. The `host_permissions` half is untouched by anything since and remains exactly the two entries. (UN-67, §4.19, A-23, CON-10, NFR16, DD-32) |
| AC-105 | With analytics unconfigured on the backend, the ingest route still answers `204`, forwards nothing to any third party, logs no error and changes nothing the user can see — the client behaves identically to the configured case and does not retry. The same `204` is returned when the vendor rejects the payload or times out. (§4.19, A-23, DD-32) |
| AC-106 | An event raised moments before the background worker is evicted still arrives. The browser **wakes the worker in order to deliver the message that carries the event**, and the worker writes it to storage before anything is sent, so eviction cannot lose it. The residual is different from eviction and is stated rather than hidden: **a page destroyed inside the message's flight loses at most one event** — eviction survival and page-teardown survival are different promises, and this criterion asks for the first. Delivery from storage onward is **at-least-once, never at-most-once**: a batch whose success answer was lost is sent again, carrying the same stable per-event identifier it was created with, and the vendor discards the duplicate. The queue is bounded, and when it is full it **drops the oldest** event rather than growing or refusing new ones. (§4.19, FR42, AC-110, DD-32, T-68) |
| AC-107 | Every analytics failure path — backend unreachable, key wrong, vendor rejecting the payload, queue full — is silent to the user and changes nothing the extension does: no notice, no banner, no console error the user is asked to act on, and a save still saves and a replay still replays. (§4.19, FR42, DD-32) |
| AC-108 | Removing the extension opens the goodbye page on our backend, whose URL carries the install id **in the fragment** — `GET /goodbye.html#id=<install id>` — and nothing else. A request for `/goodbye.html` therefore carries **no `id` in its query string**, and the server is never told who opened the page: the install id reaches us only in the body of `POST /a/uninstall`, and only if the person answers. The page asks one question with a closed set of answers, thanks the person, has no email field and no free-text box anywhere on the route, and renders on a phone. It carries **its own** Content-Security-Policy — `frame-ancestors 'none'`, not the review relay's YouTube-framing header. (UN-67, §4.19, UX-DR-24, DD-32) |
| AC-109 | Every event stored by the vendor carries `environment` = `dev` or `prod`, written by the **backend** from its own configuration. A request that supplies an `environment` value of its own does not change what is stored — the client cannot set, override or forge it. (§4.19, FR42, DD-32) |
| AC-110 | The durable analytics queue is written by **exactly one context** — the background service worker. No content script and no extension page writes it: raising an event outside the worker produces **one message to the worker** and no storage write of its own, and the worker is what appends. The same holds for the session record that decides when a new session begins. (§4.19, FR42, AC-106, DD-32) |
| AC-111 | Installing **or updating** the extension while a YouTube video is already open in another tab activates that tab **without a reload**: switching to it, the subtitle strip and the cards tab are there within a couple of seconds, a phrase can be captured, and the playback position has not moved — the same as on a freshly opened video. After an **update** exactly **one** SayAgain interface is present, and nothing the previous version put into the page is left behind: YouTube's own captions are never left hidden with nothing drawn over them. A tab that is not a YouTube tab is untouched. The default of the on/off switch is unchanged (it stays on, AC-97): a tab that never received the page code has nothing in it that could hear the switch, which is why activating it — and not a different default — is what makes the switch work there. (UN-68, §4.20, FR43, A-24, DD-34) |
| AC-112 | The manifest declares the minimum Chrome version the bundle can actually run on, and the number is **derived from the browser feature that demands it** — `content_scripts[].world: "MAIN"`, the timedtext sniffer, available from Chrome 111 — not chosen. On a Chrome below the floor the Web Store shows *Not compatible* in place of the Install button, so nobody can reach the state where the extension is installed and has no transcript to show on any video. The declared value is asserted in **both** browser manifests as an at-least check, so raising the floor stays green and lowering it fails, and the reason for the number is named in the test so a later bump has to state a new one. **And the declaration is checked against the artifact, not only against itself:** the built bundles are scanned for JavaScript built-ins newer than the floor each artifact declares — Chrome's `minimum_chrome_version`, Firefox's `strict_min_version` — so an upgrade of a library that raises the real floor with no line of our code changing fails the build instead of reaching a user as an extension that installs and then dies on its first mount. The scan is a floor check and not a compatibility proof: whatever cannot be looked for safely in a minified bundle is listed with its reason rather than dropped, and a name the compatibility data adds later is put in front of a person once, at the moment of the upgrade that added it. (UN-68, §4.20, NFR18, CON-01, DD-35, T-73) |

---

## 7. Functional Requirement Register (FR)

This register is the **definition site for the FR ids** cited across `epics.md` and the story files. The numbering (FR1–FR28) was established during epic planning and is preserved exactly; FR29–FR30 were added by Epic 8, FR31–FR32 by Epic 10, FR33–FR34 by Epic 11, FR35–FR40 by Epic 12, FR41 by the toolbar-toggle batch, FR42 by the posthog-analytics batch, FR43 by the fresh-install batch. Where an FR restates prose or an acceptance criterion above, the entry is a one-line summary with a pointer — the section/AC text is authoritative. Entries carry full detail only where this register is the richest statement.

| ID | Requirement | Defined in / see |
|---|---|---|
| FR1 | Detect text selection within YouTube subtitle elements (native line or rolling strip) and display the capture popup within 500 ms. | §4.1, AC-01, NFR1 |
| FR2 | The capture popup exposes the capture actions — since the redesign: Play again, Loop, Save, Dismiss (originally three: Replay, Save, Dismiss). | §4.1, AC-65 |
| FR3 | The capture popup must not obstruct YouTube video controls and is dismissible via a single outside click or Esc. | §4.1, AC-07 |
| FR4 | When hover-to-pause is enabled, pause playback within 300 ms of the cursor entering the subtitle area. | §4.1, NFR2, AC-13 |
| FR5 | Resume playback when the cursor leaves the subtitle area. | §4.1, AC-14 |
| FR6 | Replay seeks the player to the phrase timestamp (±1 second) and resumes playback. | §4.2, AC-02 |
| FR7 | Store each saved phrase together with its translation, source video, exact timestamp, save date, and translation status. | §4.3, AC-03 |
| FR8 | Display saved cards in reverse-chronological order. | §4.3, AC-04 |
| FR9 | Support permanent deletion of individual cards. | §4.3, AC-06 |
| FR10 | For anonymous and free registered users, display the remaining card count toward the 100-card limit. | §4.3, AC-61 |
| FR11 | Block new saves and notify the user when the 100-card limit is reached. | §4.3, AC-15 |
| FR12 | The cards panel displays saved cards from all videos, with a "Current video only" toggle that filters by the video currently being watched and updates automatically on SPA navigation. | §4.3, AC-58 |
| FR13 | Translation appears on the capture popup at the moment of selection (before save), rendered in the user's configured native language, fetched via backend proxy and cached. | §4.6, AC-49 |
| FR14 | The translation is stored alongside the phrase when saved, so reopening a card shows it without a second API call. | §4.6 |
| FR15 | If the translation service is unavailable at save time, the card is saved immediately with `translation_status = pending`; the system automatically retries and fills in the translation when the service is reachable, using the card's stored `translation_lang`. | §4.6, AC-59 |
| FR16 | Cards with `translation_status = pending` display a visual indicator until the translation is filled. | §4.6, AC-59 |
| FR17 | The extension is fully functional without an account, using local browser storage (`chrome.storage.local`). | §4.7, CON-02 |
| FR18 | Sign-up and sign-in via email + password (with 6-digit OTP email confirmation) and Google OAuth (`chrome.identity.launchWebAuthFlow`). | §4.7, AC-50, AC-56, AC-57 |
| FR19 | Password reset via a 6-digit OTP recovery code emailed to the user. | §4.7, AC-55 |
| FR20 | Upon first sign-in, upload all local cards to the cloud account, skipping exact duplicates by `(platform, video_id, timestamp_seconds, phrase_text)`. The client-generated `id` and `created_at` are preserved. | §4.7, AC-20, AC-21 |
| FR21 | After sign-in, the cloud account is the source of truth; cards load from the cloud on sign-in and stay available offline via local cache. | §4.7 |
| FR22 | A signed-in session persists across access-token expiry via transparent refresh; the user is signed out only on explicit Sign out or an unrecoverable refresh failure. | §4.7, AC-52 |
| FR23 | Enforce a 100-card limit for anonymous and free registered users; subscribed users have unlimited storage. | §4.8, CON-08, AC-15 |
| FR24 | An Upgrade action opens a Stripe hosted Payment Link (requires a signed-in account; a signed-out user is routed to sign-in first). The Stripe webhook updates subscription status in Supabase. | §4.8, AC-51 |
| FR25 | A subscribed user can open the Stripe Customer Portal from the extension to manage or cancel the subscription; cancellation flows back through the same webhook. | §4.8, AC-54 |
| FR26 | When a subscription ends, the account reverts to the free tier; existing cards stay viewable and new saves are blocked while over the 100-card limit. | §4.8, AC-53 |
| FR27 | The settings surface (native language, hover-to-pause) is accessible while watching; changes take effect immediately, persist across reloads, and sync to the cloud for registered users. | §4.10, AC-37, AC-38, AC-39, AC-60 |
| FR28 | If no native language is configured, prompt the user on first phrase selection to choose from a searchable supported-language list before showing a translation. | §4.10, AC-48 |
| FR29 | Playing a saved card from the cards panel reopens the capture popup prefilled from the stored card (phrase, stored translation, saved state) at the card's moment — including across a cross-video navigation — with no new translate call. | §4.2, AC-76, AC-77, DD-17, T-59 |
| FR30 | During capture-popup fragment replay/loop, the popup shows the per-word warm-sand karaoke highlight on the phrase as it is spoken (ASR tracks; degrades to the plain phrase). | §4.13, AC-78, UX-DR-16 |
| FR31 | Gate the content-script UI mount on a per-surface YouTube-settled signal (watch: player root; no-video: rendered masthead) with a `readyState`-complete fallback and a 5 s hard-timeout backstop; keep a settled surface mounted across same-surface SPA remounts (dashboard→dashboard and same-`?v=` watch churn do not tear down; only a different video remounts); and surface the no-player notice only after a settle grace, clearing it automatically if a player appears. | §4.16, AC-84, AC-85, AC-86, DD-20 |
| FR32 | While an ad is playing, suppress all subtitle interaction — the selectable-caption CSS is scoped off, a selection cannot open the capture popup, hover-to-pause does not hold, and same-video card replay defers until the ad ends — without closing a capture popup that was already open. | §4.16, AC-87, AC-88, DD-21 |
| FR33 | Trigger in-page navigation routing from the platform's own "navigation finished" announcement (once per real navigation, silent on same-video URL churn), behind a navigation-source seam, and keep a URL-change watchdog permanently armed so a navigation the announcement misses is still routed within ~3 s, with one console warning per page. | §4.16, AC-89, DD-22, T-61 |
| FR34 | Perform cross-video deck replay from a watch page as an in-page navigation, by asking the platform's own router to navigate, and fall back to the full page load when the router does not accept it or when there is no player to navigate within (the dashboard deck). | §4.2, AC-90, AC-77, DD-23, T-10 |
| FR35 | Every card carries SRS state (next due moment, interval, easiness factor, repetitions, last-rating timestamp) as part of the shared card contract; existing local and cloud cards are migrated with defaults and become due immediately; the scheduling algorithm is SM-2 behind a swappable scheduler interface. | §4.17, AC-17, DD-24, DD-25, A-19, A-20 |
| FR36 | The due queue is every card due at or before now, ordered oldest-due first (ties: oldest save first), computed locally from the card cache; a newly saved card is due immediately and a permanent delete destroys its SRS state. | §4.17, AC-16, AC-93 |
| FR37 | The review session is launched from the cards-panel header control, opens a start screen (due count + session-size stepper clamped to [1, due]) or the "all caught up" state, shows progress and an abort control, and ends in a summary of total + rating distribution. | §4.17, AC-41, AC-43, AC-91, AC-96, UX-DR-21 |
| FR38 | The review card plays the moment on open, shows only media + progress + "Show answer" before reveal, and phrase + translation + "video · timestamp" + four interval-labelled ratings after reveal; it degrades to phrase text only when playback is impossible. | §4.17, AC-18, AC-92, UX-DR-21, UX-DR-22 |
| FR39 | The review card owns an embedded YouTube IFrame player, mounted through the backend-served relay page inside the plugin's shadow host: it loads the card's video, seeks to the card's timestamp, plays the moment **once and then pauses**, offers Play again (once more, then pause) and Loop (repeat with a gap), pauses the host page's own player while the session is active, and requires no navigation or reload when the next card is from another video. | §4.17, AC-95, CON-05, DD-27 |
| FR40 | A rating is written to the local card first and queued as a `review` outbox operation delivered to `POST /cards/:id/review`; the backend applies it only if its rating timestamp is newer than the stored one, and hydration merges SRS state by the same rule instead of overwriting it. | §4.17, AC-93, AC-94, DD-26 |
| FR41 | The extension carries a profile-wide enabled flag, default on, written only by the browser-toolbar action; every YouTube surface, the page-level stylesheet and the toolbar indicator are derived from it and update in every open tab with no reload. | §4.18, AC-97, AC-98, AC-99, AC-100, DD-31 |
| FR42 | The extension raises a closed list of eleven anonymous usage and reliability events through one client seam, scrubbed against a shared per-event property allowlist, then queued durably in local storage by the **background worker as the queue's only writer** — every other context raises an event by sending the worker one message — and drained by that worker to our own backend; identity is a device-local random UUID that survives sign-out, each event carries a stable identifier minted at creation so a resend is de-duplicated by the vendor, the backend stamps `environment`, and every failure path is silent to the user. Removing the extension opens a one-question goodbye page carrying that id **in the address fragment** and nothing else. | §4.19, AC-101…AC-110, A-23, DD-32 |
| FR43 | On install and on update the background worker injects every content script the manifest declares into every already-open tab those scripts match — `MAIN` world before `ISOLATED`, the file list read from the manifest and never restated — so a tab the user already had open starts working without a reload and ends with exactly one interface in it; and the manifest declares the minimum Chrome version the bundle requires, so an older browser cannot install it. | §4.20, AC-111, AC-112, A-24, DD-34, DD-35 |

---

## 8. Additional Requirements Register (A)

Derived/architectural requirements established during solutioning. This register is the **definition site for the A-xx ids** cited across `epics.md` and the story files; the corresponding design decisions and rationale live in `dd.md`. Entries corrected on 2026-07-23 to match the shipped reality are marked.

- **A-01:** Use WXT as the extension builder, producing **two MV3 artifacts from one codebase** — Chrome and Firefox — from a **single `manifest` function** with exactly two per-browser keys (`name`, `browser_specific_settings`); shadow-root UI helper; Vue 3 + Pinia + TypeScript for the extension package. Manifest V3 is pinned in `wxt.config.ts` rather than by a per-command flag, because WXT defaults Firefox to MV2. *(Corrected 2026-08-05, DD-33: this previously read "targeting MV3 (Chrome) and Firefox from one codebase", which was true of the builder and false of this project — no Firefox artifact had ever been built, and an unpinned Firefox build would have been MV2.)*
- **A-02:** Use Reka UI (v2.x) as unstyled headless primitives (Switch, language selector, confirmation dialog, first-run modal) for behavior and accessibility only; CSS Modules injected into the shadow root for all styling — no utility framework.
- **A-03:** No content leaves plugin-owned containers: portalling to `document.body` or any DOM the plugin does not own is forbidden. The one sanctioned `<Teleport>` pattern is teleporting into the plugin's *own* caption-layer / control-bar shadow hosts inside `#movie_player` — the rolling strip, capture popup, player banner, first-capture hint, and settings/first-run windows all mount this way (see dd.md DD-03; the control-bar hover label stayed inline per DD-15 (b)). *(Corrected 2026-07-23: the original blanket Teleport ban with all overlays inline in the full-viewport host predates the caption-layer hosts; DD-03 defines the current rule.)*
- **A-04:** Monorepo with pnpm workspaces: packages/extension, packages/backend, packages/shared. Shared TypeScript types for the API contract; if the backend changes and the extension is not updated the compiler catches it.
- **A-05:** Node.js 24 + Hono backend service is the single API the extension calls. It handles all networked operations: auth, card sync, translation, Stripe webhook, billing-portal session creation.
- **A-06:** Request validation in the backend uses Zod 4 Mini, imported from **`zod/mini`** (standalone `zod@4`); schemas live in packages/shared and are imported by both packages. Types are derived from schemas — one definition for both runtime validation and static types. *(Corrected 2026-07-23: the earlier `zod/v4-mini` import path was superseded by the standalone Zod 4 package's `zod/mini`.)*
- **A-07:** Translation via Google Cloud Translation API v2 (Basic) through the `@google-cloud/translate` SDK, called only from the backend TranslationProvider. A `translations` Postgres cache is checked before each vendor call; hits need no revalidation.
- **A-08:** Vitest is the test runner for both packages. Backend API endpoints: ~80% coverage. Pinia stores + pure composables: ~70% coverage. YouTube-DOM-dependent code against the live site: manual/canary testing. *(Corrected 2026-07-23: the original "Vue components and E2E: skipped" no longer holds — a Playwright e2e harness now runs the built extension in Chromium against local YouTube snapshots and a fake backend; see `packages/extension/e2e/` and its `COVERAGE.md`.)*
- **A-09:** The background service worker uses `chrome.alarms` for periodic wake-ups (~1 min when work is pending, longer heartbeat when idle) to flush the outbox and retry pending translations; MV3 lifecycle means no long-lived in-memory timers.
- **A-10:** If icons are needed, use per-icon ESM imports (e.g. lucide-vue-next); no icon fonts or barrel imports (bundle size / memory NFR).
- **A-11:** The capture subsystem derives the phrase timestamp from the **real spoken time** in YouTube's json3 timedtext track: a `world:MAIN` sniffer forwards the player's timedtext response body to the content script, which parses it and matches the selection to its words, then seeks to the spoken start minus a ~0.3 s head-start (no extra permission; falls back to `currentTime − 0.75 s` if the track is unavailable). Drag conflict resolution: block `mousemove` propagation in capture phase and `preventDefault` on `dragstart` inside the caption area; CSS overrides `user-select`/`cursor` on caption selectors.
- **A-12:** Local storage schema versioning via `schema_version` integer; on startup the background worker runs ordered idempotent migrations (vN → vN+1) before any store reads data.
- **A-13:** SyncEngine (continuous outbox in `chrome.storage.local` — coalescing, ordering, idempotency) for steady-state sync; MergeService (one-shot on first sign-in, set reconciliation + non-destructive settings merge) for the initial local→cloud upload.
- **A-14:** Google OAuth: the extension gets the authorize URL from the backend (`POST /auth/oauth/google`), runs it through `chrome.identity.launchWebAuthFlow`, and hands the returned tokens to the background worker. The background worker is the sole token owner; tokens never live in the page context.
- **A-15:** Stripe webhook user resolution: `client_reference_id` for first payment (`checkout.session.completed`); `stripe_customer_id` (stored on first checkout) for subsequent events.
- **A-16:** Backend error contract: one `{ error: { code, message } }` shape defined in `shared/`; code set: unauthenticated (401), validation_failed (400), limit_reached (403), not_found (404), translation_unavailable (503), service_unavailable (503), internal (500).
- **A-17:** Session token is a Supabase JWT verified **locally** on every request against the project's **JWKS** (asymmetric signing keys, fetched from `SUPABASE_JWKS_URL` and cached via `createRemoteJWKSet`; signature + `exp`/`aud` checked) — no round-trip to Supabase Auth per request. *(Corrected 2026-07-23: the original entry claimed HS256 with `SUPABASE_JWT_SECRET`; the project uses asymmetric keys — see Story 3.1 Dev Agent Record and `packages/backend/src/http/middleware/require-auth.ts`.)*
- **A-18:** The native-language list (Google Translation target languages subset) is defined once in packages/shared, ships in the bundle, and needs no network call. The picker is a searchable autocomplete over this fixed list.
- **A-19:** The spaced-repetition scheduler is a **pure module in `packages/shared`** behind a `Scheduler` interface (`initial`, `next(state, rating, now)`, `preview(state, now)`), with an SM-2 implementation. It has no dependency on Vue, storage, or the network, and the review UI never reads algorithm internals — the rating-button captions come from `preview()`. Replacing SM-2 with FSRS means adding a second implementation and additive fields, never a destructive migration.
- **A-20:** SRS state is carried as **five flat fields** on the shared `Card` contract (`srs_due_at`, `srs_interval_days`, `srs_ease`, `srs_reps`, `srs_reviewed_at`), mapping 1:1 to five `cards` columns. They are **optional** in the Zod schema and normalised through one shared helper at every boundary, so a client built before Epic 12 can still `POST /cards` without a `validation_failed`.
- **A-21:** The review player's YouTube embed is framed through a **backend-served relay page** on the backend's own https origin. YouTube's embed refuses to play when its immediate parent document is `youtube.com` itself or a `chrome-extension://` page (observed `onError` 152 / 153 — see `docs/temp/review-embedded-player-feasibility.md`); an ordinary https parent is accepted even when nested inside a YouTube page. The relay exposes only play / pause / seek / loop / state over `postMessage`, validates origins in both directions, and its unavailability degrades the card to text-only (AC-18).
- **A-22:** The enabled flag (§4.18) lives in its **own unversioned `local:` storage item**, separate from both the settings record (which syncs to the cloud profile) and the UI-state record (which is read at mount and not live-watched), and is delivered to every extension context by `storage.onChanged` alone — no messaging path, no `tabs` permission, and no additional browser permission. The toolbar action is declared by a manifest `action` key with no popup; the icon and tooltip are projections of the same flag, re-applied at every background-worker start.
- **A-23:** Analytics reaches the vendor **only** through our own backend. The extension posts `{ install_id, events[] }` to `POST /a/e` on the origin it already carries in `host_permissions` for translation and sync; the backend re-applies the same shared property allowlist, stamps `environment` from its own configuration, and forwards to the vendor server-side. The **vendor key is a backend environment variable** (`POSTHOG_API_KEY`, with `POSTHOG_HOST`) and never enters the extension bundle — a store package is a zip anyone can open. Three consequences make this the requirement rather than a preference: **no new browser permission or host is added**, so no already-published install is disabled pending a re-accept; the enforcement of "no content" runs a second time, on a route that is public and therefore cannot trust its caller; and analytics can be turned on, off or re-pointed by an environment variable and a redeploy instead of by a store submission and a review cycle. No vendor SDK ships on either side and nothing is remote-loaded or evaluated, so the listing's "no remote code" answer is unaffected. The uninstall page (`GET /goodbye.html#id=<install id>`, `POST /a/uninstall`) is served from the same origin, so `setUninstallURL` needs no permission either — and because the id rides in the **fragment**, which no browser sends to a server, the uninstall page discloses the id to us only in the body of an answer the person chose to give.

  Two further properties of this path are assumed rather than merely designed, because each depends on something outside the module that raises the event. **The hop inside the extension is a message, not a shared write:** the worker is the only context that touches the queue, the install id, the session record or the network, and every other context's whole part in analytics is to scrub the event and send one `runtime.sendMessage` — which is sound only because MV3 wakes an evicted worker in order to deliver a message (AC-106, AC-110). **The removal of duplicates is the vendor's, not ours:** each event carries a stable identifier minted when it was created and stored with it, and a batch resent after a lost success answer is discarded by the vendor matching that identifier. We deliberately keep no receipt of accepted identifiers of our own, so if the vendor ever stops honouring it, the double-count returns and returns silently. (DD-32, §4.19, FR42, AC-104, AC-105, AC-106, AC-110)

- **A-24:** Already-open tabs are activated from **one place at one moment**: a `runtime.onInstalled` listener in the background worker, filtered to the reasons `install` and `update` by name (so a browser upgrade, which clears nothing, does not trigger it on either engine). The list of files to inject, the match patterns to query tabs by, and each script's world are read from **`runtime.getManifest().content_scripts`** — the manifest WXT generates from the entrypoints is the one definition site for "which files are our content scripts", and a second array of paths would diverge on the first rename or added entrypoint, silently. Every `MAIN`-world script is injected before any `ISOLATED` one, per tab, because the sniffer must have patched `fetch`/`XHR` before the isolated app asks the player for auto-captions — the forced caption re-request is the only timedtext body an already-loaded page will produce. It costs **one permission, `scripting`**, which carries no Chrome permission warning and therefore does not disable an installed copy pending re-acceptance; **no host permission is added**, because `*://*.youtube.com/*` is already granted and covers both `tabs.query({ url })` and `scripting.executeScript`. It is **not** re-run at every worker start: unlike the badge and the uninstall URL (A-22), injection is code entering a page rather than idempotent browser-process state, and MV3's constant worker revival would re-mount the interface and re-wrap the sniffer's `fetch` patch on top of itself many times an hour. The single-interface guarantee after an update is WXT's own content-script invalidation handshake, which runs the Vue teardown, rather than a DOM sweep, which would not and would leave YouTube's caption line hidden. The routine is **browser-blind and flag-blind**: no `browser` branch (Gecko already activates open tabs itself, so the run is merely redundant there, and asking which engine we are on is the build-time branch DD-33 refused), and no read of the on/off flag (the flag has one enforcement boundary, the content script's own gate — A-22, DD-31). Also declared here: **`minimum_chrome_version: '111'`**, unbranched so both artifacts carry it, derived from `content_scripts[].world: "MAIN"` and nothing else. (DD-34, DD-35, §4.20, FR43, AC-111, AC-112, NFR18, CON-01, CON-10)
