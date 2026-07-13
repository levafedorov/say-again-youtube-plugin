# Mockups map — SayAgain minimalist design

**Updated:** 2026-07-05

A set of clickable HTML mockups (`minimal-design-*.html`) in this folder. After consolidation, the different states of one component live in a single file with switchers (buttons/toggles at the top) instead of separate files. **11 mockups** total.

All mockups are static demo prototypes: data is hardcoded, and the backend and YouTube are not connected. Their job is to lock in the visual decisions and the behavior of the states, not the logic.

The UI text is in **friendly, simple English (A2 level)** — the app interface is English. Example phrase translations are shown in Spanish (as a sample "your language"), and YouTube's own chrome is shown in English.

---

## Shared principles (across all mockups)

- **The plugin lives on top of native YouTube**, not as a separate app: buttons sit in the player control bar, the popup inherits the subtitle style, and the cards panel takes no permanent space.
- **Two shadowing pills:** one on the selection popup (for a specific fragment) and one in the player control bar (for whole lines).
- **Rolling subtitles** in place of the native line: the current line is sharp on black, neighbors are dimmed; click/scroll to move through history; a "back to now" button returns to the live line. **UX risk 2.2 (scroll):** the "back to now" arrow turns _blue_ (accent, not amber) the moment you scroll off the live line, so peripheral vision catches that a way back exists and appears exactly when needed. The scroll gesture itself is hinted only by the visible dimmed neighbor lines (a "there's a list here" signal) and the always-available click-a-line-to-seek — discovering scroll is a low-harm power feature, so no extra chrome (chevrons/coach text) is added.
- **Word highlight** as a "pill" in the "warm sand" color (`#ecc79c`) — karaoke that follows the voice.
- **Theme:** anything over the dark video (player, subtitles, pills, popup, in-player cards) does not change theme; anything over the YouTube page (page-level cards panel, dashboard, info, recommendations) switches with the theme. Where a theme applies, there's a "theme" button (light/dark).
- **State color language:** amber = attention/blocked (limit, no subtitles), gray = passive info (offline), green = success, blue = action/accent.
- **Instant labels under the pills (UX risk 2.1):** icon buttons in the pills show a styled label _below_ the button on hover — instant and on-brand, an upgrade over the slow native `title` tooltip (kept as the a11y baseline). Applied to the capture popup pill (`capture`), the control-bar pill (`mockup`), and the cards-panel header icons — filter, settings, close (`deck`). Note: on the bottom control bar the label needs to overflow the player, so in production it's rendered via a portal. In the `mockup` file this is shown literally: the player edge is drawn as a dashed boundary, the video/cards are clipped to an inner layer, and the control-bar label spills _through_ the dashed boundary below the player (the control bar sits outside the clip, like a portaled tooltip). The abstract "target" icon for "Back to now" was swapped to a back-arrow (`arrow-back-up`) across the player mockups. The other abstract icon — "This video only" — should also swap to a funnel/filter icon so it reads without hovering.

---

## Player and context (over-video, page-level)

### `minimal-design-mockup.html`
The base and most complete over-video interaction. Shows: rolling subtitles + karaoke, both pills, the selection popup with translation (spinner → text), and the cards panel sliding in over the video. Has a theme toggle (page around it; the player and in-player cards stay dark over the video).
Not covered: the YouTube page context, responsive, detailed cards states (see `deck`).

### `minimal-design-mockup-responsive.html`
The plugin among native YouTube buttons (autoplay, CC, HD settings, theater, fullscreen) + responsive. Wide window — the pill/cards sit in the right cluster; narrow — they move to the top-left corner of the player, and the subtitle zone drops closer to the timeline. The switch is by real player width (~520px) + manual modes. Theme toggle.

### `minimal-design-fullpage-mockup.html`
The plugin in the context of a full YouTube watch page: header, player, info, recommendations. Key point: **the cards panel slides in from the right edge of the whole page**, over the recommendations. Theme toggle: the page and the panel switch together, the player stays dark.

### `minimal-design-dashboard.html`
The way into your cards when no video is open (the home feed). A tab on the right edge opens the cards over the feed. **Short counter** for big numbers (1.2k / 15k / 1.2m). Theme toggle: the page and cards go light/dark, the tab stays blue.

---

## Components with all states (each folded into one file)

### `minimal-design-deck.html`
**The whole cards panel** — header + card bodies, three groups of switchers. Account: guest ("Sign in") / signed in (avatar → dropdown Go Pro, Sign out). Cards: filled / loading (spinner → text, "server replied") / no language (fix for UX risk 1.3, part 1: if the language window was closed, cards still save but show "Set language to translate" instead of a translation, filled in later — no dead-end) / long (2-line wrap + video title) / empty (onboarding hint) / empty in this video (filter on). Footer: count (reacts to filter) / limit (amber + Go Pro) / no subtitles (this video has no CC) / offline. Status priority: limit → subtitles → offline. In "auto", a quiet Go Pro also sits next to the count (not shown at 0 cards). Settings is the gear in the header (its content lives in `settings`). The "This video only" filter stays fixed in the header.
_(Merged the former deck-account, deck-final, deck-states, deck-empty.)_

### `minimal-design-capture.html`
**The capture popup with all states.** Length: short / long text (phrase and translation wrap up to 3 lines, fixed width ~330px). Translation: spinner → text (auto + "replay"). State: normal / limit (Save is dimmed, a quiet "You've saved 100 cards" line + Go Pro; play and loop stay active). The pill is tinted blue to match the highlighted selection (fix for UX risk 1.2: color ties the popup pill to the piece you picked, vs the white control-bar pill for the whole line — no labels added).
_(Merged the former capture-states, capture-limit.)_

### `minimal-design-settings.html`
**Settings with all states.** A window in the middle of the page with a dim background. Content: a language picker (search + filter, name in the native script + English, a check on the current one; rows without borders) and a "Pause on hover" toggle. Switchers: language set / not set (the second is the starting point for the first-run picker, AC-48); network online / offline (offline dims the controls + a footer note "Not synced · Settings work when you're online"). Choosing a language opens a sub-screen inside the window with a "back" arrow. The control patterns (search + toggle) are the settled choice per SRS 4.10.
_(Merged the former settings-modal, settings-content, settings-offline.)_

### `minimal-design-player-banner.html`
**A notice banner on the player** (top center, like YouTube's own notices). States: no subtitles (amber + "turn on subtitles" — without CC you can't capture), limit (amber + Go Pro), offline (gray), saved (green, auto-hides ~2s). It complements the panel footer: the footer is a quiet, always-on indicator; the banner is a visible notice over the video.
Open questions: "Saved" repeats the card flying into the panel; for "no subtitles" you could add a direct button to turn on CC.

---

## Standalone pages and flows

### `minimal-design-capture-no-language.html`
**Capture popup when no language is set** — the fix for UX risk 1.3, part 2. If the user closed the first-run language window, they're not trapped: the popup still opens on selection, but instead of a translation it shows a quiet "Choose language" chip. The ask returns exactly where the translation would be (inline, not a blocking window), and tapping it opens the picker. Toggle: no language / language set. Pairs with the deck's "no language" card state (part 1) — together they cover "here and now" and "later".

### `minimal-design-first-capture-hint.html`
**A one-time nudge for the first capture** — the fix for UX risk 1.1 (nothing invites the user to the core gesture of selecting subtitle text). A soft blue pill "Select a phrase to save it" with a text-caret icon and an arrow toward the subtitle appears on first playback, bobs gently, and disappears for good after the first save or the X. No permanent UI is added — the interface stays clean at rest. Recommended pairing: turn on hover-to-pause by default (SRS has it off) so the moving subtitle can actually be selected — the hint teaches "why", hover-to-pause enables "how". (Enabling the default is a settings change, to be done in code.)

### `minimal-design-first-run-language.html`
**The first-run language window** (AC-48), over the video. Until the language is set, the first phrase you select opens a "Choose your language" window + picker (rows match `settings`) instead of the capture popup. After choosing, the popup appears with the translation already in that language; the next selection opens the popup right away. Close/Esc don't trap the user.

### `minimal-design-upgrade.html`
**The upgrade-to-Pro page** (SRS 4.8), a standalone full page. Hero (icon, price, CTA), plan comparison (100 vs ∞), "What you get with Pro", FAQ, a Stripe trust line. Three user states change only the CTA: guest → "Sign in and get Pro" (sign in first), free → "Get Pro · opens Stripe" (hosted Payment Link), Pro → "Pro is active" + "Manage subscription" (Stripe Customer Portal).
Important: payment and billing don't live in our app — payment and management happen on external Stripe hosted pages; a webhook flips the status. Placeholders: the $3/month price is a placeholder; "All your cards in the cloud" is also available to free registered users in the MVP — remove/reword if it shouldn't sound like a Pro-only perk.

### `minimal-design-auth.html`
**The full auth flow** (SRS 4.7), a standalone full page. States: sign in (Google + email/password, "Forgot password?"), sign up (email + password + confirm + Google), email code (6 boxes), reset password (2 steps: code by email → code + new password with repeat), success (account created / you're in / password changed — green badge). Same style as the upgrade page. The guest CTA from the Pro page and "Sign in" from the cards panel lead here.

---

## What to look at for which task

- Full over-video experience → `minimal-design-mockup.html`
- Fitting into native buttons + responsive → `minimal-design-mockup-responsive.html`
- The plugin in the context of the whole page → `minimal-design-fullpage-mockup.html`
- Getting into cards with no video open → `minimal-design-dashboard.html`
- The whole cards panel (header, account, footer statuses, cards, empty) → `minimal-design-deck.html`
- Capture (length, loading, limit) → `minimal-design-capture.html`
- Capture with no language set (UX risk 1.3) → `minimal-design-capture-no-language.html`
- Settings (language, pause-on-hover, offline) → `minimal-design-settings.html`
- The notice banner on the player → `minimal-design-player-banner.html`
- First-capture hint (UX risk 1.1) → `minimal-design-first-capture-hint.html`
- First run (auto language pick) → `minimal-design-first-run-language.html`
- The upgrade-to-Pro page → `minimal-design-upgrade.html`
- Auth (sign in / sign up / code / reset / success) → `minimal-design-auth.html`
- Light theme of any page-level mockup → the "theme" button inside the file (no more `-light` files)

### Consolidation history
The states used to be split across separate files; they're now folded into components: cards panel (4→1), settings (3→1), capture (2→1), and the light themes (4 `-light` files) were replaced by a theme toggle inside `mockup`, `mockup-responsive`, `fullpage-mockup`, `dashboard`. Result: 21 → 11 files with no state lost.
