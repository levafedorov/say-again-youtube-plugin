# UX — SayAgain MVP
**Updated:** 2026-07-23 | **Status:** Approved

UX requirements and the mockup map for the MVP. This document is the **definition site for all UX-DR ids** (DEV_RULES §2 pipeline: `docs/mvp/ux.md` — UX requirement — gets a UX-DR-xx). Other documents (`epics.md`, story files, `dd.md`) cite these ids; they do not redefine them.

Two id series exist:

- **UX-DR-01…UX-DR-18** (dashed, zero-padded) — the 2026-07 **minimalist redesign** (UX-DR-14…16 added by the Epic 8 subtitle-polish pass; UX-DR-17/18 added 2026-07-23 by the Epic 9 theme + dashboard pass). These are the current, binding UX requirements.
- **UX-DR1…UX-DR12** (no dash) — the **pre-redesign** UI delivered by Epics 1–4. Kept for traceability because Epic 1–4 story files cite them; where the redesign changed a surface, the redesign series governs.

---

## 1. Redesign UX Design Requirements (UX-DR-01…UX-DR-18)

Source mockups live in `dd/` (`minimal-design-*.html`, see §3). Architectural decisions they depend on (DD-14, DD-15, DD-16, DD-18, DD-19) are defined in `dd.md`.

| ID | UX design requirement | Source |
|---|---|---|
| UX-DR-01 | **On-top-of-native principle** — the plugin lives on top of native YouTube, not as a separate app: controls sit in the player control bar, the capture popup inherits the subtitle style, and the cards panel takes **no permanent space**. | Shared principles (§3); all mockups |
| UX-DR-02 | **Cards panel = slide-in overlay** — slides in from the right over the video (`mockup.html`) and from the page's right edge over the recommendations on a full watch page (`fullpage-mockup.html`); opened/closed from a control-bar Cards button with a count badge (DD-14). | `mockup.html`, `fullpage-mockup.html`, `deck.html` |
| UX-DR-03 | **Two shadowing pills** — a **blue** capture-popup pill acts on the picked fragment; a **white** control-bar pill shadows the whole current line (rolling-subtitle model, DD-16). The mockup's **voice/microphone button is omitted** (T-52). | `mockup.html`, `capture.html` |
| UX-DR-04 | **Capture popup restyle** — pill actions Play again / Loop / Save + a muted Close; blue tint ties it to the selection; ~330 px fixed width, wraps up to 3 lines; translation loads spinner → text. | `capture.html` |
| UX-DR-05 | **Instant hover labels under pills** — a styled label appears instantly on hover, with the native `title` kept as the a11y baseline. Placement: **below** the button for mid-player surfaces (capture popup), **above** the button for bottom control-bar surfaces so the label stays within the player clip — **resolved by DD-15 (b), inline, no portal**. Applied to the capture popup pill, the control-bar pill, and the cards-panel header icons. | Shared principles (§3, risk 2.1) |
| UX-DR-06 | **First-capture hint** — one-time soft-blue coach pill "Select a phrase to save it" with a text-caret icon and an arrow toward the subtitle; bobs gently; gone for good after the first save or dismissal; no permanent UI at rest. | `first-capture-hint.html` |
| UX-DR-07 | **Inline choose-language chip** — when no language is set the capture popup shows a quiet "Choose language" chip where the translation would be (not a blocking window); saved cards show "Set language to translate"; no dead-end. | `capture-no-language.html`, `deck.html` |
| UX-DR-08 | **Player banner** — top-center over-video notice (like YouTube's own): no-subtitles / limit / offline / saved; "saved" auto-hides after ~2 s; the no-subtitles banner is text-only (no "turn on CC" button). | `player-banner.html` |
| UX-DR-09 | **Cards-panel footer status** — quiet always-on indicator (count / limit / no-subtitles / offline) with priority limit → subtitles → offline; a quiet Go Pro next to the count in the normal state (hidden at 0 cards). | `deck.html` |
| UX-DR-10 | **Settings / auth / upgrade restyle** — settings as a centered in-page window over a dimmed background with a language sub-screen (back arrow); auth (`auth.html`) and upgrade (`upgrade.html`) as standalone full pages in the same style. | `settings.html`, `auth.html`, `upgrade.html` |
| UX-DR-11 | **State color language** — amber = attention/blocked, gray = passive info, green = success, blue = action/accent; warm-sand `#ecc79c` for the karaoke word pill; one shared wording across popup, footer, and banner. | Shared principles (§3) |
| UX-DR-12 | **Hover-to-pause default On** — pairs with the first-capture hint so the moving subtitle can actually be selected (SRS §4.10). | `first-capture-hint.html` |
| UX-DR-13 | **Rolling subtitle strip + karaoke** — the plugin's own strip replaces the native line (current line sharp, neighbors dimmed, scroll/click history, blue "back to now"), per-word karaoke on ASR / line-level on manual captions, capture directly from the strip. Requirements-level only; the anchoring/scroll mechanism and the never-worse-than-native fallback floor are governed by DD-16 (SRS §4.13). | `mockup.html`; `docs/temp/rolling-subtitles-feasibility.md` |
| UX-DR-14 | **Solid subtitle plates** — every strip line sits on a fully opaque black plate for legibility over bright video; the dimming-with-distance of neighbor lines applies to the **text alpha only** (same curve), never to the plate; the current line stays sharp on the same solid black (refines UX-DR-13; SRS §4.13, AC-75). | `mockup.html` (strip) |
| UX-DR-15 | **Deck replay reopens the card replica** — playing a saved card opens the capture popup prefilled from the stored card (phrase, stored translation, green saved check) over the video at its moment, same and cross video, with the fragment played once; all normal capture-popup rules apply, and Save shows the already-saved state so a duplicate cannot be created (SRS §4.2, FR29, DD-17). | `deck.html`, `capture.html` |
| UX-DR-16 | **In-card sand karaoke** — while the popup's fragment is replayed or looped, the phrase inside the capture popup carries the same warm-sand per-word karaoke pill (UX-DR-11 colors) as the strip — a speak-along cue; degrades to the plain phrase when per-word timing is unavailable (SRS §4.13, FR30, AC-78). | `capture.html` |
| UX-DR-17 | **Theme follows YouTube** — page-level surfaces (cards panel, dashboard, settings outside the player) automatically match YouTube's light/dark theme, switching live with no toggle of our own; over-video surfaces and the auth/upgrade tab pages stay dark; the settings window over the player stays dark like YouTube's own player menus (DD-18, SRS §4.15). The mockups' "theme" button is a demo affordance, not shipped UI. | `fullpage-mockup.html`, `dashboard.html` (light palettes); shared principles (§3) |
| UX-DR-18 | **Dashboard tab + deck** — on no-video `www.youtube.com` pages, a right-edge tab (cards icon + compact count `1.2k`/`15k`/`1.2m`, accent-blue in both themes, shown even at 0 cards, no number at 0) slides the cards panel in over the page; same panel as the watch page minus the "current video only" filter; card click navigates to the video; gear opens settings without a player (DD-19, SRS §4.14). | `dashboard.html` |

### Open UX questions

- **"Saved" banner vs card-fly-in animation** — the green "Saved" banner repeats the visual of the card flying into the panel shown in `mockup.html`. The banner is specified (UX-DR-08, AC-68); whether a card-fly-in animation ships alongside it is an unresolved product/visual call for Lev. (Carried over from the redesign draft, decision 1.)

---

## 2. Pre-redesign UX Design Requirements (UX-DR1…UX-DR12, historical)

These describe the UI as delivered by Epics 1–4, before the minimalist redesign. They are retained because Epic 1–4 story files and audit reports cite them. Where a redesign requirement (§1) covers the same surface, the redesign requirement governs.

- UX-DR1: Phrase card overlay — dark background overlay; phrase text at top; three action buttons: "▶ Play" (dark/gray), "Save" (red/accent), "×" dismiss (right edge). Translation appears below the phrase text with a loading indicator while in flight; a pending indicator replaces it when translation is unavailable. Must not obstruct YouTube video controls. Inline shadow-root rendering (no teleport). *(Superseded by UX-DR-04 — the blue capture-popup pill.)*
- UX-DR2: Sidebar panel — docked in the YouTube right column above recommendations. Header: "SayAgain" label + sidebar-toggle button (▶) on the right. Cards in reverse-chronological order; each card: phrase text (bold, prominent) → source video title (truncated, secondary/gray) → "▶ Play" button (full-width) + "×" delete. Empty state: "Select a subtitle phrase to save it here." Includes "Current video only" toggle and remaining-card counter for free/anonymous users. *(Superseded by UX-DR-02 — the slide-in cards panel.)*
- UX-DR3: Limit-reached notice — non-blocking, shown in the sidebar when the 100-card limit is hit; includes an Upgrade button that routes through sign-in if the user is not signed in, then opens the Stripe Payment Link in a new tab. *(Superseded by the three-place coordinated limit display, AC-15 / UX-DR-08 / UX-DR-09.)*
- UX-DR4: "Create account / Sign in" nudge — shown in the sidebar for anonymous users; opens the auth page in a new tab.
- UX-DR5: **[SUPERSEDED — the toolbar popup was removed in Story 3.6 (see dd.md DD-09).]** The passive account hub it described (signed-in email, subscription status, Sign out, and subscription control — Upgrade when free, "Manage subscription" → Stripe Customer Portal when subscribed) now lives in the **CardsPanel profile menu** (control-bar Cards button), with the auth page as the sole sign-in entry point. Original intent kept for history.
- UX-DR6: Auth page (`auth.html`, dedicated extension page in a new tab) — hosts all auth forms: email sign-up / sign-in, "Continue with Google" button, "Forgot password?" flow, code-entry steps for both email confirmation and password recovery (6-digit code + new password for recovery). (The original "no form duplication between sidebar and popup" no longer applies — the popup was removed in Story 3.6; the auth page is the single auth-form surface.) *(Restyled by UX-DR-10.)*
- UX-DR7: Settings panel — accessible from the sidebar; contains native language (searchable autocomplete) and hover-to-pause (toggle Switch); changes take effect immediately. Offline read-only for registered users. *(Restyled and re-hosted by UX-DR-10 / AC-37.)*
- UX-DR8: First-run language prompt — shown on first phrase selection when no native language is set; presents the searchable language list before the phrase card displays a translation. The prompt appears after the card is built (phrase text is known) but before the translation request is sent. *(Restyled as the "Choose your language" window, AC-48; the no-trap recovery is UX-DR-07.)*
- UX-DR9: All errors and status messages (reconnecting, subtitles not detected, pending translation, unrecoverable sign-out prompt) are surfaced non-blocking in the sidebar — never as modal blockers for capture or replay. *(The surface moved to the cards-panel footer + player banner: UX-DR-08 / UX-DR-09; the non-blocking principle is unchanged.)*
- UX-DR10: Pending-translation indicator — a visual badge on phrase cards with translation_status = pending; disappears automatically when the translation is filled in.
- UX-DR11: Sidebar toggle — the ▶ button in the "SayAgain" header collapses/expands the sidebar panel. The sidebar open/closed state persists across SPA navigation within YouTube. *(Superseded by UX-DR-02 — the control-bar Cards button opens/closes the panel.)*
- UX-DR12: Cross-video replay hint — when Replay is triggered for a card from a different video, the UI gives a brief indication that the page will reload (cross-video replay uses window.location.href full reload; a pre-roll ad may appear).

---

## 3. Mockup map — SayAgain minimalist design

A set of clickable HTML mockups (`dd/minimal-design-*.html`). After consolidation, the different states of one component live in a single file with switchers (buttons/toggles at the top) instead of separate files. **13 mockups** total (an earlier version of this map miscounted them as 11):

`minimal-design-mockup.html`, `minimal-design-mockup-responsive.html`, `minimal-design-fullpage-mockup.html`, `minimal-design-dashboard.html`, `minimal-design-deck.html`, `minimal-design-capture.html`, `minimal-design-settings.html`, `minimal-design-player-banner.html`, `minimal-design-capture-no-language.html`, `minimal-design-first-capture-hint.html`, `minimal-design-first-run-language.html`, `minimal-design-upgrade.html`, `minimal-design-auth.html`.

All mockups are static demo prototypes: data is hardcoded, and the backend and YouTube are not connected. Their job is to lock in the visual decisions and the behavior of the states, not the logic.

The UI text is in **friendly, simple English (A2 level)** — the app interface is English. Example phrase translations are shown in Spanish (as a sample "your language"), and YouTube's own chrome is shown in English.

### Shared principles (across all mockups)

- **The plugin lives on top of native YouTube**, not as a separate app: buttons sit in the player control bar, the popup inherits the subtitle style, and the cards panel takes no permanent space.
- **Two shadowing pills:** one on the selection popup (for a specific fragment) and one in the player control bar (for whole lines).
- **Rolling subtitles** in place of the native line: the current line is sharp on black, neighbors are dimmed; click/scroll to move through history; a "back to now" button returns to the live line. **UX risk 2.2 (scroll):** the "back to now" arrow turns _blue_ (accent, not amber) the moment you scroll off the live line, so peripheral vision catches that a way back exists and appears exactly when needed. The scroll gesture itself is hinted only by the visible dimmed neighbor lines (a "there's a list here" signal) and the always-available click-a-line-to-seek — discovering scroll is a low-harm power feature, so no extra chrome (chevrons/coach text) is added.
- **Word highlight** as a "pill" in the "warm sand" color (`#ecc79c`) — karaoke that follows the voice.
- **Theme:** anything over the dark video (player, subtitles, pills, popup, in-player cards) does not change theme; anything over the YouTube page (page-level cards panel, dashboard) switches with the theme — **automatically, following YouTube's own theme** (UX-DR-17, DD-18). The mockups' "theme" button is a demo affordance for flipping the preview; the shipped product has no theme control of its own.
- **State color language:** amber = attention/blocked, gray = passive info (offline), green = success, blue = action/accent.
- **Instant labels under the pills (UX risk 2.1):** icon buttons in the pills show a styled label on hover — instant and on-brand, an upgrade over the slow native `title` tooltip (kept as the a11y baseline). Applied to the capture popup pill (`capture`), the control-bar pill (`mockup`), and the cards-panel header icons — filter, settings, close (`deck`). **Stale mockup note:** the `mockup` file draws the bottom control-bar label spilling *through* the player edge like a portaled tooltip (the player edge is drawn as a dashed boundary and the video/cards are clipped to an inner layer). Production does **not** use a portal — DD-15 was resolved to option (b): the control-bar label renders inline **above** the button so it stays within the player clip. The abstract "target" icon for "Back to now" was swapped to a back-arrow (`arrow-back-up`) across the player mockups. The other abstract icon — "This video only" — should also swap to a funnel/filter icon so it reads without hovering.

### Player and context (over-video, page-level)

- **`minimal-design-mockup.html`** — the base and most complete over-video interaction. Shows: rolling subtitles + karaoke, both pills, the selection popup with translation (spinner → text), and the cards panel sliding in over the video. Has a theme toggle (page around it; the player and in-player cards stay dark over the video). Not covered: the YouTube page context, responsive, detailed cards states (see `deck`).
- **`minimal-design-mockup-responsive.html`** — the plugin among native YouTube buttons (autoplay, CC, HD settings, theater, fullscreen) + responsive. Wide window — the pill/cards sit in the right cluster; narrow — they move to the top-left corner of the player, and the subtitle zone drops closer to the timeline. The switch is by real player width (~520px) + manual modes. Theme toggle.
- **`minimal-design-fullpage-mockup.html`** — the plugin in the context of a full YouTube watch page: header, player, info, recommendations. Key point: **the cards panel slides in from the right edge of the whole page**, over the recommendations. Theme toggle: the page and the panel switch together, the player stays dark.
- **`minimal-design-dashboard.html`** — the way into your cards when no video is open (the home feed). A tab on the right edge opens the cards over the feed. **Short counter** for big numbers (1.2k / 15k / 1.2m). Theme toggle: the page and cards go light/dark, the tab stays blue. *(Shipped by Epic 9 — UX-DR-18, SRS §4.14.)*

### Components with all states (each folded into one file)

- **`minimal-design-deck.html`** — **the whole cards panel** — header + card bodies, three groups of switchers. Account: guest ("Sign in") / signed in (avatar → dropdown Go Pro, Sign out). Cards: filled / loading (spinner → text, "server replied") / no language (fix for UX risk 1.3, part 1: if the language window was closed, cards still save but show "Set language to translate" instead of a translation, filled in later — no dead-end) / long (2-line wrap + video title) / empty (onboarding hint) / empty in this video (filter on). Footer: count (reacts to filter) / limit (amber + Go Pro) / no subtitles (this video has no CC) / offline. Status priority: limit → subtitles → offline. In "auto", a quiet Go Pro also sits next to the count (not shown at 0 cards). Settings is the gear in the header (its content lives in `settings`). The "This video only" filter stays fixed in the header. _(Merged the former deck-account, deck-final, deck-states, deck-empty.)_
- **`minimal-design-capture.html`** — **the capture popup with all states.** Length: short / long text (phrase and translation wrap up to 3 lines, fixed width ~330px). Translation: spinner → text (auto + "replay"). State: normal / limit (Save is dimmed, a quiet "You've saved 100 cards" line + Go Pro; play and loop stay active). The pill is tinted blue to match the highlighted selection (fix for UX risk 1.2: color ties the popup pill to the piece you picked, vs the white control-bar pill for the whole line — no labels added). _(Merged the former capture-states, capture-limit.)_
- **`minimal-design-settings.html`** — **settings with all states.** A window in the middle of the page with a dim background. Content: a language picker (search + filter, name in the native script + English, a check on the current one; rows without borders) and a "Pause on hover" toggle. Switchers: language set / not set (the second is the starting point for the first-run picker, AC-48); network online / offline (offline dims the controls + a footer note "Not synced · Settings work when you're online"). Choosing a language opens a sub-screen inside the window with a "back" arrow. The control patterns (search + toggle) are the settled choice per SRS §4.10. _(Merged the former settings-modal, settings-content, settings-offline.)_
- **`minimal-design-player-banner.html`** — **a notice banner on the player** (top center, like YouTube's own notices). States: no subtitles (amber — without CC you can't capture; shipped **text-only**, no "turn on CC" button, per AC-68), limit (amber + Go Pro), offline (gray), saved (green, auto-hides ~2s). It complements the panel footer: the footer is a quiet, always-on indicator; the banner is a visible notice over the video. Open question carried to §1: "Saved" repeats the card flying into the panel.

### Standalone pages and flows

- **`minimal-design-capture-no-language.html`** — **capture popup when no language is set** — the fix for UX risk 1.3, part 2. If the user closed the first-run language window, they're not trapped: the popup still opens on selection, but instead of a translation it shows a quiet "Choose language" chip. The ask returns exactly where the translation would be (inline, not a blocking window), and tapping it opens the picker. Toggle: no language / language set. Pairs with the deck's "no language" card state (part 1) — together they cover "here and now" and "later".
- **`minimal-design-first-capture-hint.html`** — **a one-time nudge for the first capture** — the fix for UX risk 1.1 (nothing invites the user to the core gesture of selecting subtitle text). A soft blue pill "Select a phrase to save it" with a text-caret icon and an arrow toward the subtitle appears on first playback, bobs gently, and disappears for good after the first save or the X. No permanent UI is added — the interface stays clean at rest. Pairing shipped: hover-to-pause is now On by default (UX-DR-12, AC-63) so the moving subtitle can actually be selected — the hint teaches "why", hover-to-pause enables "how".
- **`minimal-design-first-run-language.html`** — **the first-run language window** (AC-48), over the video. Until the language is set, the first phrase you select opens a "Choose your language" window + picker (rows match `settings`) instead of the capture popup. After choosing, the popup appears with the translation already in that language; the next selection opens the popup right away. Close/Esc don't trap the user.
- **`minimal-design-upgrade.html`** — **the upgrade-to-Pro page** (SRS §4.8), a standalone full page. Hero (icon, price, CTA), plan comparison (100 vs ∞), "What you get with Pro", FAQ, a Stripe trust line. Three user states change only the CTA: guest → "Sign in and get Pro" (sign in first), free → "Get Pro · opens Stripe" (hosted Payment Link), Pro → "Pro is active" + "Manage subscription" (Stripe Customer Portal). Important: payment and billing don't live in our app — payment and management happen on external Stripe hosted pages; a webhook flips the status. Placeholders (tracked in SRS §4.8): the $3/month price is a placeholder; "All your cards in the cloud" is also available to free registered users in the MVP — remove/reword so it doesn't sound like a Pro-only perk.
- **`minimal-design-auth.html`** — **the full auth flow** (SRS §4.7), a standalone full page. States: sign in (Google + email/password, "Forgot password?"), sign up (email + password + confirm + Google), email code (6 boxes), reset password (2 steps: code by email → code + new password with repeat), success (account created / you're in / password changed — green badge). Same style as the upgrade page. The guest CTA from the Pro page and "Sign in" from the cards panel lead here.

### What to look at for which task

- Full over-video experience → `minimal-design-mockup.html`
- Fitting into native buttons + responsive → `minimal-design-mockup-responsive.html`
- The plugin in the context of the whole page → `minimal-design-fullpage-mockup.html`
- Getting into cards with no video open (UX-DR-18) → `minimal-design-dashboard.html`
- The whole cards panel (header, account, footer statuses, cards, empty) → `minimal-design-deck.html`
- Capture (length, loading, limit) → `minimal-design-capture.html`
- Capture with no language set (UX risk 1.3) → `minimal-design-capture-no-language.html`
- Settings (language, pause-on-hover, offline) → `minimal-design-settings.html`
- The notice banner on the player → `minimal-design-player-banner.html`
- First-capture hint (UX risk 1.1) → `minimal-design-first-capture-hint.html`
- First run (language pick) → `minimal-design-first-run-language.html`
- The upgrade-to-Pro page → `minimal-design-upgrade.html`
- Auth (sign in / sign up / code / reset / success) → `minimal-design-auth.html`
- Light theme of any page-level mockup → the "theme" button inside the file (no more `-light` files)

### Consolidation history

The states used to be split across separate files; they're now folded into components: cards panel (4→1), settings (3→1), capture (2→1), and the light themes (4 `-light` files) were replaced by a theme toggle inside `mockup`, `mockup-responsive`, `fullpage-mockup`, `dashboard`. The consolidation pass reduced 21 files to today's **13** with no state lost (the map previously reported "11" — a miscount).
